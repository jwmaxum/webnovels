begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-046') then
  raise exception 'Reviewed launch-046 prerequisite required';
 end if;
end $$;

create or replace function public.admin_work_browse(
 p_admin uuid,p_query text,p_offset integer,p_status text,p_work bigint
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users;
 needle text:=lower(btrim(p_query));
 items jsonb;
begin
 select x.* into a from public.admin_users x join auth.users u on u.id=x.auth_user_id
 where u.id=p_admin and x.is_active and u.email_confirmed_at is not null
 and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now());
 if not found or not (authoring.workflow_can(a,'CONTENT_METADATA_READ') or authoring.workflow_can(a,'WORK_MGMT')) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_query is null or length(p_query)>100 or p_offset is null or not(p_offset between 0 and 100000)
 or p_status is null or p_status not in ('ALL','PUBLIC','RESTRICTED','TRASH') or (p_work is not null and p_work<1) then
  return jsonb_build_object('error','INVALID_QUERY','status',400);
 end if;

 select coalesce(jsonb_agg(result.item order by result.id desc),'[]') into items from (
  select w.id,jsonb_build_object('id',w.id::text,'title',w.title,'author',au.pen_name,'status',w.status,
   'state',computed.state,'trashedAt',s.trashed_at,'version',s.version::text,
   'moderation',s.moderation_state,'contentType',w.content_type)
   || case when p_work is null then '{}'::jsonb else
    jsonb_build_object('description',w.description,'episodeCount',
     (select count(*) from public.episodes e where e.work_id=w.id))
   end as item
  from public.works w
  join authoring.work_state s on s.work_id=w.id
  left join public.authors au on au.id=w.author_id
  cross join lateral (values(case when s.trashed_at is not null then 'TRASH'
   when s.moderation_state='RESTRICTED' then 'RESTRICTED'
   when s.visibility='PUBLIC' and w.status::text in ('PUBLISHED','ONGOING','PAUSED','COMPLETED') then 'PUBLIC'
   else 'PRIVATE' end)) computed(state)
  where case when p_work is not null then w.id=p_work
   else (p_status='ALL' or computed.state=p_status)
    and (needle='' or w.id::text=needle or strpos(lower(w.title),needle)>0 or strpos(lower(au.pen_name),needle)>0)
   end
  order by w.id desc limit (case when p_work is not null then 1 else 31 end)
  offset (case when p_work is not null then 0 else p_offset end)
 ) result;

 if p_work is not null then
  if jsonb_array_length(items)=0 then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
  return jsonb_build_object('work',items->0);
 end if;
 return jsonb_build_object('works',case when jsonb_array_length(items)>30 then items-30 else items end,
  'nextOffset',case when jsonb_array_length(items)>30 and p_offset<=99970 then p_offset+30 else null end);
end $$;
revoke all on function public.admin_work_browse(uuid,text,integer,text,bigint) from public,anon,authenticated;
grant execute on function public.admin_work_browse(uuid,text,integer,text,bigint) to service_role;

-- Retain the existing unfiltered service RPC contract for earlier callers.
create or replace function public.admin_work_directory(p_admin uuid,p_query text,p_offset integer)
returns jsonb language sql stable security definer set search_path='' as $$
 select public.admin_work_browse(p_admin,p_query,p_offset,'ALL',null)
$$;
revoke all on function public.admin_work_directory(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.admin_work_directory(uuid,text,integer) to service_role;
insert into authoring.migrations(version) values('launch-047') on conflict do nothing;
notify pgrst,'reload schema';
commit;
