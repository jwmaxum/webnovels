-- Isolate reading interests from existing viewer-settings grants. RPC access only.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
   or not exists(select from authoring.migrations where version='launch-108')
   or to_regprocedure('authoring.browse_genres(text)') is null
   or to_regprocedure('authoring.reader_releases(uuid)') is null then
   raise exception 'Reviewed launch-104, launch-106 and launch-108 required';
 end if;
end $$;

create table if not exists authoring.reader_home_preferences(
 user_id uuid primary key references auth.users(id) on delete cascade,
 updated_at timestamptz not null default now(),
 recommendation_genres text[]
 not null default '{}' check(cardinality(recommendation_genres)<=6 and
 recommendation_genres <@ array['romance','fantasy','slice of life','adventure','mystery','horror'])
);
alter table authoring.reader_home_preferences enable row level security;
revoke all on authoring.reader_home_preferences from public,anon,authenticated,service_role;

create or replace function public.reader_set_home_genres(p_user uuid,p_genres text[])
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not authoring.wallet_active_user(p_user)
   or not exists(select from public.readers where auth_user_id=p_user and status::text='ACTIVE') then
  return '{"error":"READER_REQUIRED","status":403}';
 end if;
 if p_genres is null or cardinality(p_genres)>6 or coalesce(array_ndims(p_genres),1)<>1
    or (select count(distinct g) from unnest(p_genres) g)<>cardinality(p_genres)
    or not p_genres <@ array['romance','fantasy','slice of life','adventure','mystery','horror'] then
  return '{"error":"INVALID_GENRES","status":400}';
 end if;
 if cardinality(p_genres)=0 then
  delete from authoring.reader_home_preferences where user_id=p_user;
  return '{"saved":true}';
 end if;
 insert into authoring.reader_home_preferences(user_id,recommendation_genres) values(p_user,p_genres)
 on conflict(user_id) do update set recommendation_genres=excluded.recommendation_genres,updated_at=now()
 where authoring.reader_home_preferences.recommendation_genres is distinct from excluded.recommendation_genres;
 return '{"saved":true}';
end $$;
revoke all on function public.reader_set_home_genres(uuid,text[]) from public,anon,authenticated,service_role;
grant execute on function public.reader_set_home_genres(uuid,text[]) to service_role;

create or replace function public.reader_personal_home(p_user uuid,p_webtoon boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare shelf jsonb; result jsonb; preferred text[];
begin
 shelf:=public.reader_library_state(p_user,p_webtoon);
 if shelf ? 'error' then return shelf;end if;

 preferred:=coalesce((select recommendation_genres from authoring.reader_home_preferences where user_id=p_user),'{}');
 with history as materialized (
  select h."workId"::bigint wid,h."episodeNumber" episode,h.progress,h.last_read_at,h.finished
  from jsonb_to_recordset(shelf->'history') as h("workId" text,"episodeNumber" int,progress int,last_read_at timestamptz,finished boolean)
 ), favorites as materialized (
  select f.work_id wid,f.created_at from authoring.reader_favorites f
  join public.works w on w.id=f.work_id
  where f.user_id=p_user and (p_webtoon or w.content_type='NOVEL')
 ), fresh as materialized (
  -- First unread release, in reading order, with the latest release used for sorting.
  select f.wid,min(e.episode_number) episode,count(*) unread,max(r.released_at) latest
  from favorites f join authoring.collection_releases r on r.work_id=f.wid
  join public.episodes e on e.id=r.episode_id and e.work_id=f.wid
  where r.released_at<=now() and r.released_at>least(f.created_at,
    (select min(coalesce(p.first_read_at,p.last_read_at)) from authoring.reader_progress p
      where p.user_id=p_user and p.work_id=f.wid and authoring.stage49_can_read(p_user,f.wid,p.episode_id)))
   and authoring.library_visible(p_user,f.wid,e.id)
   and not exists(select from authoring.reader_progress p where p.user_id=p_user and p.episode_id=e.id)
  group by f.wid
 ), recent as materialized (
  -- Keep partial reads. At 100% use the first real, visible unfinished neighbour,
  -- even if the numbering has gaps. Never infer access from a home link.
  select h.wid,h.last_read_at,coalesce(n.episode,h.episode) episode,
   case when h.progress=100 then coalesce(n.progress,0) else h.progress end pct,
   f.episode fresh_episode,f.unread
  from history h left join fresh f using(wid)
  left join lateral (
   select e.episode_number episode,p.progress
   from public.episodes e left join authoring.reader_progress p on p.episode_id=e.id and p.user_id=p_user
   where h.progress=100 and e.work_id=h.wid and e.episode_number>h.episode
    and coalesce(p.progress,0)<100 and authoring.library_visible(p_user,e.work_id,e.id)
   order by e.episode_number limit 1
  ) n on true
  where not h.finished and (h.progress<100 or n.episode is not null)
  order by h.last_read_at desc,h.wid desc limit 4
 ), updates as (
  select f.* from fresh f where not exists(select from recent r where r.wid=f.wid)
  order by f.latest desc,f.wid desc limit 4
 ), calendar as materialized (
  -- Only expose the time of a future first publication, never draft metadata or edits.
  select h.wid,coalesce(q.due_at,slot.at_time) next_at,
    jsonb_build_object('at',coalesce(q.due_at,slot.at_time),'estimated',q.due_at is null,
     'weekdays',coalesce(r.weekdays,'{}'),'zone',coalesce(r.display_timezone,q.display_timezone)) info
  from history h join public.works w on w.id=h.wid
  left join authoring.work_recurring_schedules r on r.work_id=h.wid and r.enabled
  left join lateral (
   select s.due_at,s.display_timezone
   from public.episodes e join authoring.schedules s on s.episode_id=e.id
   where e.work_id=h.wid and e.status::text='DRAFT' and s.status='PENDING'
    and e.scheduled_at=s.due_at and s.due_at>now()
    and not exists(select from authoring.publication_heads ph where ph.episode_id=e.id)
   order by s.due_at limit 1
  ) q on true
  left join lateral (
   select min((d.day+r.publish_time_hm::time) at time zone r.display_timezone) at_time
   from (select (now() at time zone r.display_timezone)::date+i as day from generate_series(0,7) i) d
   where q.due_at is null and extract(dow from d.day)=any(r.weekdays)
    and (d.day+r.publish_time_hm::time) at time zone r.display_timezone>now()
  ) slot on true
  where not h.finished and not coalesce(w.is_completed,false) and w.status::text<>'COMPLETED'
    and (q.due_at is not null or slot.at_time is not null)
 ), upcoming as (
  -- Readers at the end of an ongoing series can see the next date without reopening a finished episode.
  select c.* from calendar c join history h using(wid)
  where h.progress=100 and not exists(select from recent r where r.wid=c.wid)
   and not exists(select from fresh f where f.wid=c.wid)
   and not exists(select from public.episodes e where e.work_id=h.wid and e.episode_number>h.episode
     and authoring.library_visible(p_user,e.work_id,e.id))
  order by c.next_at,c.wid limit 4
 ), launches as materialized (
  select w.id,w.title,w.cover_image,a.pen_name,r.released_at
  from authoring.reader_releases(p_user) r join public.works w on w.id=r.work_id
  join public.authors a on a.id=w.author_id
  where r.kind='NEW_WORK' and r.released_at>=now()-interval '30 days'
   and (p_webtoon or w.content_type='NOVEL')
   and not exists(select from authoring.reader_progress p where p.user_id=p_user and p.work_id=w.id)
   and not exists(select from updates u where u.wid=w.id)
  order by r.released_at desc,w.id desc limit 4
 ), signals as (
  select wid,4 weight,'favorite' reason from favorites
  union all select distinct g.work_id,3,'owned' from authoring.episode_entitlements g
   where g.auth_user_id=p_user and g.revoked_at is null
    and authoring.stage41_active_grant(p_user,g.episode_id) is not null
  union all select wid,case when last_read_at>now()-interval '30 days' then 2 else 1 end
    + case when finished then 3 when progress>=90 then 1 else 0 end,'reading' from history
 ), interests as (
  select genre,sum(weight) score,(array_agg(reason order by weight desc,reason))[1] reason
  from (
   select distinct s.wid,s.weight,s.reason,g.genre
   from (select distinct on (wid) * from signals order by wid,weight desc,reason) s
   join public.works w on w.id=s.wid
   cross join lateral unnest(w.genre) tag cross join lateral unnest(authoring.browse_genres(tag)) g(genre)
   where (p_webtoon or w.content_type='NOVEL') and authoring.library_visible(p_user,w.id,null)
   union all select null,0,'preferred',unnest(preferred)
  ) votes group by genre
 ), matches as (
  select distinct w.id,i.genre,i.score,i.genre=any(preferred) priority,i.reason
  from public.works w cross join lateral unnest(w.genre) tag
  cross join lateral unnest(authoring.browse_genres(tag)) g(genre)
  join interests i on i.genre=g.genre
  where (p_webtoon or w.content_type='NOVEL') and authoring.library_visible(p_user,w.id,null)
   and not exists(select from signals s where s.wid=w.id)
   and not exists(select from launches l where l.id=w.id)
   and not exists(select from authoring.reader_progress p where p.user_id=p_user and p.work_id=w.id)
   and not exists(select from authoring.dismissed_suggestions d where d.user_id=p_user and d.work_id=w.id)
 ), picks as (
  select id,bool_or(priority) preferred_match,sum(score) score,
   (array_agg(genre order by priority desc,score desc,genre))[1] genre,
   (array_agg(case when priority then 'preferred' else reason end order by priority desc,score desc,genre))[1] reason
  from matches group by id order by preferred_match desc,score desc,id desc limit 4
 )
 select jsonb_build_object(
  'genres',preferred,
  'launches',coalesce((select jsonb_agg(jsonb_build_object('id',l.id::text,'title',l.title,
    'cover_image',l.cover_image,'author',l.pen_name,'releasedAt',l.released_at)
    order by l.released_at desc,l.id desc) from launches l),'[]'),
  'upcoming',coalesce((select jsonb_agg(jsonb_build_object('id',u.wid::text,'title',w.title,
    'cover_image',w.cover_image,'schedule',u.info) order by u.next_at,u.wid)
    from upcoming u join public.works w on w.id=u.wid),'[]'),
  'recent',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.wid::text,'title',w.title,
   'cover_image',w.cover_image,'episode',r.episode,'percent',r.pct,'schedule',c.info,'newEpisode',r.fresh_episode,'unread',r.unread))
   order by r.last_read_at desc,r.wid desc) from recent r join public.works w on w.id=r.wid left join calendar c on c.wid=r.wid),'[]'),
  'updates',coalesce((select jsonb_agg(jsonb_build_object('id',u.wid::text,'title',w.title,
   'cover_image',w.cover_image,'episode',u.episode,'unread',u.unread)
   order by u.latest desc,u.wid desc) from updates u join public.works w on w.id=u.wid),'[]'),
  'works',coalesce((select jsonb_agg(jsonb_build_object('id',p.id::text,'title',w.title,
   'cover_image',w.cover_image,'genre',p.genre,'reason',p.reason) order by p.preferred_match desc,p.score desc,p.id desc)
   from picks p join public.works w on w.id=p.id),'[]'),
  'hiddenCount',(select count(*) from authoring.dismissed_suggestions where user_id=p_user)
 ) into result;
 return result;
end $$;

revoke all on function public.reader_personal_home(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_personal_home(uuid,boolean) to service_role;
insert into authoring.migrations(version) values ('launch-109') on conflict do nothing;
notify pgrst,'reload schema';
commit;
