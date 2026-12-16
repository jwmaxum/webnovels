-- Two read-only projections. Entitlement and chapter delivery stay on their existing routes.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
   or not exists(select from authoring.migrations where version='launch-105')
   or not exists(select from authoring.migrations where version='launch-109') then
  raise exception 'Reviewed launch-105 and launch-109 required';
 end if;
end $$;

-- Callers check visibility before looking up an unpublished time. Expose no manuscript fields.
create or replace function authoring.reader_release_slot(p_work bigint)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('at',coalesce(q.due_at,slot.at_time),'estimated',q.due_at is null,
   'weekdays',coalesce(r.weekdays,'{}'),'zone',coalesce(r.display_timezone,q.display_timezone))
 from public.works w
 left join authoring.work_recurring_schedules r on r.work_id=w.id and r.enabled
 left join lateral (
  select s.due_at,s.display_timezone
  from public.episodes e join authoring.schedules s on s.episode_id=e.id
  where e.work_id=w.id and e.status::text='DRAFT' and s.status='PENDING'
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
 where w.id=p_work and not coalesce(w.is_completed,false) and w.status::text<>'COMPLETED'
   and (q.due_at is not null or slot.at_time is not null)
$$;
revoke all on function authoring.reader_release_slot(bigint) from public,anon,authenticated,service_role;

create or replace function public.reader_work_journey(p_user uuid,p_work bigint,p_webtoon boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; finished boolean; own_work boolean; stats jsonb; last_n int; grants jsonb;
begin
 if p_user is not null and not authoring.wallet_active_user(p_user) then
  return '{"error":"ACCOUNT_INACTIVE","status":403}';
 end if;
 select coalesce(w.is_completed,false) or w.status::text='COMPLETED',
   exists(select from public.authors a where a.id=w.author_id and a.auth_user_id=p_user and a.status::text='APPROVED')
 into finished,own_work from public.works w
 where w.id=p_work and (p_webtoon or w.content_type='NOVEL') and authoring.library_visible(p_user,w.id,null);
 if not found then return '{"error":"WORK_NOT_FOUND","status":404}'; end if;
 result:=public.reader_collection(p_user,p_work,null);
 if result ? 'error' then return result; end if;
 result:=result || jsonb_build_object('finished',finished,'schedule',authoring.reader_release_slot(p_work));
 if p_user is null then return result; end if;

 -- Last activity and completion are independent. Page boundaries and numbering gaps do not affect totals.
 last_n:=(result#>>'{reading,resume}')::int;
 grants:=coalesce(result#>'{works,0,grants}','{}'::jsonb);
 with visible as (
  select e.episode_number n,p.progress
  from public.episodes e join authoring.publication_heads h on h.episode_id=e.id
  left join authoring.reader_progress p on p.episode_id=e.id and p.work_id=e.work_id
   and p.user_id=p_user and authoring.stage49_can_read(p_user,p_work,p.episode_id)
  where e.work_id=p_work and authoring.stage8_visible(p_work,e.id)
 )
 select jsonb_build_object(
  'total',count(*),'author',own_work,
  'positions',coalesce(jsonb_object_agg(n::text,progress) filter(where progress is not null),'{}'::jsonb),
  'next',min(n) filter(where n>last_n and coalesce(progress,0)<90),
  'unowned',coalesce(jsonb_agg(n order by n) filter(where finished and not own_work and n>2
      and (grants->>n::text) is distinct from 'OWN'),'[]'::jsonb)
 ) into stats from visible;
 return jsonb_set(result,'{reading}',coalesce(result->'reading','{}'::jsonb)||stats);
end $$;
revoke all on function public.reader_work_journey(uuid,bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_work_journey(uuid,bigint,boolean) to service_role;

create or replace function public.reader_related_works(p_user uuid,p_work bigint,p_webtoon boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare source public.works; result jsonb;
begin
 if p_user is not null and not authoring.wallet_active_user(p_user) then
  return '{"error":"ACCOUNT_INACTIVE","status":403}';
 end if;
 select * into source from public.works w where w.id=p_work and (p_webtoon or w.content_type='NOVEL')
   and authoring.library_visible(p_user,w.id,null);
 if not found then return '{"error":"WORK_NOT_FOUND","status":404}'; end if;

 with genres as (
  select distinct genre from unnest(source.genre) label cross join lateral unnest(authoring.browse_genres(label)) genre
 ), candidates as (
  select w.id,w.title,w.cover_image,w.content_type=source.content_type same_type,
   coalesce(w.tags && source.tags,false) same_tag,g.common
  from public.works w
  cross join lateral (
    select array_agg(distinct genre order by genre) common
    from unnest(w.genre) label cross join lateral unnest(authoring.browse_genres(label)) genre
    where genre in (select * from genres)
  ) g
  where w.id<>p_work and (p_webtoon or w.content_type='NOVEL')
    and (g.common is not null or w.tags && source.tags)
    and authoring.library_visible(p_user,w.id,null)
    and not exists(select from authoring.reader_progress p where p.user_id=p_user and p.work_id=w.id)
    and not exists(select from authoring.dismissed_suggestions d where d.user_id=p_user and d.work_id=w.id)
 ), ranked as (
  select *,row_number() over(order by coalesce(cardinality(common),0) desc,same_tag desc,same_type desc,id desc) ord
  from candidates order by ord limit 8
 )
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,
    'cover_image',cover_image,'genre',common[1]) order by ord),'[]'::jsonb),
   'finished',coalesce(source.is_completed,false) or source.status::text='COMPLETED',
   'schedule',authoring.reader_release_slot(p_work)) into result from ranked;
 return result;
end $$;
revoke all on function public.reader_related_works(uuid,bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_related_works(uuid,bigint,boolean) to service_role;
insert into authoring.migrations(version) values ('launch-110') on conflict do nothing;
notify pgrst,'reload schema';
commit;
