begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-073') then raise exception 'Reviewed launch-073 required';end if;
end $$;

create table if not exists authoring.dismissed_suggestions(
 user_id uuid references auth.users(id) on delete cascade,
 work_id bigint references public.works(id) on delete cascade,
 primary key(user_id,work_id)
);
alter table authoring.dismissed_suggestions enable row level security;
revoke all on authoring.dismissed_suggestions from public,anon,authenticated,service_role;

create or replace function public.reader_suggestion_choice(p_user uuid,p_work bigint,p_hide boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_hide is null then return '{"error":"INVALID_CHOICE","status":400}';end if;
 if p_hide then
  if p_work is null or not authoring.library_visible(p_user,p_work,null) then return '{"error":"WORK_NOT_FOUND","status":404}';end if;
  insert into authoring.dismissed_suggestions values(p_user,p_work) on conflict do nothing;
 else
  delete from authoring.dismissed_suggestions where user_id=p_user and (p_work is null or work_id=p_work);
 end if;
 return '{"saved":true}';
end $$;
revoke all on function public.reader_suggestion_choice(uuid,bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_suggestion_choice(uuid,bigint,boolean) to service_role;

-- One resumable episode per work. Never treat progress or a favorite as an entitlement.
create or replace function public.reader_home_shelf(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 with recent as (
  select distinct on (p.work_id) p.work_id,w.title,e.episode_number n,p.progress,p.last_read_at
  from authoring.reader_progress p join public.works w on w.id=p.work_id
  join public.episodes e on e.id=p.episode_id and e.work_id=p.work_id
  where p.user_id=p_user and authoring.library_visible(p_user,w.id,e.id) and authoring.stage49_can_read(p_user,w.id,e.id)
  order by p.work_id,p.last_read_at desc,e.episode_number desc
 ), continuing as (select * from recent order by last_read_at desc,work_id desc limit 4),
 fresh as (
  select f.work_id,w.title,min(e.episode_number) n,count(*) unread,max(r.released_at) latest
  from authoring.reader_favorites f join authoring.followed_since(p_user) s on s.work_id=f.work_id
  join authoring.collection_releases r on r.work_id=f.work_id and r.released_at>s.since and r.released_at<=now()
  join public.works w on w.id=f.work_id join public.episodes e on e.id=r.episode_id and e.work_id=w.id
  where f.user_id=p_user and authoring.library_visible(p_user,w.id,e.id)
   and not exists(select from authoring.reader_progress p where p.user_id=p_user and p.episode_id=e.id)
  group by f.work_id,w.title order by latest desc,f.work_id desc limit 4
 )
 select jsonb_build_object(
  'recent',coalesce((select jsonb_agg(jsonb_build_object('id',work_id::text,'title',title,'episode',n,'percent',progress) order by last_read_at desc,work_id desc) from continuing),'[]'),
  'updates',coalesce((select jsonb_agg(jsonb_build_object('id',work_id::text,'title',title,'episode',n,'unread',unread) order by latest desc,work_id desc) from fresh),'[]')
 ) into result;
 return result;
end $$;
revoke all on function public.reader_home_shelf(uuid) from public,anon,authenticated,service_role;
grant execute on function public.reader_home_shelf(uuid) to service_role;

create or replace function public.dashboard_suggestions(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with signals as (
  select work_id,4 weight from authoring.reader_favorites where user_id=p_user
  union all select distinct work_id,3 from authoring.episode_entitlements where auth_user_id=p_user and revoked_at is null
  union all select work_id,case when max(last_read_at)>now()-interval '30 days' then 2 else 1 end
   from authoring.reader_progress where user_id=p_user group by work_id
 ), seen as (select work_id,max(weight) weight from signals group by work_id),
 interests as (
  select tag,sum(weight) score from seen join public.works w on w.id=work_id cross join lateral unnest(w.genre) tag
  where authoring.library_visible(p_user,w.id,null) group by tag
 ), picks as (
  select w.id,w.title,(array_agg(i.tag order by i.score desc,i.tag))[1] genre,sum(i.score) score
  from public.works w join interests i on i.tag=any(w.genre)
  where authoring.wallet_active_user(p_user) and not exists(select from seen where work_id=w.id)
   and not exists(select from authoring.dismissed_suggestions d where d.user_id=p_user and d.work_id=w.id)
   and authoring.library_visible(p_user,w.id,null)
  group by w.id,w.title order by score desc,w.id desc limit 4
 )
 select jsonb_build_object('hiddenCount',(select count(*) from authoring.dismissed_suggestions where user_id=p_user and authoring.wallet_active_user(p_user)),'works',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,'genre',genre) order by score desc,id desc),'[]')) from picks
$$;
revoke all on function public.dashboard_suggestions(uuid) from public,anon,authenticated,service_role;
grant execute on function public.dashboard_suggestions(uuid) to service_role;
insert into authoring.migrations(version) values('launch-074') on conflict do nothing;
notify pgrst,'reload schema';
commit;
