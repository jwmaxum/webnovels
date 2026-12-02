begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-051') then
  raise exception 'Reviewed launch-051 prerequisite required';
 end if;
end $$;

create index if not exists authoring_schedules_episode_idx on authoring.schedules(episode_id);
create index if not exists cancelled_episode_schedules_work_idx on authoring.cancelled_episode_schedules(work_id);

create or replace function authoring.admin_can_restore_work(p_admin uuid)
returns boolean language sql stable set search_path='' as $$
 select authoring.stage46_has_perm(authoring.admin_queue_actor(p_admin),'SUPER_ADMIN')
 and not exists(select 1 from public.readers where auth_user_id=p_admin and status::text is distinct from 'ACTIVE')
 and not exists(select 1 from public.authors where auth_user_id=p_admin and status::text is distinct from 'APPROVED')
$$;
revoke all on function authoring.admin_can_restore_work(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.admin_restore_work_snapshot(p_admin uuid,s authoring.work_state)
returns jsonb language plpgsql stable set search_path='' set timezone='UTC' as $$
declare
 purchases jsonb;
 counts jsonb;
 active_jobs jsonb;
 legacy_jobs jsonb;
 review jsonb;
begin
 -- Use the same paid ledger totals as the trash detail, including a single debit per bundle.
 purchases:=public.admin_trashed_work_context(p_admin,s.work_id,'PURCHASES',0)->'purchases';
 if purchases is null then return null; end if;

 select jsonb_build_object('pending',count(*) filter(where q.status='PENDING'),
  'running',count(*) filter(where q.status='RUNNING'),
  'cancelled',count(*) filter(where q.status='CANCELLED'),
  'failed',count(*) filter(where q.status='FAILED'),
  'published',count(*) filter(where q.status='SUCCEEDED')),
  coalesce(jsonb_agg(jsonb_build_array(q.id,q.episode_id,q.version_id,q.status,q.due_at,q.updated_at) order by q.id)
   filter(where q.status in ('PENDING','RUNNING')),'[]') into counts,active_jobs
 from public.episodes e join authoring.schedules q on q.episode_id=e.id where e.work_id=s.work_id;

 select coalesce(jsonb_agg(jsonb_build_array(e.id,e.status,e.scheduled_at) order by e.id),'[]') into legacy_jobs
 from public.episodes e where e.work_id=s.work_id
 and (e.status::text='SCHEDULED' or (e.status::text in ('DRAFT','PUBLISHED') and e.scheduled_at>now()));

 review:=jsonb_build_object('workId',s.work_id::text,'version',s.version::text,'trashedAt',s.trashed_at,
  'purchaseCount',purchases->'total','purchasePoints',purchases->'points',
  'schedules',counts||jsonb_build_object('legacy',jsonb_array_length(legacy_jobs),
   'archivedLegacy',(select count(*) from authoring.cancelled_episode_schedules where work_id=s.work_id)));
 return review||jsonb_build_object('reviewToken',encode(sha256(convert_to(
  jsonb_build_array(p_admin,review,active_jobs,legacy_jobs)::text,'UTF8')),'hex'));
end $$;
revoke all on function authoring.admin_restore_work_snapshot(uuid,authoring.work_state) from public,anon,authenticated,service_role;

create or replace function public.admin_work_restore_check(p_admin uuid,p_work bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 s authoring.work_state;
 review jsonb;
begin
 if not authoring.admin_can_restore_work(p_admin) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_work is null or p_work<1 then return jsonb_build_object('error','INVALID_FIELD','status',400); end if;
 select * into s from authoring.work_state where work_id=p_work and trashed_at is not null;
 if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 review:=authoring.admin_restore_work_snapshot(p_admin,s);
 return coalesce(review,jsonb_build_object('error','WORKFLOW_UNAVAILABLE','status',503));
end $$;
revoke all on function public.admin_work_restore_check(uuid,bigint) from public,anon,authenticated;
grant execute on function public.admin_work_restore_check(uuid,bigint) to service_role;

create or replace function public.admin_work_restore(
 p_admin uuid,p_work bigint,p_version bigint,p_review text,p_request uuid,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 s authoring.work_state;
 prior authoring.workflow_receipts;
 payload jsonb;
 review jsonb;
 result jsonb;
 restored timestamptz;
begin
 -- Serialize retries per administrator and recheck the same account boundary used by preview.
 perform 1 from public.admin_users a where a.auth_user_id=p_admin and a.is_active and a.role='SUPER_ADMIN' for update;
 if not found or not authoring.admin_can_restore_work(p_admin) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_work is null or p_work<1 or p_version is null or p_version<1 or p_request is null
  or p_review is null or p_review !~ '^[0-9a-f]{64}$'
  or p_reason is null or length(p_reason)>500 or length(btrim(p_reason))<3 then
  return jsonb_build_object('error','INVALID_FIELD','status',400);
 end if;
 payload:=jsonb_build_object('workId',p_work::text,'version',p_version::text,'reviewToken',p_review,'reason',btrim(p_reason));
 select * into prior from authoring.workflow_receipts where user_id=p_admin and request_id=p_request;
 if found then
  if prior.action<>'work-restore' or prior.payload<>payload then
   return jsonb_build_object('error','IDEMPOTENCY_CONFLICT','status',409);
  end if;
  return prior.result;
 end if;

 -- Match the authoring worker lock order for the work, episodes and schedules.
 perform 1 from public.works where id=p_work for update;
 select * into s from authoring.work_state where work_id=p_work for update;
 if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 if s.version<>p_version or s.trashed_at is null then return jsonb_build_object('error','WORK_CONFLICT','status',409); end if;
 perform 1 from public.episodes where work_id=p_work for update;
 perform 1 from authoring.schedules q join public.episodes e on q.episode_id=e.id
  where e.work_id=p_work and q.status in ('PENDING','RUNNING') for update of q;
 review:=authoring.admin_restore_work_snapshot(p_admin,s);
 if review is null then return jsonb_build_object('error','WORKFLOW_UNAVAILABLE','status',503); end if;
 if (review #>> '{schedules,running}')::bigint>0 then
  return jsonb_build_object('error','SCHEDULE_RUNNING','status',409);
 end if;
 if review->>'reviewToken' is distinct from p_review then
  return jsonb_build_object('error','RESTORE_REVIEW_CHANGED','status',409);
 end if;

 restored:=clock_timestamp();
 update authoring.schedules q set status='CANCELLED',updated_at=restored
  from public.episodes e where e.id=q.episode_id and e.work_id=p_work and q.status='PENDING';
 insert into authoring.cancelled_episode_schedules(work_id,episode_id,previous_status,scheduled_at,cancelled_at)
  select work_id,id,status::text,scheduled_at,restored from public.episodes where work_id=p_work
  and (status::text='SCHEDULED' or (status::text in ('DRAFT','PUBLISHED') and scheduled_at>now()));
 update public.episodes set status='DRAFT',scheduled_at=null where work_id=p_work
  and (status::text='SCHEDULED' or (status::text in ('DRAFT','PUBLISHED') and scheduled_at>now()));
 update public.works set status='DRAFT' where id=p_work and status::text is distinct from 'DRAFT';
 update authoring.work_state set visibility='PRIVATE',trashed_at=null,version=version+1,updated_at=restored where work_id=p_work;

 result:=jsonb_build_object('workId',p_work::text,'version',(s.version+1)::text,'visibility','PRIVATE','restoredAt',restored);
 insert into authoring.workflow_events(actor_user_id,action,target,work_id,reason,detail,created_at)
 values(p_admin,'WORK_RESTORE','WORK:'||p_work,p_work,btrim(p_reason),
  jsonb_build_object('visibility','PRIVATE','version',result->'version','previousTrashedAt',review->'trashedAt',
   'purchaseCount',review->'purchaseCount','purchasePoints',review->'purchasePoints','schedulesBefore',review->'schedules'),restored);
 insert into authoring.workflow_receipts(user_id,request_id,action,payload,result)
 values(p_admin,p_request,'work-restore',payload,result);
 return result;
end $$;
revoke all on function public.admin_work_restore(uuid,bigint,bigint,text,uuid,text) from public,anon,authenticated;
grant execute on function public.admin_work_restore(uuid,bigint,bigint,text,uuid,text) to service_role;

insert into authoring.migrations(version) values('launch-052') on conflict do nothing;
notify pgrst,'reload schema';
commit;
