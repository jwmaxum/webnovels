begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
   or not exists(select 1 from authoring.migrations where version='authoring-022')
   or not exists(select 1 from authoring.migrations where version='authoring-014') then
  raise exception 'Reviewed authoring workflow prerequisites required';
 end if;
end $$;

do $$ begin
 if to_regprocedure('authoring.creator_works_before_disposal(uuid,text,bigint,jsonb,uuid,text,bigint)') is null then
  alter function public.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) set schema authoring;
  alter function authoring.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) rename to creator_works_before_disposal;
 end if;
end $$;
revoke all on function authoring.creator_works_before_disposal(uuid,text,bigint,jsonb,uuid,text,bigint) from public,anon,authenticated,service_role;

create or replace function public.creator_works(
 p_user_id uuid,p_action text,p_work_id bigint default null,p_data jsonb default '{}',
 p_key uuid default null,p_filter text default 'all',p_after bigint default 0
) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; v_author_id bigint;
begin
 if p_action='trash' then
  -- Publication and deletion share the writer's author -> work lock order. The existing
  -- review workflow reads publication history only after the concurrent publisher commits.
  select id into v_author_id from public.authors where auth_user_id=p_user_id for update;
  perform 1 from public.works w where w.id=p_work_id and w.author_id=v_author_id for update;
 end if;
 result:=authoring.creator_works_before_disposal(p_user_id,p_action,p_work_id,p_data,p_key,p_filter,p_after);
 if p_action='list' and jsonb_typeof(result->'works')='array' then
  result:=jsonb_set(result,'{works}',coalesce((
   select jsonb_agg(item || jsonb_build_object('hasPublicationHistory',
    exists(select 1 from authoring.publication_history h where h.work_id=(item->>'id')::bigint)
    or item->>'visibility'='PUBLIC') order by ord)
   from jsonb_array_elements(result->'works') with ordinality rows(item,ord)
  ),'[]'::jsonb));
 end if;
 return result;
end $$;
revoke all on function public.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) to service_role;

create or replace function public.admin_work_directory(p_admin uuid,p_query text,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users;
 needle text:=lower(btrim(p_query));
 works jsonb;
begin
 select x.* into a from public.admin_users x join auth.users u on u.id=x.auth_user_id
  where u.id=p_admin and x.is_active and u.email_confirmed_at is not null
  and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now());
 if not found or not (authoring.workflow_can(a,'CONTENT_METADATA_READ') or authoring.workflow_can(a,'WORK_MGMT')) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_query is null or length(p_query)>100 or p_offset is null or p_offset<0 or p_offset>100000 then
  return jsonb_build_object('error','INVALID_QUERY','status',400);
 end if;
 select coalesce(jsonb_agg(x.item order by x.id desc),'[]') into works from (
  select w.id,jsonb_build_object('id',w.id::text,'title',w.title,'author',au.pen_name,'status',w.status,
   'trashedAt',s.trashed_at,'version',s.version::text,'moderation',s.moderation_state) as item
  from public.works w join authoring.work_state s on s.work_id=w.id left join public.authors au on au.id=w.author_id
  where needle='' or w.id::text=needle or strpos(lower(w.title),needle)>0 or strpos(lower(au.pen_name),needle)>0
  order by w.id desc limit 31 offset p_offset
 ) x;
 return jsonb_build_object('works',case when jsonb_array_length(works)>30 then works-30 else works end,
  'nextOffset',case when jsonb_array_length(works)>30 and p_offset<99970 then p_offset+30 else null end);
end $$;
revoke all on function public.admin_work_directory(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.admin_work_directory(uuid,text,integer) to service_role;

-- The edge runs both password checks. Only the verified actor and action metadata enter the database.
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
   where u.id=p_admin and a.is_active and a.role::text='SUPER_ADMIN'
   and u.email_confirmed_at is not null and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now())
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
 if s.visibility<>'PUBLIC' or s.trashed_at is not null or w.status::text not in ('PUBLISHED','ONGOING','PAUSED','COMPLETED') then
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
insert into authoring.migrations(version) values('launch-046') on conflict do nothing;
notify pgrst,'reload schema';
commit;
