begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-058') then
  raise exception 'Reviewed launch-058 prerequisite required';
 end if;
end $$;

create table if not exists authoring.copyright_reports(
 id uuid primary key default gen_random_uuid(),
 work_id bigint not null references public.works(id) on delete restrict,
 reporter_id uuid references auth.users(id) on delete set null,
 reporter_type text not null check (reporter_type in ('MEMBER','GUEST')),
 contact_email text not null check (length(contact_email) between 3 and 254),
 relationship text not null check (relationship in ('RIGHTS_HOLDER','REPRESENTATIVE','OTHER')),
 source text check (length(source) between 9 and 2048),
 details text not null check (length(details) between 20 and 4000),
 request_id uuid not null unique,
 fingerprint text not null unique check (fingerprint ~ '^[a-f0-9]{64}$'),
 network_key text not null check (network_key ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 decision text check (decision in ('REPUBLISH','DELETE')),
 reviewed_by uuid references auth.users(id) on delete restrict,
 reviewed_at timestamptz,
 review_reason text check (length(review_reason) between 3 and 500),
 check ((decision is null and reviewed_by is null and reviewed_at is null and review_reason is null)
  or (decision is not null and reviewed_by is not null and reviewed_at is not null and review_reason is not null))
);
create index if not exists copyright_reports_work_idx on authoring.copyright_reports(work_id,created_at desc,id desc);
create index if not exists copyright_reports_pending_idx on authoring.copyright_reports(work_id) where decision is null;
create index if not exists copyright_reports_email_idx on authoring.copyright_reports(contact_email,created_at desc);
create index if not exists copyright_reports_network_idx on authoring.copyright_reports(network_key,created_at desc);
alter table authoring.copyright_reports enable row level security;
revoke all on authoring.copyright_reports from public,anon,authenticated,service_role;

create or replace function authoring.guard_copyright_report_hold()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (new.moderation_state is distinct from 'RESTRICTED' or new.moderation_reason is distinct from 'COPYRIGHT_REPORT_PENDING')
  and exists(select 1 from authoring.copyright_reports r where r.work_id=old.work_id and r.decision is null) then
  raise exception using errcode='23514',message='COPYRIGHT_REPORT_PENDING';
 end if;
 return new;
end $$;
revoke all on function authoring.guard_copyright_report_hold() from public,anon,authenticated,service_role;
drop trigger if exists copyright_report_hold on authoring.work_state;
create trigger copyright_report_hold before update of moderation_state,moderation_reason on authoring.work_state
 for each row execute function authoring.guard_copyright_report_hold();

create or replace function public.copyright_report_works(p_query text,p_work bigint,p_user uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 needle text:=lower(btrim(p_query));
 allow_adult boolean:=authoring.is_adult_confirmed(p_user);
 items jsonb;
begin
 if p_query is null or length(p_query)>100 or p_query ~ '[[:cntrl:]]' or (p_work is not null and p_work<1) then
  return jsonb_build_object('error','INVALID_COPYRIGHT_QUERY','status',400);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id::text,'title',i.title,'author',i.author,'contentType',i.content_type)
  order by i.published_at desc nulls last,i.id desc),'[]') into items
 from (
  select w.id,w.title,coalesce(a.pen_name,w.author,'') author,w.content_type,w.published_at
  from public.works w left join public.authors a on a.id=w.author_id
  where (p_work is null or w.id=p_work) and (w.published_at is null or w.published_at<=now())
   and (needle='' or w.id::text=needle or strpos(lower(w.title),needle)>0 or strpos(lower(coalesce(a.pen_name,w.author,'')),needle)>0)
   and authoring.stage38_work_visible(w.id,allow_adult)
  order by w.published_at desc nulls last,w.id desc limit 20
 ) i;
 return jsonb_build_object('items',items);
end $$;
revoke all on function public.copyright_report_works(text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.copyright_report_works(text,bigint,uuid) to service_role;

create or replace function public.copyright_submit_report(
 p_user uuid,p_work bigint,p_email text,p_relationship text,p_source text,p_details text,p_request uuid,p_network_key text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 email text:=lower(btrim(p_email));
 claim_source text:=nullif(btrim(p_source),'');
 claim_details text:=btrim(p_details);
 claim_fingerprint text;
 existing authoring.copyright_reports;
 state authoring.work_state;
 report_id uuid;
 received_at timestamptz;
begin
 if p_work is null or p_work<1 or p_request is null or email is null or length(email)>254
  or email !~ '^[^[:space:]<>@]+@[^[:space:]<>@.]+([.][^[:space:]<>@.]+)+$' or email ~ '[[:cntrl:]]'
  or p_relationship is null or p_relationship not in ('RIGHTS_HOLDER','REPRESENTATIVE','OTHER')
  or (claim_source is not null and (length(claim_source)>2048 or claim_source !~* '^https://[^[:space:]<>@/#?]+([/?#]|$)'
   or claim_source ~ '[[:space:][:cntrl:]<>]'))
  or claim_details is null or length(claim_details) not between 20 and 4000
  or translate(claim_details,E'\n\r\t','') ~ '[[:cntrl:]]'
  or p_network_key is null or p_network_key !~ '^[a-f0-9]{64}$' then
  return jsonb_build_object('error','INVALID_COPYRIGHT_REPORT','status',400);
 end if;
 if p_user is not null and not exists(select 1 from auth.users u where u.id=p_user and u.email_confirmed_at is not null
  and not coalesce(u.is_anonymous,false) and nullif(to_jsonb(u)->>'deleted_at','') is null
  and (u.banned_until is null or u.banned_until<=now())) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;

 claim_fingerprint:=encode(sha256(convert_to(jsonb_build_array(p_work,email,p_relationship,claim_source,claim_details)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended('copyright-request:'||p_request,0));
 select * into existing from authoring.copyright_reports r where r.request_id=p_request;
 if found then
  if existing.fingerprint is distinct from claim_fingerprint then
   return jsonb_build_object('error','IDEMPOTENCY_CONFLICT','status',409);
  end if;
  return jsonb_build_object('reportId',existing.id,'duplicate',true);
 end if;

 -- Lock both buckets so transactions cannot overrun either intake limit.
 perform pg_advisory_xact_lock(hashtextextended('copyright-network:'||p_network_key,0));
 perform pg_advisory_xact_lock(hashtextextended('copyright-email:'||email,0));
 select * into existing from authoring.copyright_reports r where r.fingerprint=claim_fingerprint;
 if found then return jsonb_build_object('reportId',existing.id,'duplicate',true); end if;
 received_at:=clock_timestamp();
 if (select count(*) from authoring.copyright_reports r where r.network_key=p_network_key and r.created_at>received_at-interval '1 hour')>=5
  or (select count(*) from authoring.copyright_reports r where r.contact_email=email and r.created_at>received_at-interval '1 day')>=5 then
  return jsonb_build_object('error','RATE_LIMITED','status',429);
 end if;

 perform 1 from public.works where id=p_work and (published_at is null or published_at<=now()) for update;
 if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 select * into state from authoring.work_state where work_id=p_work for update;
 if not found or state.trashed_at is not null or state.visibility is distinct from 'PUBLIC' or not (
   authoring.stage8_visible(p_work) or (state.moderation_state='RESTRICTED' and state.moderation_reason='COPYRIGHT_REPORT_PENDING'
    and exists(select 1 from authoring.copyright_reports r where r.work_id=p_work and r.decision is null))) then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404);
 end if;
 insert into authoring.copyright_reports(work_id,reporter_id,reporter_type,contact_email,relationship,source,details,request_id,fingerprint,network_key)
  values(p_work,p_user,case when p_user is null then 'GUEST' else 'MEMBER' end,email,p_relationship,claim_source,claim_details,p_request,claim_fingerprint,p_network_key)
  returning id into report_id;
 update authoring.work_state set moderation_state='RESTRICTED',moderation_reason='COPYRIGHT_REPORT_PENDING',
  version=version+1,updated_at=clock_timestamp() where work_id=p_work;
 return jsonb_build_object('reportId',report_id,'duplicate',false);
end $$;
revoke all on function public.copyright_submit_report(uuid,bigint,text,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.copyright_submit_report(uuid,bigint,text,text,text,text,uuid,text) to service_role;

create or replace function authoring.copyright_can_republish(a public.admin_users)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(a.is_active and (a.role::text in ('SUPER_ADMIN','ADMIN') or (a.role::text='SUB_ADMIN' and a.permissions ? 'CONTENT_MODERATE')),false)
$$;
revoke all on function authoring.copyright_can_republish(public.admin_users) from public,anon,authenticated,service_role;

create or replace function public.admin_copyright_report_list(p_admin uuid,p_work bigint,p_offset integer,p_status text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users:=authoring.admin_queue_actor(p_admin);
 can_republish boolean:=authoring.copyright_can_republish(a);
 can_delete boolean:=authoring.admin_can_trash_work(a);
 work jsonb;
 items jsonb;
 page_size constant integer:=20;
 next_offset integer;
begin
 if not (can_republish or can_delete) then return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403); end if;
 if (p_work is not null and p_work<1) or p_offset is null or p_offset not between 0 and 100000
  or p_status is null or p_status not in ('PENDING','ALL') then return jsonb_build_object('error','INVALID_COPYRIGHT_QUERY','status',400); end if;
 if p_work is null then
  select coalesce(jsonb_agg(jsonb_build_object('workId',i.id::text,'title',i.title,'workVersion',i.version::text,
   'pendingCount',i.pending_count,'latestAt',i.latest_at,'reviewStatus',case when i.pending_count>0 then 'PENDING' else 'REVIEWED' end)
   order by i.latest_at desc,i.id desc),'[]') into items
  from (
   select w.id,w.title,s.version,summary.pending_count,summary.latest_at from (
    select r.work_id,max(r.created_at) latest_at,count(*) filter(where r.decision is null) pending_count
    from authoring.copyright_reports r group by r.work_id
    having p_status='ALL' or count(*) filter(where r.decision is null)>0
    order by latest_at desc,r.work_id desc limit (page_size+1) offset p_offset
   ) summary join public.works w on w.id=summary.work_id join authoring.work_state s on s.work_id=w.id
  ) i;
 else
  select jsonb_build_object('workId',w.id::text,'title',w.title,'workVersion',s.version::text,
   'pendingCount',(select count(*) from authoring.copyright_reports r where r.work_id=w.id and r.decision is null),
   'canRepublish',can_republish and s.trashed_at is null,'canDelete',can_delete,'trashed',s.trashed_at is not null) into work
  from public.works w join authoring.work_state s on s.work_id=w.id where w.id=p_work
   and exists(select 1 from authoring.copyright_reports r where r.work_id=w.id);
  if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
  select coalesce(jsonb_agg(jsonb_build_object('reportId',i.id,'reporterType',i.reporter_type,'contactEmail',i.contact_email,
   'relationship',i.relationship,'source',i.source,'details',i.details,'createdAt',i.created_at,
   'decision',i.decision,'reviewedAt',i.reviewed_at,'reviewReason',i.review_reason)
   order by i.created_at desc,i.id desc),'[]') into items
  from (select * from authoring.copyright_reports r where r.work_id=p_work
   order by r.created_at desc,r.id desc limit (page_size+1) offset p_offset) i;
 end if;
 if jsonb_array_length(items)>page_size then
  items:=items-page_size;
  if p_offset<=100000-page_size then next_offset:=p_offset+page_size; end if;
 end if;
 if p_work is null then return jsonb_build_object('items',items,'nextOffset',next_offset); end if;
 return jsonb_build_object('work',work,'reports',items,'nextOffset',next_offset);
end $$;
revoke all on function public.admin_copyright_report_list(uuid,bigint,integer,text) from public,anon,authenticated;
grant execute on function public.admin_copyright_report_list(uuid,bigint,integer,text) to service_role;

create or replace function public.admin_resolve_copyright_reports(
 p_admin uuid,p_work bigint,p_version bigint,p_request uuid,p_reason text,p_decision text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 a public.admin_users:=authoring.admin_queue_actor(p_admin);
 state authoring.work_state;
 prior authoring.workflow_receipts;
 payload jsonb;
 outcome jsonb;
 deletion jsonb;
 reason text:=btrim(p_reason);
 recorded_at timestamptz;
 report_count integer;
begin
 if p_work is null or p_work<1 or p_version is null or p_version<1 or p_request is null
  or reason is null or length(reason) not between 3 and 500 or p_decision is null or p_decision not in ('REPUBLISH','DELETE') then
  return jsonb_build_object('error','INVALID_COPYRIGHT_REVIEW','status',400);
 end if;
 -- Use the same administrator -> work -> work_state lock order as published-work trash.
 select x.* into a from public.admin_users x where x.id=a.id and x.is_active for update;
 if not found or not (case when p_decision='DELETE' then authoring.admin_can_trash_work(a) else authoring.copyright_can_republish(a) end)
  or exists(select 1 from public.readers where auth_user_id=p_admin and status::text is distinct from 'ACTIVE')
  or exists(select 1 from public.authors where auth_user_id=p_admin and status::text is distinct from 'APPROVED') then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 payload:=jsonb_build_object('workId',p_work::text,'version',p_version::text,'decision',p_decision,'reason',reason);
 select * into prior from authoring.workflow_receipts where user_id=p_admin and request_id=p_request;
 if found then
  if prior.action<>'copyright-review' or prior.payload is distinct from payload then
   return jsonb_build_object('error','IDEMPOTENCY_CONFLICT','status',409);
  end if;
  return prior.result;
 end if;

 perform 1 from public.works where id=p_work for update;
 if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 select * into state from authoring.work_state where work_id=p_work for update;
 if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 if state.version<>p_version then return jsonb_build_object('error','WORK_CONFLICT','status',409); end if;
 if not exists(select 1 from authoring.copyright_reports r where r.work_id=p_work and r.decision is null) then
  return jsonb_build_object('error','COPYRIGHT_REPORTS_ALREADY_REVIEWED','status',409);
 end if;
 if p_decision='REPUBLISH' and state.trashed_at is not null then
  return jsonb_build_object('error','WORK_NOT_PUBLIC','status',409);
 end if;
 if p_decision='DELETE' and state.trashed_at is null then
  deletion:=public.admin_work_trash(p_admin,p_work,p_version,gen_random_uuid(),reason);
  if deletion?'error' then return deletion; end if;
  if deletion->>'trashedAt' is null then raise exception 'COPYRIGHT_TRASH_NOT_CONFIRMED'; end if;
 end if;

 recorded_at:=clock_timestamp();
 update authoring.copyright_reports r set decision=p_decision,reviewed_by=p_admin,reviewed_at=recorded_at,review_reason=reason
  where r.work_id=p_work and r.decision is null;
 get diagnostics report_count=row_count;
 if state.moderation_state='RESTRICTED' and state.moderation_reason='COPYRIGHT_REPORT_PENDING' then
  update authoring.work_state set moderation_state='CLEAR',moderation_reason=null,updated_at=recorded_at,
   version=version+case when deletion is null then 1 else 0 end where work_id=p_work;
 end if;
 outcome:=jsonb_build_object('saved',true,'workId',p_work::text,'decision',p_decision,'visible',authoring.stage8_visible(p_work));
 insert into authoring.workflow_events(actor_user_id,action,target,work_id,reason,detail,created_at)
  values(p_admin,'COPYRIGHT_'||p_decision,'WORK:'||p_work,p_work,reason,
   jsonb_build_object('reportsReviewed',report_count,'visible',outcome->'visible'),recorded_at);
 insert into authoring.workflow_receipts(user_id,request_id,action,payload,result)
  values(p_admin,p_request,'copyright-review',payload,outcome);
 return outcome;
end $$;
revoke all on function public.admin_resolve_copyright_reports(uuid,bigint,bigint,uuid,text,text) from public,anon,authenticated;
grant execute on function public.admin_resolve_copyright_reports(uuid,bigint,bigint,uuid,text,text) to service_role;

insert into authoring.migrations(version) values('launch-059') on conflict do nothing;
notify pgrst,'reload schema';
commit;
