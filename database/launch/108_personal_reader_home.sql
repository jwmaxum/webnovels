-- A single, account-scoped snapshot. No entitlement, notification or impression writes.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or not exists(select from authoring.migrations where version='launch-107')
    or not exists(select from authoring.migrations where version='launch-074') then
   raise exception 'Reviewed launch-074 and launch-107 required';
 end if;
end $$;

create or replace function public.reader_personal_home(p_user uuid,p_webtoon boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare shelf jsonb; result jsonb;
begin
 shelf:=public.reader_library_state(p_user,p_webtoon);
 if shelf ? 'error' then return shelf;end if;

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
 ), signals as (
  select wid,4 weight from favorites
  union all select distinct g.work_id,3 from authoring.episode_entitlements g
   where g.auth_user_id=p_user and g.revoked_at is null
    and authoring.stage41_active_grant(p_user,g.episode_id) is not null
  union all select wid,case when last_read_at>now()-interval '30 days' then 2 else 1 end
    + case when finished then 3 when progress>=90 then 1 else 0 end from history
 ), interests as (
  select lower(btrim(tag)) genre,sum(s.weight) score
  from (select wid,max(weight) weight from signals group by wid) s
  join public.works w on w.id=s.wid
  cross join lateral (select distinct unnest(w.genre) tag) tags
  where (p_webtoon or w.content_type='NOVEL') and authoring.library_visible(p_user,w.id,null)
    and btrim(tag)<>''
  group by lower(btrim(tag))
 ), picks as (
  select w.id,(array_agg(t.tag order by i.score desc,t.tag))[1] genre,sum(i.score) score
  from public.works w cross join lateral (select distinct unnest(w.genre) tag) t
  join interests i on i.genre=lower(btrim(t.tag))
  where (p_webtoon or w.content_type='NOVEL') and authoring.library_visible(p_user,w.id,null)
   and not exists(select from signals s where s.wid=w.id)
   and not exists(select from authoring.reader_progress p where p.user_id=p_user and p.work_id=w.id)
   and not exists(select from authoring.dismissed_suggestions d where d.user_id=p_user and d.work_id=w.id)
  group by w.id order by score desc,w.id desc limit 4
 )
 select jsonb_build_object(
  'recent',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.wid::text,'title',w.title,
   'cover_image',w.cover_image,'episode',r.episode,'percent',r.pct,'newEpisode',r.fresh_episode,'unread',r.unread))
   order by r.last_read_at desc,r.wid desc) from recent r join public.works w on w.id=r.wid),'[]'),
  'updates',coalesce((select jsonb_agg(jsonb_build_object('id',u.wid::text,'title',w.title,
   'cover_image',w.cover_image,'episode',u.episode,'unread',u.unread)
   order by u.latest desc,u.wid desc) from updates u join public.works w on w.id=u.wid),'[]'),
  'works',coalesce((select jsonb_agg(jsonb_build_object('id',p.id::text,'title',w.title,
   'cover_image',w.cover_image,'genre',p.genre) order by p.score desc,p.id desc)
   from picks p join public.works w on w.id=p.id),'[]'),
  'hiddenCount',(select count(*) from authoring.dismissed_suggestions where user_id=p_user)
 ) into result;
 return result;
end $$;

revoke all on function public.reader_personal_home(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_personal_home(uuid,boolean) to service_role;
insert into authoring.migrations(version) values ('launch-108') on conflict do nothing;
notify pgrst,'reload schema';
commit;
