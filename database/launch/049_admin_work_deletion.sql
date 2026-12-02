begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-047') then
  raise exception 'Reviewed launch-047 prerequisite required';
 end if;
end $$;

create or replace function authoring.admin_can_trash_work(a public.admin_users)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(a.is_active and (a.role::text in ('SUPER_ADMIN','ADMIN')
  or a.role::text='SUB_ADMIN' and to_jsonb(a.permissions) ? 'WORK_DELETE'),false)
$$;
revoke all on function authoring.admin_can_trash_work(public.admin_users) from public,anon,authenticated,service_role;

create or replace function authoring.admin_work_was_published(w public.works,s authoring.work_state)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from authoring.publication_history where work_id=w.id)
  or (s.visibility='PUBLIC' and w.status::text in ('PUBLISHED','ONGOING','PAUSED','COMPLETED'))
$$;
revoke all on function authoring.admin_work_was_published(public.works,authoring.work_state) from public,anon,authenticated,service_role;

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
 and nullif(to_jsonb(u)->>'deleted_at','') is null
 and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now());
 if not found or not (authoring.workflow_can(a,'CONTENT_METADATA_READ') or authoring.workflow_can(a,'WORK_MGMT')
  or authoring.admin_can_trash_work(a)) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_query is null or length(p_query)>100 or p_offset is null or not(p_offset between 0 and 100000)
 or p_status is null or p_status not in ('ALL','PUBLIC','RESTRICTED','TRASH') or (p_work is not null and p_work<1) then
  return jsonb_build_object('error','INVALID_QUERY','status',400);
 end if;

 select coalesce(jsonb_agg(result.item order by result.id desc),'[]') into items from (
  select w.id,jsonb_build_object('id',w.id::text,'title',w.title,'author',au.pen_name,'status',w.status,
   'state',computed.state,'trashedAt',s.trashed_at,'version',s.version::text,
   'moderation',s.moderation_state,'contentType',w.content_type,
   'canTrash',authoring.admin_can_trash_work(a) and s.trashed_at is null
    and authoring.admin_work_was_published(w,s))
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

create or replace function public.admin_work_trash(p_admin uuid,p_work bigint,p_version bigint,p_request uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 s authoring.work_state;
 w public.works;
 prior authoring.workflow_receipts;
 payload jsonb;
 result jsonb;
 trashed timestamptz;
begin
 if not exists(select 1 from auth.users u join public.admin_users a on a.auth_user_id=u.id
   where u.id=p_admin and a.is_active and authoring.admin_can_trash_work(a)
   and u.email_confirmed_at is not null and u.is_anonymous is not true
   and nullif(to_jsonb(u)->>'deleted_at','') is null and (u.banned_until is null or u.banned_until<=now())
   for update of a)
   or exists(select 1 from public.readers where auth_user_id=p_admin and status::text is distinct from 'ACTIVE')
   or exists(select 1 from public.authors where auth_user_id=p_admin and status::text is distinct from 'APPROVED') then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_work is null or p_work<1 or p_version is null or p_version<1 or p_request is null
   or p_reason is null or length(p_reason)>500 or length(btrim(p_reason))<3 then
  return jsonb_build_object('error','INVALID_FIELD','status',400);
 end if;
 payload:=jsonb_build_object('workId',p_work::text,'version',p_version::text,'reason',btrim(p_reason));
 select * into prior from authoring.workflow_receipts where user_id=p_admin and request_id=p_request;
 if found then
  if prior.action<>'work-trash' or prior.payload<>payload then
   return jsonb_build_object('error','IDEMPOTENCY_CONFLICT','status',409);
  end if;
  return prior.result;
 end if;
 select * into w from public.works where id=p_work for update;
 if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 select * into s from authoring.work_state where work_id=p_work for update;
 if not found then return jsonb_build_object('error','WORK_STATE_MIGRATION_REQUIRED','status',503); end if;
 if s.version<>p_version then return jsonb_build_object('error','WORK_CONFLICT','status',409); end if;
 if s.trashed_at is not null or not authoring.admin_work_was_published(w,s) then
  return jsonb_build_object('error','WORK_NOT_PUBLIC','status',409);
 end if;
 perform 1 from authoring.schedules q join public.episodes e on e.id=q.episode_id where e.work_id=p_work for update of q;
 if exists(select 1 from authoring.schedules q join public.episodes e on e.id=q.episode_id where e.work_id=p_work and q.status='RUNNING') then
  return jsonb_build_object('error','SCHEDULE_RUNNING','status',409);
 end if;
 trashed:=clock_timestamp();
 update authoring.schedules q set status='CANCELLED',updated_at=trashed
  from public.episodes e where e.id=q.episode_id and e.work_id=p_work and q.status='PENDING';
 perform 1 from public.episodes where work_id=p_work for update;
 insert into authoring.cancelled_episode_schedules(work_id,episode_id,previous_status,scheduled_at)
  select work_id,id,status::text,scheduled_at from public.episodes
  where work_id=p_work and (status::text='SCHEDULED' or (status::text in ('DRAFT','PUBLISHED') and scheduled_at>now()));
 update public.episodes set status='DRAFT',scheduled_at=null where work_id=p_work
  and (status::text='SCHEDULED' or (status::text in ('DRAFT','PUBLISHED') and scheduled_at>now()));
 update public.works set status='DRAFT' where id=p_work;
 update authoring.work_state set visibility='PRIVATE',trashed_at=trashed,version=version+1,updated_at=trashed where work_id=p_work;
 result:=jsonb_build_object('workId',p_work::text,'trashedAt',trashed,'version',(s.version+1)::text);
 insert into authoring.workflow_events(actor_user_id,action,target,work_id,reason,detail)
 values(p_admin,'WORK_TRASH','WORK:'||p_work,p_work,btrim(p_reason),
   jsonb_build_object('previousVisibility',s.visibility,'previousStatus',w.status,'version',result->>'version'));
 insert into authoring.workflow_receipts(user_id,request_id,action,payload,result)
 values(p_admin,p_request,'work-trash',payload,result);
 return result;
end $$;
revoke all on function public.admin_work_trash(uuid,bigint,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.admin_work_trash(uuid,bigint,bigint,uuid,text) to service_role;

-- Both legacy and workflow consoles use the same revision and audit contract.
-- This service entry point adds the workflow permission to the editable set.
create or replace function public.admin_update_workflow_permissions(p_user uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 who jsonb;
 target public.admin_users;
 expected text;
 old_value jsonb;
 new_value jsonb;
 selected jsonb;
 editable constant text[]:=array['OPERATIONS_READ','ACCOUNTS_READ','CONTENT_METADATA_READ','CASE_READ','CASE_RESOLVE',
  'CONTENT_REVIEW','COMMENT_REPORT','CONTENT_MODERATE','WORK_DELETE','CURATION_WRITE','AUDIT_READ','ACCOUNT_MODERATE','SETTLEMENTS_READ'];
begin
 perform 1 from public.admin_users where auth_user_id=p_user and is_active and role::text='SUPER_ADMIN' for update;
 if not found then return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403); end if;
 who:=public.launch_account_actor(p_user);
 if who->'admin'->>'role' is distinct from 'SUPER_ADMIN'
  or who->'admin'->>'is_active' is distinct from 'true' then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
  if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) k where k not in ('adminId','revision','permissions','reason'))
   or jsonb_typeof(p_data->'permissions') is distinct from 'array' or length(btrim(coalesce(p_data->>'reason',''))) not between 3 and 500 then
   return jsonb_build_object('error','INVALID_PERMISSIONS','status',400); end if;
  if jsonb_array_length(p_data->'permissions')>cardinality(editable) or exists(select 1 from jsonb_array_elements_text(p_data->'permissions') x where x is null or not x=any(editable)) then
   return jsonb_build_object('error','INVALID_PERMISSIONS','status',400); end if;
  select * into target from public.admin_users where id::text=p_data->>'adminId' for update;
  if not found then return jsonb_build_object('error','ADMIN_NOT_FOUND','status',404); end if;
  if target.role is distinct from 'SUB_ADMIN' or target.auth_user_id=p_user then return jsonb_build_object('error','PROTECTED_ACCOUNT','status',403); end if;
  expected:=md5(jsonb_build_array(target.permissions,target.role,target.is_active,target.auth_user_id,target.updated_at)::text);
  if expected is distinct from p_data->>'revision' then return jsonb_build_object('error','CONFLICT','status',409); end if;
  old_value:=jsonb_build_object('permissions',target.permissions);
  select coalesce(jsonb_agg(v order by v),'[]') into selected from (
   select jsonb_array_elements_text(p_data->'permissions') v union
   select value from jsonb_array_elements_text(coalesce(target.permissions,'[]'::jsonb)) where not value=any(editable)) preserved;
  update public.admin_users set permissions=selected,updated_at=clock_timestamp() where id=target.id;
  new_value:=jsonb_build_object('permissions',selected);
  insert into launch_recovery.admin_permission_audit(actor_id,target_id,reason,before_value,after_value)
   values(p_user,target.id,btrim(p_data->>'reason'),old_value,new_value);
  return jsonb_build_object('saved',true);
end $$;
revoke all on function public.admin_update_workflow_permissions(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_update_workflow_permissions(uuid,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-049') on conflict do nothing;
notify pgrst,'reload schema';
commit;
