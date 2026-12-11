begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-066') then raise exception 'Reviewed launch-066 required';end if;
end $$;

-- A finale can independently complete a series. Record the observation once,
-- so reopening a series cannot bring a satisfied request back to the inbox.
create table if not exists authoring.satisfied_serial_reviews(
 change_id uuid primary key references authoring.publication_changes(id) on delete cascade,
 observed_at timestamptz not null default clock_timestamp()
);
alter table authoring.satisfied_serial_reviews enable row level security;
revoke all on authoring.satisfied_serial_reviews from public,anon,authenticated,service_role;
create index if not exists change_serial_work on authoring.publication_changes(work_id)
 where kind='operation' and arguments->>'action'='serial-state';

create or replace function authoring.record_satisfied_serial_reviews(wid bigint)
returns void language sql set search_path='' as $$
 insert into authoring.satisfied_serial_reviews(change_id)
 select c.id from authoring.publication_changes c
 join authoring.work_state s on s.work_id=c.work_id
 join public.works w on w.id=s.work_id and w.author_id=s.author_id
 join public.authors a on a.id=w.author_id and a.auth_user_id=c.user_id
 where (wid is null or c.work_id=wid) and c.kind='operation' and c.arguments->>'action'='serial-state'
 and c.arguments#>>'{data,schedulePolicy}'='KEEP' and c.candidate#>>'{result,cancelledSchedules}'='0'
 and s.visibility='PUBLIC' and s.trashed_at is null and s.updated_at>=c.created_at
 and s.version>case when c.baseline#>>'{state,version}' ~ '^[0-9]{1,19}$' then (c.baseline#>>'{state,version}')::numeric end
 and c.baseline#>>'{state,serial_state}'<>s.serial_state
 and c.arguments#>>'{data,serialState}'=s.serial_state and c.candidate#>>'{after,state,serial_state}'=s.serial_state
 and c.candidate#>>'{after,work,status}'=w.status::text
 and c.candidate#>'{after,work,is_completed}'=to_jsonb(w.is_completed)
 and not exists(select from authoring.publication_change_decisions d where d.change_id=c.id)
 on conflict do nothing
$$;
revoke all on function authoring.record_satisfied_serial_reviews(bigint) from public,anon,authenticated,service_role;
create or replace function authoring.check_serial_reviews() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 perform authoring.record_satisfied_serial_reviews(new.work_id);
 return null;
end $$;
revoke all on function authoring.check_serial_reviews() from public,anon,authenticated,service_role;
drop trigger if exists observe_serial_reviews on authoring.work_state;
-- Wait until works, work_state and any explicit decision have all been written.
create constraint trigger observe_serial_reviews after update of serial_state on authoring.work_state
 deferrable initially deferred for each row when(old.serial_state is distinct from new.serial_state)
 execute function authoring.check_serial_reviews();
select authoring.record_satisfied_serial_reviews(null);

-- A subsequently approved cover replaces older unanswered
-- cover submissions from the same author. No administrator decision is fabricated.
create or replace view authoring.effective_review_decisions as
 select d.change_id,d.admin_user_id,d.decision,d.reason,d.result,d.created_at
 from authoring.publication_change_decisions d
 union all
 select s.change_id,null::uuid,'ALREADY_APPLIED'::text,null::text,'{}'::jsonb,s.observed_at
 from authoring.satisfied_serial_reviews s
 where not exists(select from authoring.publication_change_decisions d where d.change_id=s.change_id)
 union all
 select c.id,null::uuid,'SUPERSEDED'::text,null::text,
   jsonb_build_object('supersededBy',newer.id),newer.approved
 from authoring.publication_changes c
 cross join lateral (
  select n.id,d.created_at approved
  from authoring.publication_changes n
  join authoring.publication_change_decisions d on d.change_id=n.id and d.decision='APPROVE'
  where n.work_id=c.work_id and n.user_id=c.user_id and n.kind='file' and n.arguments->>'action'='commit'
   and n.created_at>c.created_at and n.candidate#>>'{after,state,cover_file_id}' is not null
  order by d.created_at,n.id limit 1
 ) newer
 where c.kind='file' and c.arguments->>'action'='commit'
 and c.candidate#>>'{after,state,cover_file_id}' is not null
 and not exists(select from authoring.publication_change_decisions d where d.change_id=c.id);
revoke all on authoring.effective_review_decisions from public,anon,authenticated,service_role;
create index if not exists change_cover_order on authoring.publication_changes(work_id,user_id,created_at)
 where kind='file' and arguments->>'action'='commit';

-- Retain the installed versions of all role, permission and idempotency checks.
-- Only redirect FROM / JOIN reads. The immutable table remains the insert target
-- and the sole source of human audit events and deletion safeguards.
do $patch$
declare f record; original text; revised text;
begin
 for f in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where (n.nspname,p.proname) in (
   ('public','admin_home_queues'),('public','admin_member_directory'),
   ('launch_recovery','member_directory_meta'),('public','admin_publication_changes'),
   ('authoring','work_insights'),('authoring','first_registration_original_works'),
   ('public','creator_works'))
  and p.prosrc like '%authoring.publication_change_decisions%'
 loop
  original:=pg_get_functiondef(f.oid);
  if f.proname='work_insights' then
   revised:=replace(original,'left join authoring.publication_change_decisions ','left join authoring.effective_review_decisions ');
  else
   revised:=regexp_replace(original,'(from|join) authoring[.]publication_change_decisions([[:space:]])',
    '\1 authoring.effective_review_decisions\2','gi');
  end if;
  if revised<>original then execute revised;end if;
 end loop;
end $patch$;

create or replace function public.admin_review_queue(p_user uuid,p_work bigint,p_done boolean,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a public.admin_users:=authoring.admin_queue_actor(p_user); result jsonb;
begin
 if a.role::text not in ('SUPER_ADMIN','ADMIN','SUB_ADMIN') or authoring.workflow_can(a,'CONTENT_REVIEW') is not true then return '{"error":"ADMIN_REQUIRED","status":403}';end if;
 if p_done is null or p_offset is null or p_offset<0 or p_work<1 then return '{"error":"INVALID_FIELD","status":400}';end if;
 with requests as materialized (
  select c.id,c.work_id,c.kind,c.arguments->>'action' op,c.created_at,w.title,d.decision,d.reason,d.created_at decided
  from authoring.publication_changes c join public.works w on w.id=c.work_id
  left join authoring.effective_review_decisions d on d.change_id=c.id where p_work is null or c.work_id=p_work
 ), page as materialized (
  select * from requests where (decision is not null)=p_done order by decided desc,created_at,id offset p_offset limit 25
 ), baselines as materialized (
  select x.work_id,authoring.change_baseline(x.work_id) snapshot from (select distinct work_id from page where decision is null) x
 )
 select jsonb_build_object('pending',count(*) filter(where decision is null),'done',count(decision),
  'changes',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'workId',p.work_id::text,'title',p.title,'kind',p.kind,'action',p.op,
   'createdAt',p.created_at,'decision',p.decision,'reason',p.reason,'decidedAt',p.decided,
   'baselineChanged',p.decision is null and b.snapshot is distinct from (c.baseline-'draft'))
   order by p.decided desc,p.created_at,p.id),'[]') from page p join authoring.publication_changes c on c.id=p.id left join baselines b on b.work_id=p.work_id))
 into result from requests;
 return result;
end $$;
revoke all on function public.admin_review_queue(uuid,bigint,boolean,integer) from public,anon,authenticated;
grant execute on function public.admin_review_queue(uuid,bigint,boolean,integer) to service_role;
insert into authoring.migrations(version) values('launch-089') on conflict do nothing;
notify pgrst,'reload schema';
commit;
