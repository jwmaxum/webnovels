-- Stage 47 (launch-034): Transactional email outbox (SMTP worker), zero-downtime key rotation audit,
-- and withdrawn account legal retention vault + automated de-identification.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regclass('authoring.migrations') is null
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed authoring prerequisites required for launch-034';
 end if;
end $$;

-- ============================================================================
-- Part A: Private outbox, key rotation audit, withdrawal & legal vault tables
-- ============================================================================
create table if not exists authoring.transactional_email_outbox(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid references auth.users(id) on delete set null,
 recipient_email text not null check(char_length(btrim(recipient_email)) between 5 and 254 and position('@' in recipient_email)>1),
 template_key text not null check(template_key in (
  'DEPOSIT_CREDITED','PAYOUT_APPROVED','PAYOUT_PAID',
  'ACCOUNT_WITHDRAWAL_REQUESTED','ACCOUNT_DEIDENTIFIED','POLICY_PUBLISHED','SECURITY_ALERT'
 )),
 subject text not null check(char_length(btrim(subject)) between 2 and 160),
 payload jsonb not null default '{}'::jsonb check(jsonb_typeof(payload)='object'),
 dedupe_key text not null unique check(char_length(btrim(dedupe_key)) between 4 and 120),
 status text not null default 'PENDING' check(status in ('PENDING','PROCESSING','SENT','RETRYING','DEAD_LETTER')),
 attempts integer not null default 0 check(attempts between 0 and 10),
 max_attempts integer not null default 5 check(max_attempts between 1 and 10),
 next_attempt_at timestamptz not null default now(),
 locked_at timestamptz,
 sent_at timestamptz,
 provider_message_id text,
 last_error_code text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists transactional_email_outbox_due_idx
 on authoring.transactional_email_outbox(status,next_attempt_at,created_at);

create table if not exists authoring.key_rotation_runs(
 id uuid primary key default gen_random_uuid(),
 scope text not null check(scope in ('PROVIDER_SETTINGS','AUTHOR_SETTLEMENT')),
 from_version text not null check(from_version ~ '^v[1-9][0-9]{0,2}$'),
 to_version text not null check(to_version ~ '^v[1-9][0-9]{0,2}$'),
 actor_user_id uuid not null references auth.users(id),
 status text not null default 'COMPLETED' check(status in ('STARTED','COMPLETED','PARTIAL_FAILED')),
 scanned_count integer not null default 0 check(scanned_count>=0),
 rotated_count integer not null default 0 check(rotated_count>=0),
 skipped_count integer not null default 0 check(skipped_count>=0),
 failed_count integer not null default 0 check(failed_count>=0),
 note text not null check(char_length(btrim(note)) between 3 and 500),
 started_at timestamptz not null default now(),
 completed_at timestamptz
);
create index if not exists key_rotation_runs_recent_idx
 on authoring.key_rotation_runs(started_at desc);

create table if not exists authoring.account_withdrawal_requests(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null unique references auth.users(id) on delete restrict,
 reason_code text not null default 'USER_REQUEST' check(reason_code in ('USER_REQUEST','PRIVACY','INACTIVE','ADMIN_ORDER')),
 reason_note text not null default '' check(char_length(reason_note)<=300),
 status text not null default 'PENDING_GRACE' check(status in ('PENDING_GRACE','CANCELLED','DEIDENTIFIED')),
 requested_at timestamptz not null default now(),
 grace_until timestamptz not null default (now()+interval '7 days'),
 deidentified_at timestamptz,
 retention_vault_id uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists account_withdrawal_due_idx
 on authoring.account_withdrawal_requests(status,grace_until);

create table if not exists authoring.legal_retention_vault(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null unique,
 pseudonym_hash text not null unique check(pseudonym_hash ~ '^[0-9a-f]{64}$'),
 retention_basis text not null check(retention_basis in ('ECOMMERCE_5Y','TAX_SETTLEMENT_5Y','DISPUTE_3Y')),
 retained_summary jsonb not null default '{}'::jsonb,
 retain_until timestamptz not null default (now()+interval '5 years'),
 archived_at timestamptz not null default now()
);

create table if not exists authoring.account_deidentification_audit(
 id uuid primary key default gen_random_uuid(),
 withdrawal_id uuid not null references authoring.account_withdrawal_requests(id) on delete restrict,
 auth_user_id uuid not null,
 pseudonym_hash text not null check(pseudonym_hash ~ '^[0-9a-f]{64}$'),
 tables_scrubbed jsonb not null default '[]'::jsonb,
 retention_vault_id uuid not null references authoring.legal_retention_vault(id) on delete restrict,
 executed_at timestamptz not null default now()
);

drop trigger if exists legal_retention_vault_immutable on authoring.legal_retention_vault;
create trigger legal_retention_vault_immutable
 before update or delete on authoring.legal_retention_vault
 for each row execute function authoring.workflow_immutable();

drop trigger if exists account_deidentification_audit_immutable on authoring.account_deidentification_audit;
create trigger account_deidentification_audit_immutable
 before update or delete on authoring.account_deidentification_audit
 for each row execute function authoring.workflow_immutable();

alter table authoring.transactional_email_outbox enable row level security;
alter table authoring.key_rotation_runs enable row level security;
alter table authoring.account_withdrawal_requests enable row level security;
alter table authoring.legal_retention_vault enable row level security;
alter table authoring.account_deidentification_audit enable row level security;

revoke all on table authoring.transactional_email_outbox from public,anon,authenticated,service_role;
revoke all on table authoring.key_rotation_runs from public,anon,authenticated,service_role;
revoke all on table authoring.account_withdrawal_requests from public,anon,authenticated,service_role;
revoke all on table authoring.legal_retention_vault from public,anon,authenticated,service_role;
revoke all on table authoring.account_deidentification_audit from public,anon,authenticated,service_role;

-- ============================================================================
-- Part B: Private helpers (authoring schema, zero public grant)
-- ============================================================================
create or replace function authoring.stage47_is_super_admin(p_admin uuid)
returns boolean language sql stable set search_path='' as $$
 select p_admin is not null and exists(
  select 1
  from public.admin_users m
  join auth.users u on u.id=m.auth_user_id
  where m.auth_user_id=p_admin
   and m.is_active is true
   and m.role='SUPER_ADMIN'
   and coalesce(u.is_anonymous,false)=false
   and (u.banned_until is null or u.banned_until<=now())
 );
$$;
revoke all on function authoring.stage47_is_super_admin(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.stage47_clean_text(p_val text, p_min integer, p_max integer)
returns boolean language sql immutable set search_path='' as $$
 select p_val is not null
  and char_length(btrim(p_val)) between p_min and p_max
  and position('<' in p_val)=0
  and position('>' in p_val)=0
  and p_val !~ '[[:cntrl:]]';
$$;
revoke all on function authoring.stage47_clean_text(text,integer,integer) from public,anon,authenticated,service_role;

-- ============================================================================
-- Part C: Public SECURITY DEFINER RPCs (service_role only)
-- ============================================================================
create or replace function public.stage47_enqueue_email(p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_email text;
 v_tpl text;
 v_subj text;
 v_dedupe text;
 v_payload jsonb;
 v_uid uuid:=null;
 v_row authoring.transactional_email_outbox;
begin
 if p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_OUTBOX_ITEM','status',400);
 end if;
 v_email:=lower(btrim(coalesce(p_data->>'recipientEmail','')));
 v_tpl:=coalesce(p_data->>'templateKey','');
 v_subj:=btrim(coalesce(p_data->>'subject',''));
 v_dedupe:=btrim(coalesce(p_data->>'dedupeKey',''));
 v_payload:=coalesce(p_data->'payload','{}'::jsonb);

 if v_email !~ '^[^@\s<>]{1,64}@[^@\s<>]{2,188}$'
  or v_tpl not in ('DEPOSIT_CREDITED','PAYOUT_APPROVED','PAYOUT_PAID','ACCOUNT_WITHDRAWAL_REQUESTED','ACCOUNT_DEIDENTIFIED','POLICY_PUBLISHED','SECURITY_ALERT')
  or not authoring.stage47_clean_text(v_subj,2,160)
  or not authoring.stage47_clean_text(v_dedupe,4,120)
  or jsonb_typeof(v_payload) is distinct from 'object'
  or octet_length(v_payload::text)>4096
  or exists(select 1 from jsonb_object_keys(v_payload) k where k ~* '(password|secret|token|privateKey|masterKey)') then
  return jsonb_build_object('error','INVALID_OUTBOX_ITEM','status',400);
 end if;

 if coalesce(p_data->>'authUserId','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  v_uid:=(p_data->>'authUserId')::uuid;
 end if;

 insert into authoring.transactional_email_outbox(
  auth_user_id,recipient_email,template_key,subject,payload,dedupe_key,status
 ) values(
  v_uid,v_email,v_tpl,v_subj,v_payload,v_dedupe,'PENDING'
 )
 on conflict(dedupe_key) do nothing
 returning * into v_row;

 if v_row.id is null then
  select * into v_row from authoring.transactional_email_outbox where dedupe_key=v_dedupe;
  return jsonb_build_object('enqueued',false,'replayed',true,'id',v_row.id::text,'status',v_row.status);
 end if;

 return jsonb_build_object('enqueued',true,'replayed',false,'id',v_row.id::text,'status',v_row.status);
end $$;
revoke all on function public.stage47_enqueue_email(jsonb) from public,anon,authenticated;
grant execute on function public.stage47_enqueue_email(jsonb) to service_role;

create or replace function public.stage47_claim_outbox_batch(p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_limit integer:=greatest(1,least(coalesce(p_limit,20),50));
 v_items jsonb;
begin
 with due as (
  select id from authoring.transactional_email_outbox
  where (status in ('PENDING','RETRYING') and next_attempt_at<=now())
   or (status='PROCESSING' and locked_at<now()-interval '10 minutes')
  order by next_attempt_at asc,created_at asc
  limit v_limit
  for update skip locked
 ),
 claimed as (
  update authoring.transactional_email_outbox o
  set status='PROCESSING',
   attempts=o.attempts+1,
   locked_at=now(),
   updated_at=now()
  from due
  where o.id=due.id
  returning o.*
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',c.id::text,'recipientEmail',c.recipient_email,'templateKey',c.template_key,
  'subject',c.subject,'payload',c.payload,'dedupeKey',c.dedupe_key,
  'attempts',c.attempts,'maxAttempts',c.max_attempts
 ) order by c.created_at asc),'[]'::jsonb)
 into v_items from claimed c;

 return jsonb_build_object('items',v_items);
end $$;
revoke all on function public.stage47_claim_outbox_batch(integer) from public,anon,authenticated;
grant execute on function public.stage47_claim_outbox_batch(integer) to service_role;

create or replace function public.stage47_complete_outbox_item(
 p_id uuid, p_ok boolean, p_provider_id text default null, p_error_code text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_row authoring.transactional_email_outbox;
 v_next_status text;
begin
 select * into v_row from authoring.transactional_email_outbox where id=p_id for update;
 if v_row.id is null then
  return jsonb_build_object('error','OUTBOX_ITEM_NOT_FOUND','status',404);
 end if;

 if p_ok is true then
  update authoring.transactional_email_outbox
  set status='SENT',
   sent_at=now(),
   locked_at=null,
   provider_message_id=nullif(left(btrim(coalesce(p_provider_id,'')),120),''),
   last_error_code=null,
   updated_at=now()
  where id=p_id returning * into v_row;
 else
  v_next_status:=case when v_row.attempts>=v_row.max_attempts then 'DEAD_LETTER' else 'RETRYING' end;
  update authoring.transactional_email_outbox
  set status=v_next_status,
   locked_at=null,
   next_attempt_at=case when v_next_status='RETRYING'
    then now()+(interval '1 minute'*power(2,least(v_row.attempts,6)))
    else v_row.next_attempt_at end,
   last_error_code=coalesce(nullif(left(btrim(coalesce(p_error_code,'')),80),''),'DELIVERY_FAILED'),
   updated_at=now()
  where id=p_id returning * into v_row;
 end if;

 return jsonb_build_object('id',v_row.id::text,'status',v_row.status,'attempts',v_row.attempts,'nextAttemptAt',v_row.next_attempt_at);
end $$;
revoke all on function public.stage47_complete_outbox_item(uuid,boolean,text,text) from public,anon,authenticated;
grant execute on function public.stage47_complete_outbox_item(uuid,boolean,text,text) to service_role;

create or replace function public.stage47_outbox_summary(p_admin uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_counts jsonb;
 v_recent jsonb;
 v_pending_withdrawals bigint:=0;
 v_deidentified_withdrawals bigint:=0;
 v_vault_count bigint:=0;
begin
 if p_admin is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage47_is_super_admin(p_admin) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;

 select coalesce(jsonb_agg(jsonb_build_object('status',status,'count',cnt)),'[]'::jsonb)
 into v_counts from (select status,count(*)::bigint as cnt from authoring.transactional_email_outbox group by status) s;

 select coalesce(jsonb_agg(jsonb_build_object(
  'id',o.id::text,'templateKey',o.template_key,'status',o.status,'attempts',o.attempts,
  'recipientMasked',left(split_part(o.recipient_email,'@',1),2)||'***@'||split_part(o.recipient_email,'@',2),
  'lastErrorCode',o.last_error_code,'sentAt',o.sent_at,'createdAt',o.created_at
 ) order by o.created_at desc),'[]'::jsonb)
 into v_recent from (select * from authoring.transactional_email_outbox order by created_at desc limit 20) o;

 select count(*)::bigint into v_pending_withdrawals from authoring.account_withdrawal_requests where status='PENDING_GRACE';
 select count(*)::bigint into v_deidentified_withdrawals from authoring.account_withdrawal_requests where status='DEIDENTIFIED';
 select count(*)::bigint into v_vault_count from authoring.legal_retention_vault;

 return jsonb_build_object(
  'ready',true,
  'counts',v_counts,
  'recent',v_recent,
  'retention',jsonb_build_object(
   'pendingWithdrawals',v_pending_withdrawals,
   'deidentifiedWithdrawals',v_deidentified_withdrawals,
   'legalVaultCount',v_vault_count
  )
 );
end $$;
revoke all on function public.stage47_outbox_summary(uuid) from public,anon,authenticated;
grant execute on function public.stage47_outbox_summary(uuid) to service_role;

create or replace function public.stage47_key_rotation_batch(
 p_admin uuid, p_action text, p_data jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_action text:=lower(coalesce(p_action,''));
 v_items jsonb:='[]'::jsonb;
 v_runs jsonb:='[]'::jsonb;
 v_run authoring.key_rotation_runs;
 v_provider text;
 v_mode text;
 v_rev bigint;
 v_env jsonb;
 v_updated integer:=0;
begin
 if p_admin is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage47_is_super_admin(p_admin) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if v_action not in ('list-provider','commit-provider','record-run','list-runs') then
  return jsonb_build_object('error','INVALID_REQUEST','status',400);
 end if;

 if v_action='list-runs' then
  select coalesce(jsonb_agg(jsonb_build_object(
   'id',r.id::text,'scope',r.scope,'fromVersion',r.from_version,'toVersion',r.to_version,
   'status',r.status,'scannedCount',r.scanned_count,'rotatedCount',r.rotated_count,
   'skippedCount',r.skipped_count,'failedCount',r.failed_count,'note',r.note,
   'startedAt',r.started_at,'completedAt',r.completed_at
  ) order by r.started_at desc),'[]'::jsonb)
  into v_runs from (select * from authoring.key_rotation_runs order by started_at desc limit 20) r;
  return jsonb_build_object('ready',true,'runs',v_runs);
 end if;

 if v_action='list-provider' then
  if to_regclass('authoring.provider_settings') is not null then
   execute $sql$
    select coalesce(jsonb_agg(jsonb_build_object(
     'provider',provider,'mode',mode,'revision',revision::text,'envelope',envelope
    ) order by provider,mode),'[]'::jsonb)
    from authoring.provider_settings
    where envelope is not null
     and ($1 is null or coalesce(envelope->>'keyVersion','')<>$1)
   $sql$ into v_items using nullif(btrim(coalesce(p_data->>'targetVersion','')),'');
  end if;
  return jsonb_build_object('ready',true,'items',coalesce(v_items,'[]'::jsonb));
 end if;

 if v_action='commit-provider' then
  if to_regclass('authoring.provider_settings') is null then
   return jsonb_build_object('error','PROVIDER_TABLE_MISSING','status',503);
  end if;
  v_provider:=coalesce(p_data->>'provider','');
  v_mode:=coalesce(p_data->>'mode','');
  v_env:=p_data->'envelope';
  if v_provider not in ('TOSS','PASS') or v_mode not in ('TEST','LIVE')
   or coalesce(p_data->>'revision','') !~ '^[0-9]{1,18}$'
   or jsonb_typeof(v_env) is distinct from 'object'
   or (v_env->>'version') is distinct from '1'
   or coalesce(v_env->>'keyVersion','') !~ '^v[1-9][0-9]{0,2}$'
   or coalesce(v_env->>'iv','') !~ '^[A-Za-z0-9+/]{16}$'
   or length(coalesce(v_env->>'ciphertext',''))<16 then
   return jsonb_build_object('error','INVALID_ROTATION_COMMIT','status',400);
  end if;
  v_rev:=(p_data->>'revision')::bigint;
  execute $sql$
   update authoring.provider_settings
   set envelope=$1,updated_by=$2,updated_at=now()
   where provider=$3 and mode=$4 and revision=$5
  $sql$ using v_env,p_admin,v_provider,v_mode,v_rev;
  get diagnostics v_updated=row_count;
  if v_updated=0 then
   return jsonb_build_object('error','CONFLICT','status',409);
  end if;
  return jsonb_build_object('committed',true,'provider',v_provider,'mode',v_mode,'keyVersion',v_env->>'keyVersion');
 end if;

 -- record-run
 if coalesce(p_data->>'scope','') not in ('PROVIDER_SETTINGS','AUTHOR_SETTLEMENT')
  or coalesce(p_data->>'fromVersion','') !~ '^v[1-9][0-9]{0,2}$'
  or coalesce(p_data->>'toVersion','') !~ '^v[1-9][0-9]{0,2}$'
  or coalesce(p_data->>'status','COMPLETED') not in ('STARTED','COMPLETED','PARTIAL_FAILED')
  or not authoring.stage47_clean_text(p_data->>'note',3,500) then
  return jsonb_build_object('error','INVALID_ROTATION_RUN','status',400);
 end if;

 insert into authoring.key_rotation_runs(
  scope,from_version,to_version,actor_user_id,status,
  scanned_count,rotated_count,skipped_count,failed_count,note,completed_at
 ) values(
  p_data->>'scope',
  p_data->>'fromVersion',
  p_data->>'toVersion',
  p_admin,
  coalesce(p_data->>'status','COMPLETED'),
  greatest(0,coalesce((p_data->>'scannedCount')::integer,0)),
  greatest(0,coalesce((p_data->>'rotatedCount')::integer,0)),
  greatest(0,coalesce((p_data->>'skippedCount')::integer,0)),
  greatest(0,coalesce((p_data->>'failedCount')::integer,0)),
  btrim(p_data->>'note'),
  now()
 ) returning * into v_run;

 return jsonb_build_object(
  'recorded',true,
  'run',jsonb_build_object(
   'id',v_run.id::text,'scope',v_run.scope,'fromVersion',v_run.from_version,
   'toVersion',v_run.to_version,'status',v_run.status,'scannedCount',v_run.scanned_count,
   'rotatedCount',v_run.rotated_count,'skippedCount',v_run.skipped_count,'failedCount',v_run.failed_count
  )
 );
end $$;
revoke all on function public.stage47_key_rotation_batch(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage47_key_rotation_batch(uuid,text,jsonb) to service_role;

create or replace function public.stage47_account_withdrawal(
 p_user uuid, p_action text, p_data jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_action text:=lower(coalesce(p_action,''));
 v_row authoring.account_withdrawal_requests;
 v_reason_code text:=coalesce(p_data->>'reasonCode','USER_REQUEST');
 v_reason_note text:=btrim(coalesce(p_data->>'reasonNote',''));
 v_has_pending boolean:=false;
 v_email text;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if v_action not in ('status','request','cancel') then
  return jsonb_build_object('error','INVALID_WITHDRAWAL_REQUEST','status',400);
 end if;

 select * into v_row from authoring.account_withdrawal_requests where auth_user_id=p_user;

 if v_action='status' then
  if v_row.id is null then
   return jsonb_build_object('status','NONE');
  end if;
  return jsonb_build_object(
   'id',v_row.id::text,'status',v_row.status,'reasonCode',v_row.reason_code,
   'requestedAt',v_row.requested_at,'graceUntil',v_row.grace_until,'deidentifiedAt',v_row.deidentified_at
  );
 end if;

 if v_action='cancel' then
  if v_row.id is null or v_row.status<>'PENDING_GRACE' then
   return jsonb_build_object('error','WITHDRAWAL_NOT_PENDING','status',409);
  end if;
  update authoring.account_withdrawal_requests
  set status='CANCELLED',updated_at=now()
  where id=v_row.id returning * into v_row;
  return jsonb_build_object('id',v_row.id::text,'status',v_row.status);
 end if;

 -- request
 if exists(select 1 from public.admin_users m where m.auth_user_id=p_user and m.is_active is true) then
  return jsonb_build_object('error','ADMIN_WITHDRAWAL_BLOCKED','status',409);
 end if;
 if v_row.id is not null and v_row.status='DEIDENTIFIED' then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if v_reason_code not in ('USER_REQUEST','PRIVACY','INACTIVE','ADMIN_ORDER')
  or (v_reason_note<>'' and not authoring.stage47_clean_text(v_reason_note,1,300)) then
  return jsonb_build_object('error','INVALID_WITHDRAWAL_REQUEST','status',400);
 end if;

 if to_regclass('authoring.settlement_statements') is not null then
  execute $sql$
   select exists(
    select 1 from authoring.settlement_statements s
    join public.authors a on a.id=s.author_id
    where a.auth_user_id=$1 and s.status in ('PAYOUT_REQUESTED','APPROVED')
   )
  $sql$ into v_has_pending using p_user;
  if v_has_pending then
   return jsonb_build_object('error','PENDING_SETTLEMENT_EXISTS','status',409);
  end if;
 end if;

 insert into authoring.account_withdrawal_requests(
  auth_user_id,reason_code,reason_note,status,requested_at,grace_until,updated_at
 ) values(
  p_user,v_reason_code,v_reason_note,'PENDING_GRACE',now(),now()+interval '7 days',now()
 )
 on conflict(auth_user_id) do update
  set reason_code=excluded.reason_code,
   reason_note=excluded.reason_note,
   status='PENDING_GRACE',
   requested_at=now(),
   grace_until=now()+interval '7 days',
   updated_at=now()
 where authoring.account_withdrawal_requests.status<>'DEIDENTIFIED'
 returning * into v_row;

 select u.email into v_email from auth.users u where u.id=p_user;
 if v_email is not null and position('@' in v_email)>1 then
  perform public.stage47_enqueue_email(jsonb_build_object(
   'authUserId',p_user::text,
   'recipientEmail',v_email,
   'templateKey','ACCOUNT_WITHDRAWAL_REQUESTED',
   'subject','[WebNovels] 회원 탈퇴 및 7일 유예 기간 안내',
   'dedupeKey','withdrawal-req-'||v_row.id::text||'-'||to_char(v_row.requested_at,'YYYYMMDDHH24MISS'),
   'payload',jsonb_build_object('graceUntil',v_row.grace_until)
  ));
 end if;

 return jsonb_build_object(
  'id',v_row.id::text,'status',v_row.status,'reasonCode',v_row.reason_code,
  'requestedAt',v_row.requested_at,'graceUntil',v_row.grace_until
 );
end $$;
revoke all on function public.stage47_account_withdrawal(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage47_account_withdrawal(uuid,text,jsonb) to service_role;

create or replace function public.stage47_process_due_withdrawals(p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_limit integer:=greatest(1,least(coalesce(p_limit,20),50));
 v_req authoring.account_withdrawal_requests;
 v_hash text;
 v_basis text;
 v_orders bigint:=0;
 v_stmts bigint:=0;
 v_vault authoring.legal_retention_vault;
 v_scrubbed jsonb;
 v_email text;
 v_count integer:=0;
 v_out jsonb:='[]'::jsonb;
begin
 for v_req in
  select * from authoring.account_withdrawal_requests
  where status='PENDING_GRACE' and grace_until<=now()
  order by grace_until asc
  limit v_limit
  for update skip locked
 loop
  v_hash:=encode(sha256(('webnovels-deid-v1:'||v_req.auth_user_id::text||':'||v_req.id::text)::bytea),'hex');
  v_orders:=0;
  v_stmts:=0;
  v_scrubbed:='[]'::jsonb;

  if to_regclass('authoring.crypto_deposit_orders') is not null then
   execute 'select count(*)::bigint from authoring.crypto_deposit_orders where auth_user_id=$1'
    into v_orders using v_req.auth_user_id;
  end if;
  if to_regclass('authoring.settlement_statements') is not null then
   execute $sql$
    select count(*)::bigint from authoring.settlement_statements s
    join public.authors a on a.id=s.author_id where a.auth_user_id=$1
   $sql$ into v_stmts using v_req.auth_user_id;
  end if;

  v_basis:=case when v_stmts>0 or exists(select 1 from public.authors where auth_user_id=v_req.auth_user_id)
   then 'TAX_SETTLEMENT_5Y' else 'ECOMMERCE_5Y' end;

  insert into authoring.legal_retention_vault(
   auth_user_id,pseudonym_hash,retention_basis,retained_summary,retain_until
  ) values(
   v_req.auth_user_id,
   v_hash,
   v_basis,
   jsonb_build_object('cryptoOrdersCount',v_orders,'settlementStatementsCount',v_stmts,'reasonCode',v_req.reason_code),
   now()+interval '5 years'
  ) returning * into v_vault;

  update public.readers
  set nickname='탈퇴회원_'||left(v_hash,8),
   username='withdrawn_'||left(v_hash,12),
   status='WITHDRAWN'
  where auth_user_id=v_req.auth_user_id;
  if found then v_scrubbed:=v_scrubbed || '["public.readers"]'::jsonb; end if;

  update public.authors
  set pen_name='탈퇴작가_'||left(v_hash,8),
   status='WITHDRAWN'
  where auth_user_id=v_req.auth_user_id;
  if found then v_scrubbed:=v_scrubbed || '["public.authors"]'::jsonb; end if;

  if to_regclass('authoring.member_wallets') is not null then
   execute $sql$
    update authoring.member_wallets
    set revoked_at=coalesce(revoked_at,now()),wallet_label=''
    where auth_user_id=$1 and revoked_at is null
   $sql$ using v_req.auth_user_id;
   v_scrubbed:=v_scrubbed || '["authoring.member_wallets"]'::jsonb;
  end if;

  if to_regclass('authoring.reader_notifications') is not null then
   execute 'delete from authoring.reader_notifications where auth_user_id=$1' using v_req.auth_user_id;
   v_scrubbed:=v_scrubbed || '["authoring.reader_notifications"]'::jsonb;
  end if;

  update authoring.account_withdrawal_requests
  set status='DEIDENTIFIED',
   deidentified_at=now(),
   retention_vault_id=v_vault.id,
   updated_at=now()
  where id=v_req.id;

  insert into authoring.account_deidentification_audit(
   withdrawal_id,auth_user_id,pseudonym_hash,tables_scrubbed,retention_vault_id
  ) values(
   v_req.id,v_req.auth_user_id,v_hash,v_scrubbed,v_vault.id
  );

  select u.email into v_email from auth.users u where u.id=v_req.auth_user_id;
  if v_email is not null and position('@' in v_email)>1 then
   perform public.stage47_enqueue_email(jsonb_build_object(
    'authUserId',null,
    'recipientEmail',v_email,
    'templateKey','ACCOUNT_DEIDENTIFIED',
    'subject','[WebNovels] 탈퇴 처리 및 법정 보존 분리 완료 안내',
    'dedupeKey','withdrawal-deid-'||v_req.id::text,
    'payload',jsonb_build_object('pseudonymPrefix',left(v_hash,8),'retainUntil',v_vault.retain_until)
   ));
  end if;

  v_count:=v_count+1;
  v_out:=v_out || jsonb_build_array(jsonb_build_object(
   'withdrawalId',v_req.id::text,'vaultId',v_vault.id::text,'pseudonymPrefix',left(v_hash,8),'retentionBasis',v_basis
  ));
 end loop;

 return jsonb_build_object('processed',v_count,'items',v_out);
end $$;
revoke all on function public.stage47_process_due_withdrawals(integer) from public,anon,authenticated;
grant execute on function public.stage47_process_due_withdrawals(integer) to service_role;

insert into authoring.migrations(version) values('launch-034') on conflict(version) do nothing;
notify pgrst,'reload schema';
commit;
