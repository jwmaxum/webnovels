-- Stage 45 (launch-032): Crypto/KRW settlement ledger completion (OP-16 entity lock & reconciliation),
-- automated tax calculation (3.3% / VAT 10% / Foreign 22%), and author bank/wallet payout statements.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regclass('authoring.member_wallets') is null
  or to_regclass('authoring.crypto_point_ledger') is null
  or to_regclass('authoring.episode_entitlements') is null
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed launch-029/030/031 prerequisites required for launch-032';
 end if;
end $$;

-- ============================================================================
-- Part A: Private settlement, tax, reconciliation, and immutable audit tables
-- ============================================================================
create table if not exists authoring.settlement_tax_profiles(
 author_id bigint primary key references public.authors(id) on delete restrict,
 tax_entity_type text not null default 'INDIVIDUAL'
  check(tax_entity_type in ('INDIVIDUAL','SOLE_PROPRIETOR','CORPORATION','FOREIGN')),
 payout_method text not null default 'BANK'
  check(payout_method in ('BANK','CRYPTO_WALLET')),
 payout_wallet_id uuid references authoring.member_wallets(id) on delete set null,
 payout_currency text not null default 'KRW'
  check(payout_currency in ('KRW','USDT','USDC','TRX','SOL','AVAX','BNB')),
 author_share_bps integer not null default 6250 check(author_share_bps between 1000 and 9500),
 updated_by uuid not null references auth.users(id),
 updated_at timestamptz not null default now(),
 check((payout_method='BANK' and payout_currency='KRW' and payout_wallet_id is null)
  or (payout_method='CRYPTO_WALLET' and payout_currency<>'KRW' and payout_wallet_id is not null))
);

create table if not exists authoring.settlement_statements(
 id uuid primary key default gen_random_uuid(),
 author_id bigint not null references public.authors(id) on delete restrict,
 period_ym text not null check(period_ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 tax_entity_type text not null check(tax_entity_type in ('INDIVIDUAL','SOLE_PROPRIETOR','CORPORATION','FOREIGN')),
 payout_method text not null check(payout_method in ('BANK','CRYPTO_WALLET')),
 payout_currency text not null check(payout_currency in ('KRW','USDT','USDC','TRX','SOL','AVAX','BNB')),
 payout_wallet_address text,
 gross_points bigint not null check(gross_points >= 0),
 author_share_bps integer not null check(author_share_bps between 1000 and 9500),
 gross_krw bigint not null check(gross_krw >= 0),
 reconciliation_adj_krw bigint not null default 0,
 income_tax_krw bigint not null default 0 check(income_tax_krw >= 0),
 local_tax_krw bigint not null default 0 check(local_tax_krw >= 0),
 vat_krw bigint not null default 0 check(vat_krw >= 0),
 net_payable_krw bigint not null check(net_payable_krw >= 0),
 breakdown jsonb not null default '{}',
 status text not null default 'ISSUED' check(status in ('ISSUED','PAYOUT_REQUESTED','APPROVED','PAID','CANCELLED')),
 idempotency_key uuid not null,
 requested_at timestamptz,
 approved_by uuid references auth.users(id),
 approved_at timestamptz,
 paid_by uuid references auth.users(id),
 paid_at timestamptz,
 payout_ref text,
 created_at timestamptz not null default now(),
 unique(author_id,period_ym),
 unique(author_id,idempotency_key)
);
create unique index if not exists settlement_statements_payout_ref_uidx
 on authoring.settlement_statements(payout_ref) where payout_ref is not null;

create table if not exists authoring.settlement_reconciliations(
 id uuid primary key default gen_random_uuid(),
 author_id bigint not null references public.authors(id) on delete restrict,
 period_ym text not null check(period_ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 source_ledger text not null check(source_ledger in ('CRYPTO_ENTITLEMENTS','LIVE_COMMERCE_LEGACY','MANUAL_ADJUSTMENT')),
 expected_points bigint not null,
 recorded_points bigint not null,
 delta_krw bigint not null,
 reason_ref text not null check(char_length(btrim(reason_ref)) between 3 and 120),
 reconciled_by uuid not null references auth.users(id),
 idempotency_key uuid not null unique,
 created_at timestamptz not null default now()
);
create index if not exists settlement_reconciliations_author_period_idx
 on authoring.settlement_reconciliations(author_id,period_ym,created_at desc);

create table if not exists authoring.settlement_audit_events(
 id uuid primary key default gen_random_uuid(),
 statement_id uuid not null references authoring.settlement_statements(id) on delete restrict,
 actor_user_id uuid not null references auth.users(id),
 action text not null check(action in ('ISSUED','PAYOUT_REQUESTED','APPROVED','PAID','CANCELLED')),
 detail jsonb not null default '{}',
 created_at timestamptz not null default now()
);
create index if not exists settlement_audit_events_stmt_idx
 on authoring.settlement_audit_events(statement_id,created_at desc);

do $$ declare t text; begin
 foreach t in array array['settlement_tax_profiles','settlement_statements','settlement_reconciliations','settlement_audit_events'] loop
  execute format('alter table authoring.%I enable row level security',t);
  execute format('revoke all on authoring.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

drop trigger if exists settlement_reconciliations_immutable on authoring.settlement_reconciliations;
create trigger settlement_reconciliations_immutable
 before update or delete on authoring.settlement_reconciliations
 for each row execute function authoring.workflow_immutable();

drop trigger if exists settlement_audit_events_immutable on authoring.settlement_audit_events;
create trigger settlement_audit_events_immutable
 before update or delete on authoring.settlement_audit_events
 for each row execute function authoring.workflow_immutable();

-- ============================================================================
-- Part B: Internal OP-16 lock, tax engine, and JSON helpers
-- ============================================================================
create or replace function authoring.stage45_lock_author(p_author_id bigint)
returns void language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('stage45:author:' || coalesce(p_author_id,0)::text,0));
end $$;
revoke all on function authoring.stage45_lock_author(bigint) from public,anon,authenticated,service_role;

create or replace function authoring.stage45_active_user(p_user uuid)
returns boolean language sql stable set search_path='' as $$
 select p_user is not null
  and exists(select 1 from auth.users u where u.id=p_user and u.email_confirmed_at is not null
   and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now()))
  and not exists(select 1 from public.readers r where r.auth_user_id=p_user and r.status::text is distinct from 'ACTIVE')
  and not exists(select 1 from public.authors a where a.auth_user_id=p_user and a.status::text is distinct from 'APPROVED')
  and not exists(select 1 from public.admin_users m where m.auth_user_id=p_user and m.is_active is distinct from true)
$$;
revoke all on function authoring.stage45_active_user(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.stage45_is_super_admin(p_user uuid)
returns boolean language sql stable set search_path='' as $$
 select authoring.stage45_active_user(p_user)
  and exists(select 1 from public.admin_users m
   where m.auth_user_id=p_user and m.role::text='SUPER_ADMIN' and m.is_active=true)
$$;
revoke all on function authoring.stage45_is_super_admin(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.stage45_compute_tax(p_gross_krw bigint,p_entity text)
returns table(income_tax_krw bigint,local_tax_krw bigint,vat_krw bigint,net_payable_krw bigint)
language plpgsql immutable set search_path='' as $$
declare
 v_gross bigint := greatest(0,coalesce(p_gross_krw,0));
 v_inc bigint := 0;
 v_loc bigint := 0;
 v_vat bigint := 0;
 v_net bigint := 0;
begin
 if p_entity='INDIVIDUAL' then
  v_inc:=(v_gross * 300) / 10000;
  v_loc:=v_inc / 10;
  v_net:=greatest(0,v_gross - v_inc - v_loc);
 elsif p_entity in ('SOLE_PROPRIETOR','CORPORATION') then
  v_vat:=(v_gross * 1000) / 10000;
  v_net:=v_gross + v_vat;
 elsif p_entity='FOREIGN' then
  v_inc:=(v_gross * 2000) / 10000;
  v_loc:=v_inc / 10;
  v_net:=greatest(0,v_gross - v_inc - v_loc);
 else
  raise exception 'INVALID_TAX_ENTITY';
 end if;
 income_tax_krw:=v_inc;
 local_tax_krw:=v_loc;
 vat_krw:=v_vat;
 net_payable_krw:=v_net;
 return next;
end $$;
revoke all on function authoring.stage45_compute_tax(bigint,text) from public,anon,authenticated,service_role;

create or replace function authoring.stage45_wallet_currency_ok(p_chain text,p_currency text)
returns boolean language sql immutable set search_path='' as $$
 select (p_chain='TRON' and p_currency in ('TRX','USDT'))
  or (p_chain='SOLANA' and p_currency in ('SOL','USDT','USDC'))
  or (p_chain='EVM' and p_currency in ('AVAX','BNB','USDT','USDC'))
$$;
revoke all on function authoring.stage45_wallet_currency_ok(text,text) from public,anon,authenticated,service_role;

create or replace function authoring.stage45_statement_json(s authoring.settlement_statements)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object(
  'id',s.id::text,
  'authorId',s.author_id::text,
  'periodYm',s.period_ym,
  'taxEntityType',s.tax_entity_type,
  'payoutMethod',s.payout_method,
  'payoutCurrency',s.payout_currency,
  'payoutWalletAddress',s.payout_wallet_address,
  'grossPoints',s.gross_points,
  'authorShareBps',s.author_share_bps,
  'grossKrw',s.gross_krw,
  'reconciliationAdjKrw',s.reconciliation_adj_krw,
  'incomeTaxKrw',s.income_tax_krw,
  'localTaxKrw',s.local_tax_krw,
  'vatKrw',s.vat_krw,
  'netPayableKrw',s.net_payable_krw,
  'breakdown',s.breakdown,
  'status',s.status,
  'requestedAt',s.requested_at,
  'approvedAt',s.approved_at,
  'paidAt',s.paid_at,
  'payoutRef',s.payout_ref,
  'createdAt',s.created_at
 )
$$;
revoke all on function authoring.stage45_statement_json(authoring.settlement_statements) from public,anon,authenticated,service_role;

-- ============================================================================
-- Part C: Public RPC 1 - stage45_tax_profile
-- ============================================================================
create or replace function public.stage45_tax_profile(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_author public.authors;
 v_profile authoring.settlement_tax_profiles;
 v_entity text;
 v_method text;
 v_currency text;
 v_wallet_id uuid;
 v_wallet authoring.member_wallets;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage45_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 select * into v_author from public.authors where auth_user_id=p_user;
 if not found or v_author.status::text is distinct from 'APPROVED' then
  return jsonb_build_object('error','AUTHOR_REQUIRED','status',403);
 end if;
 if coalesce(p_action,'') not in ('get','set') or p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_TAX_PROFILE','status',400);
 end if;

 if p_action='get' then
  if p_data<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_TAX_PROFILE','status',400);
  end if;
  select * into v_profile from authoring.settlement_tax_profiles where author_id=v_author.id;
  if found and v_profile.payout_wallet_id is not null then
   select * into v_wallet from authoring.member_wallets
   where id=v_profile.payout_wallet_id and auth_user_id=p_user and revoked_at is null;
  end if;
  return jsonb_build_object(
   'profile',jsonb_build_object(
    'authorId',v_author.id::text,
    'taxEntityType',coalesce(v_profile.tax_entity_type,'INDIVIDUAL'),
    'payoutMethod',coalesce(v_profile.payout_method,'BANK'),
    'payoutCurrency',coalesce(v_profile.payout_currency,'KRW'),
    'payoutWalletId',case when v_profile.payout_wallet_id is not null then v_profile.payout_wallet_id::text else null end,
    'payoutWalletAddress',v_wallet.address_display,
    'authorShareBps',coalesce(v_profile.author_share_bps,6250)
   )
  );
 end if;

 -- p_action = 'set'
 if (p_data-array['taxEntityType','payoutMethod','payoutCurrency','payoutWalletId'])<>'{}'::jsonb then
  return jsonb_build_object('error','INVALID_TAX_PROFILE','status',400);
 end if;
 v_entity:=p_data->>'taxEntityType';
 v_method:=p_data->>'payoutMethod';
 v_currency:=coalesce(nullif(p_data->>'payoutCurrency',''),case when v_method='BANK' then 'KRW' else '' end);
 if coalesce(v_entity,'') not in ('INDIVIDUAL','SOLE_PROPRIETOR','CORPORATION','FOREIGN')
  or coalesce(v_method,'') not in ('BANK','CRYPTO_WALLET') then
  return jsonb_build_object('error','INVALID_TAX_PROFILE','status',400);
 end if;

 perform authoring.stage45_lock_author(v_author.id);

 if v_method='BANK' then
  if v_currency<>'KRW' then
   return jsonb_build_object('error','INVALID_TAX_PROFILE','status',400);
  end if;
  v_wallet_id:=null;
 else
  if v_currency not in ('USDT','USDC','TRX','SOL','AVAX','BNB')
   or coalesce(p_data->>'payoutWalletId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','PAYOUT_WALLET_REQUIRED','status',400);
  end if;
  v_wallet_id:=(p_data->>'payoutWalletId')::uuid;
  select * into v_wallet from authoring.member_wallets
  where id=v_wallet_id and auth_user_id=p_user and revoked_at is null;
  if not found or not authoring.stage45_wallet_currency_ok(v_wallet.chain,v_currency) then
   return jsonb_build_object('error','PAYOUT_WALLET_REQUIRED','status',400);
  end if;
 end if;

 insert into authoring.settlement_tax_profiles(author_id,tax_entity_type,payout_method,payout_wallet_id,payout_currency,updated_by,updated_at)
 values(v_author.id,v_entity,v_method,v_wallet_id,v_currency,p_user,now())
 on conflict(author_id) do update set
  tax_entity_type=excluded.tax_entity_type,
  payout_method=excluded.payout_method,
  payout_wallet_id=excluded.payout_wallet_id,
  payout_currency=excluded.payout_currency,
  updated_by=p_user,
  updated_at=now()
 returning * into v_profile;

 return jsonb_build_object(
  'profile',jsonb_build_object(
   'authorId',v_author.id::text,
   'taxEntityType',v_profile.tax_entity_type,
   'payoutMethod',v_profile.payout_method,
   'payoutCurrency',v_profile.payout_currency,
   'payoutWalletId',case when v_profile.payout_wallet_id is not null then v_profile.payout_wallet_id::text else null end,
   'payoutWalletAddress',v_wallet.address_display,
   'authorShareBps',v_profile.author_share_bps
  )
 );
end $$;
revoke all on function public.stage45_tax_profile(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage45_tax_profile(uuid,text,jsonb) to service_role;

-- ============================================================================
-- Part D: Public RPC 2 - stage45_generate_statement
-- ============================================================================
create or replace function public.stage45_generate_statement(
 p_user uuid,p_period_ym text,p_key uuid,p_author_id bigint default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_is_admin boolean := authoring.stage45_is_super_admin(p_user);
 v_author public.authors;
 v_target_author_id bigint;
 v_profile authoring.settlement_tax_profiles;
 v_entity text;
 v_method text;
 v_currency text;
 v_share_bps integer;
 v_wallet_addr text;
 v_start timestamptz;
 v_end timestamptz;
 v_single_pts bigint := 0;
 v_bundle_pts bigint := 0;
 v_gross_pts bigint := 0;
 v_recon_krw bigint := 0;
 v_gross_krw bigint := 0;
 v_tax record;
 v_existing authoring.settlement_statements;
 v_stmt authoring.settlement_statements;
 v_breakdown jsonb;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage45_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if p_key is null then
  return jsonb_build_object('error','INVALID_IDEMPOTENCY_KEY','status',400);
 end if;
 if coalesce(p_period_ym,'') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
  return jsonb_build_object('error','INVALID_STATEMENT_PERIOD','status',400);
 end if;

 if p_author_id is not null then
  if not v_is_admin then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
  select * into v_author from public.authors where id=p_author_id;
  if not found then
   return jsonb_build_object('error','AUTHOR_REQUIRED','status',404);
  end if;
  v_target_author_id:=v_author.id;
 else
  select * into v_author from public.authors where auth_user_id=p_user;
  if not found or v_author.status::text is distinct from 'APPROVED' then
   return jsonb_build_object('error','AUTHOR_REQUIRED','status',403);
  end if;
  v_target_author_id:=v_author.id;
 end if;

 perform authoring.stage45_lock_author(v_target_author_id);

 select * into v_existing from authoring.settlement_statements
 where author_id=v_target_author_id and period_ym=p_period_ym for update;
 if found and v_existing.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then
  return jsonb_build_object('statement',authoring.stage45_statement_json(v_existing),'frozen',true);
 end if;

 select * into v_profile from authoring.settlement_tax_profiles where author_id=v_target_author_id;
 v_entity:=coalesce(v_profile.tax_entity_type,'INDIVIDUAL');
 v_method:=coalesce(v_profile.payout_method,'BANK');
 v_currency:=coalesce(v_profile.payout_currency,'KRW');
 v_share_bps:=coalesce(v_profile.author_share_bps,6250);
 if v_method='CRYPTO_WALLET' and v_profile.payout_wallet_id is not null then
  select address_display into v_wallet_addr
  from authoring.member_wallets
  where id=v_profile.payout_wallet_id and auth_user_id=v_author.auth_user_id and revoked_at is null;
  if not found then
   return jsonb_build_object('error','PAYOUT_WALLET_REQUIRED','status',400);
  end if;
 end if;

 v_start:=(p_period_ym || '-01 00:00:00+09')::timestamptz;
 v_end:=v_start + interval '1 month';

 select coalesce(sum(ee.points_paid),0) into v_single_pts
 from authoring.episode_entitlements ee
 join public.works w on w.id=ee.work_id
 where w.author_id=v_target_author_id
  and ee.revoked_at is null
  and ee.source_type in ('SINGLE','UPGRADE_OWN')
  and ee.granted_at >= v_start and ee.granted_at < v_end;

 select coalesce(sum(bo.paid_points),0) into v_bundle_pts
 from authoring.bundle_orders bo
 join public.works w on w.id=bo.work_id
 where w.author_id=v_target_author_id
  and bo.created_at >= v_start and bo.created_at < v_end;

 select coalesce(sum(sr.delta_krw),0) into v_recon_krw
 from authoring.settlement_reconciliations sr
 where sr.author_id=v_target_author_id and sr.period_ym=p_period_ym;

 v_gross_pts:=v_single_pts + v_bundle_pts;
 v_gross_krw:=greatest(0,((v_gross_pts * v_share_bps) / 10000) + v_recon_krw);
 select * into v_tax from authoring.stage45_compute_tax(v_gross_krw,v_entity);

 v_breakdown:=jsonb_build_object(
  'singleAndUpgradePoints',v_single_pts,
  'bundlePoints',v_bundle_pts,
  'reconciliationDeltaKrw',v_recon_krw
 );

 if v_existing.id is not null then
  update authoring.settlement_statements set
   tax_entity_type=v_entity,
   payout_method=v_method,
   payout_currency=v_currency,
   payout_wallet_address=v_wallet_addr,
   gross_points=v_gross_pts,
   author_share_bps=v_share_bps,
   gross_krw=v_gross_krw,
   reconciliation_adj_krw=v_recon_krw,
   income_tax_krw=v_tax.income_tax_krw,
   local_tax_krw=v_tax.local_tax_krw,
   vat_krw=v_tax.vat_krw,
   net_payable_krw=v_tax.net_payable_krw,
   breakdown=v_breakdown,
   status='ISSUED',
   requested_at=null,
   approved_by=null,
   approved_at=null
  where id=v_existing.id
  returning * into v_stmt;
 else
  insert into authoring.settlement_statements(
   author_id,period_ym,tax_entity_type,payout_method,payout_currency,payout_wallet_address,
   gross_points,author_share_bps,gross_krw,reconciliation_adj_krw,
   income_tax_krw,local_tax_krw,vat_krw,net_payable_krw,breakdown,status,idempotency_key
  ) values(
   v_target_author_id,p_period_ym,v_entity,v_method,v_currency,v_wallet_addr,
   v_gross_pts,v_share_bps,v_gross_krw,v_recon_krw,
   v_tax.income_tax_krw,v_tax.local_tax_krw,v_tax.vat_krw,v_tax.net_payable_krw,v_breakdown,'ISSUED',p_key
  )
  returning * into v_stmt;
 end if;

 insert into authoring.settlement_audit_events(statement_id,actor_user_id,action,detail)
 values(v_stmt.id,p_user,'ISSUED',jsonb_build_object('periodYm',p_period_ym,'netPayableKrw',v_stmt.net_payable_krw));

 return jsonb_build_object('statement',authoring.stage45_statement_json(v_stmt),'frozen',false);
end $$;
revoke all on function public.stage45_generate_statement(uuid,text,uuid,bigint) from public,anon,authenticated;
grant execute on function public.stage45_generate_statement(uuid,text,uuid,bigint) to service_role;

-- ============================================================================
-- Part E: Public RPC 3 - stage45_payout_workflow
-- ============================================================================
create or replace function public.stage45_payout_workflow(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_is_admin boolean := authoring.stage45_is_super_admin(p_user);
 v_author public.authors;
 v_stmt authoring.settlement_statements;
 v_stmt_id uuid;
 v_payout_ref text;
 v_items jsonb;
 v_recons jsonb;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage45_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if coalesce(p_action,'') not in ('list','request','approve','mark-paid','cancel')
  or p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400);
 end if;

 select * into v_author from public.authors where auth_user_id=p_user;

 if p_action='list' then
  if (p_data-array['authorId'])<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400);
  end if;
  if not v_is_admin and (v_author.id is null or v_author.status::text is distinct from 'APPROVED') then
   return jsonb_build_object('error','AUTHOR_REQUIRED','status',403);
  end if;
  select coalesce(jsonb_agg(authoring.stage45_statement_json(s) order by s.period_ym desc,s.created_at desc),'[]'::jsonb)
  into v_items
  from authoring.settlement_statements s
  where (v_is_admin and (nullif(p_data->>'authorId','') is null or s.author_id=(p_data->>'authorId')::bigint))
   or (not v_is_admin and s.author_id=v_author.id);

  select coalesce(jsonb_agg(jsonb_build_object(
   'id',r.id::text,'authorId',r.author_id::text,'periodYm',r.period_ym,
   'sourceLedger',r.source_ledger,'expectedPoints',r.expected_points,'recordedPoints',r.recorded_points,
   'deltaKrw',r.delta_krw,'reasonRef',r.reason_ref,'createdAt',r.created_at
  ) order by r.created_at desc),'[]'::jsonb)
  into v_recons
  from authoring.settlement_reconciliations r
  where (v_is_admin and (nullif(p_data->>'authorId','') is null or r.author_id=(p_data->>'authorId')::bigint))
   or (not v_is_admin and r.author_id=v_author.id);

  return jsonb_build_object('statements',v_items,'reconciliations',v_recons);
 end if;

 if coalesce(p_data->>'statementId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400);
 end if;
 v_stmt_id:=(p_data->>'statementId')::uuid;

 select * into v_stmt from authoring.settlement_statements where id=v_stmt_id;
 if not found then
  return jsonb_build_object('error','STATEMENT_NOT_FOUND','status',404);
 end if;

 perform authoring.stage45_lock_author(v_stmt.author_id);
 select * into v_stmt from authoring.settlement_statements where id=v_stmt_id for update;

 if p_action='request' then
  if (p_data-array['statementId'])<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400);
  end if;
  if v_author.id is null or v_author.status::text is distinct from 'APPROVED' or v_stmt.author_id is distinct from v_author.id then
   return jsonb_build_object('error','STATEMENT_NOT_FOUND','status',404);
  end if;
  if v_stmt.status not in ('ISSUED','CANCELLED') then
   return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',409);
  end if;
  if v_stmt.net_payable_krw < 10000 then
   return jsonb_build_object('error','MINIMUM_PAYOUT_NOT_MET','status',400);
  end if;
  if v_stmt.payout_method='CRYPTO_WALLET' and coalesce(v_stmt.payout_wallet_address,'')='' then
   return jsonb_build_object('error','PAYOUT_WALLET_REQUIRED','status',400);
  end if;
  update authoring.settlement_statements set status='PAYOUT_REQUESTED',requested_at=now()
  where id=v_stmt.id returning * into v_stmt;
  insert into authoring.settlement_audit_events(statement_id,actor_user_id,action,detail)
  values(v_stmt.id,p_user,'PAYOUT_REQUESTED',jsonb_build_object('netPayableKrw',v_stmt.net_payable_krw,'payoutMethod',v_stmt.payout_method));
  return jsonb_build_object('statement',authoring.stage45_statement_json(v_stmt));
 end if;

 if p_action='approve' then
  if not v_is_admin then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
  if v_stmt.status<>'PAYOUT_REQUESTED' then
   return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',409);
  end if;
  update authoring.settlement_statements set status='APPROVED',approved_by=p_user,approved_at=now()
  where id=v_stmt.id returning * into v_stmt;
  insert into authoring.settlement_audit_events(statement_id,actor_user_id,action,detail)
  values(v_stmt.id,p_user,'APPROVED',jsonb_build_object('netPayableKrw',v_stmt.net_payable_krw));
  return jsonb_build_object('statement',authoring.stage45_statement_json(v_stmt));
 end if;

 if p_action='mark-paid' then
  if not v_is_admin then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
  if (p_data-array['statementId','payoutRef'])<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400);
  end if;
  v_payout_ref:=btrim(coalesce(p_data->>'payoutRef',''));
  if v_payout_ref !~ '^[A-Za-z0-9_.:-]{4,120}$' then
   return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400);
  end if;
  if v_stmt.status<>'APPROVED' then
   return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',409);
  end if;
  if exists(select 1 from authoring.settlement_statements where payout_ref=v_payout_ref and id<>v_stmt.id) then
   return jsonb_build_object('error','PAYOUT_REF_ALREADY_USED','status',409);
  end if;
  update authoring.settlement_statements set status='PAID',paid_by=p_user,paid_at=now(),payout_ref=v_payout_ref
  where id=v_stmt.id returning * into v_stmt;
  insert into authoring.settlement_audit_events(statement_id,actor_user_id,action,detail)
  values(v_stmt.id,p_user,'PAID',jsonb_build_object('payoutRef',v_payout_ref,'netPayableKrw',v_stmt.net_payable_krw));
  return jsonb_build_object('statement',authoring.stage45_statement_json(v_stmt));
 end if;

 -- p_action = 'cancel'
 if not v_is_admin and (v_author.id is null or v_stmt.author_id is distinct from v_author.id) then
  return jsonb_build_object('error','STATEMENT_NOT_FOUND','status',404);
 end if;
 if (v_is_admin and v_stmt.status not in ('PAYOUT_REQUESTED','APPROVED'))
  or (not v_is_admin and v_stmt.status<>'PAYOUT_REQUESTED') then
  return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',409);
 end if;
 update authoring.settlement_statements set status='CANCELLED' where id=v_stmt.id returning * into v_stmt;
 insert into authoring.settlement_audit_events(statement_id,actor_user_id,action,detail)
 values(v_stmt.id,p_user,'CANCELLED',jsonb_build_object('byAdmin',v_is_admin));
 return jsonb_build_object('statement',authoring.stage45_statement_json(v_stmt));
end $$;
revoke all on function public.stage45_payout_workflow(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage45_payout_workflow(uuid,text,jsonb) to service_role;

-- ============================================================================
-- Part F: Public RPC 4 - stage45_reconcile_ledger
-- ============================================================================
create or replace function public.stage45_reconcile_ledger(p_user uuid,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_author_id bigint;
 v_period_ym text;
 v_source text;
 v_expected bigint;
 v_recorded bigint;
 v_delta_krw bigint;
 v_reason text;
 v_idem uuid;
 v_rec authoring.settlement_reconciliations;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage45_is_super_admin(p_user) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_data is null or jsonb_typeof(p_data) is distinct from 'object'
  or (p_data-array['authorId','periodYm','sourceLedger','expectedPoints','recordedPoints','deltaKrw','reasonRef','idempotencyKey'])<>'{}'::jsonb
  or coalesce(p_data->>'authorId','') !~ '^[1-9][0-9]{0,18}$'
  or coalesce(p_data->>'periodYm','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  or coalesce(p_data->>'sourceLedger','') not in ('CRYPTO_ENTITLEMENTS','LIVE_COMMERCE_LEGACY','MANUAL_ADJUSTMENT')
  or coalesce(p_data->>'idempotencyKey','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  return jsonb_build_object('error','INVALID_RECONCILIATION','status',400);
 end if;

 v_author_id:=(p_data->>'authorId')::bigint;
 v_period_ym:=p_data->>'periodYm';
 v_source:=p_data->>'sourceLedger';
 v_reason:=btrim(coalesce(p_data->>'reasonRef',''));
 v_idem:=(p_data->>'idempotencyKey')::uuid;
 if char_length(v_reason) not between 3 and 120 then
  return jsonb_build_object('error','INVALID_RECONCILIATION','status',400);
 end if;

 begin
  v_expected:=(p_data->>'expectedPoints')::bigint;
  v_recorded:=(p_data->>'recordedPoints')::bigint;
  v_delta_krw:=(p_data->>'deltaKrw')::bigint;
 exception when others then
  return jsonb_build_object('error','INVALID_RECONCILIATION','status',400);
 end;

 if not exists(select 1 from public.authors where id=v_author_id) then
  return jsonb_build_object('error','AUTHOR_REQUIRED','status',404);
 end if;

 perform authoring.stage45_lock_author(v_author_id);

 select * into v_rec from authoring.settlement_reconciliations where idempotency_key=v_idem;
 if found then
  return jsonb_build_object(
   'reconciliation',jsonb_build_object(
    'id',v_rec.id::text,'authorId',v_rec.author_id::text,'periodYm',v_rec.period_ym,
    'sourceLedger',v_rec.source_ledger,'expectedPoints',v_rec.expected_points,'recordedPoints',v_rec.recorded_points,
    'deltaKrw',v_rec.delta_krw,'reasonRef',v_rec.reason_ref,'createdAt',v_rec.created_at
   ),
   'replayed',true
  );
 end if;

 insert into authoring.settlement_reconciliations(
  author_id,period_ym,source_ledger,expected_points,recorded_points,delta_krw,reason_ref,reconciled_by,idempotency_key
 ) values(
  v_author_id,v_period_ym,v_source,v_expected,v_recorded,v_delta_krw,v_reason,p_user,v_idem
 ) returning * into v_rec;

 return jsonb_build_object(
  'reconciliation',jsonb_build_object(
   'id',v_rec.id::text,'authorId',v_rec.author_id::text,'periodYm',v_rec.period_ym,
   'sourceLedger',v_rec.source_ledger,'expectedPoints',v_rec.expected_points,'recordedPoints',v_rec.recorded_points,
   'deltaKrw',v_rec.delta_krw,'reasonRef',v_rec.reason_ref,'createdAt',v_rec.created_at
  ),
  'replayed',false
 );
end $$;
revoke all on function public.stage45_reconcile_ledger(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.stage45_reconcile_ledger(uuid,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-032') on conflict(version) do nothing;
notify pgrst,'reload schema';
commit;
