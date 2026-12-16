-- Private library projection. Never modify the catalog, paid entitlements or purchase ledger.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or not exists(select from authoring.migrations where version='launch-106') then
   raise exception 'Reviewed launch-106 required';
 end if;
end $$;

-- Compare all saved episodes, including temporarily unavailable ones. This is
-- a concurrency token, not a credential. Only the verified account can delete.
create or replace function authoring.history_version(u uuid,w bigint,stamp timestamptz,n bigint)
returns text language sql stable strict set search_path='' as $$
 select encode(sha256(convert_to(concat_ws('/',u,w,extract(epoch from stamp),n),'UTF8')),'hex')
$$;
revoke all on function authoring.history_version(uuid,bigint,timestamptz,bigint) from public,anon,authenticated,service_role;

create or replace function public.reader_library_state(p_user uuid,p_webtoon boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then
  return '{"error":"AUTH_REQUIRED","status":401}';
 end if;
 -- Group before paging. A long series must not crowd other works off the shelf.
 with saved as materialized (
   select p.work_id,p.episode_id,p.progress,p.last_read_at,coalesce(p.first_read_at,p.last_read_at) started,
          max(p.last_read_at) over by_work stamp,count(*) over by_work n
   from authoring.reader_progress p where p.user_id=p_user
   window by_work as (partition by p.work_id)
 ), readable as materialized (
   select s.*,e.episode_number from saved s
   join public.episodes e on e.id=s.episode_id and e.work_id=s.work_id
   join public.works w on w.id=s.work_id
   where (p_webtoon or w.content_type='NOVEL') and authoring.stage49_can_read(p_user,s.work_id,s.episode_id)
 ), recent as (
   select distinct on (work_id) work_id,episode_number,progress,last_read_at,stamp,n,
          bool_or(progress>=90) over (partition by work_id) as has_read
   from readable order by work_id,last_read_at desc,episode_number desc
 ), tracked as (
   select work_id,min(started) since from (
     select work_id,started from readable
     union all
     select f.work_id,f.created_at from authoring.reader_favorites f
     join public.works w on w.id=f.work_id where f.user_id=p_user and (p_webtoon or w.content_type='NOVEL')
   ) signals group by work_id
 ), updates as (
   select t.work_id from tracked t where exists (
     select from authoring.collection_releases r
     where r.work_id=t.work_id and r.released_at>t.since and r.released_at<=now()
     and authoring.library_visible(p_user,r.work_id,r.episode_id)
     and not exists(select from saved s where s.episode_id=r.episode_id)
   )
 ), items as (
   select r.*,coalesce(w.is_completed or w.status::text='COMPLETED',false)
     and not exists(
       select from public.episodes e join authoring.publication_heads h on h.episode_id=e.id
       where e.work_id=r.work_id and authoring.library_visible(p_user,r.work_id,e.id)
       and not exists(select from readable a where a.episode_id=e.id and a.progress>=90)
     ) finished
   from recent r join public.works w on w.id=r.work_id
 )
 select jsonb_build_object('updates',coalesce((select jsonb_agg(work_id::text) from updates),'[]'::jsonb),
  'history',coalesce(jsonb_agg(jsonb_build_object('workId',work_id::text,'episodeNumber',episode_number,
    'progress',progress,'last_read_at',last_read_at,'hasRead',has_read,'finished',finished,
    'version',authoring.history_version(p_user,work_id,stamp,n))
    order by last_read_at desc,work_id desc),'[]'::jsonb)) into result from items;
 return result;
end $$;

create or replace function public.remove_reader_history(p_user uuid,p_work bigint,p_version text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then
  return '{"error":"AUTH_REQUIRED","status":401}';
 end if;
 if p_work is null or p_work<1 or p_version is null or p_version !~ '^[a-f0-9]{64}$' then
  return '{"error":"INVALID_REQUEST","status":400}';
 end if;
 -- Lock and remove the same snapshot. A newly inserted episode cannot be swept
 -- up by a later DELETE, and a more recent save invalidates the confirmation.
 with locked as materialized (
   select episode_id,last_read_at from authoring.reader_progress
   where user_id=p_user and work_id=p_work order by episode_id for update
 ), checked as (
   select authoring.history_version(p_user,p_work,max(last_read_at),count(*)) version from locked
 )
 delete from authoring.reader_progress p using locked l,checked c
 where p.user_id=p_user and p.work_id=p_work and p.episode_id=l.episode_id and c.version=p_version;
 if not found then return '{"error":"HISTORY_CHANGED","status":409}';end if;
 return '{"removed":true}';
end $$;

revoke all on function public.reader_library_state(uuid,boolean),public.remove_reader_history(uuid,bigint,text)
 from public,anon,authenticated,service_role;
grant execute on function public.reader_library_state(uuid,boolean),public.remove_reader_history(uuid,bigint,text) to service_role;
insert into authoring.migrations(version) values ('launch-107') on conflict do nothing;
notify pgrst,'reload schema';
commit;
