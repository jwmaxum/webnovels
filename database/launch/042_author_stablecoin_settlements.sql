-- Ethereum stablecoin settlement of a closed month's existing stage45 statement.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
   or to_regprocedure('public.stage45_payout_workflow(uuid,text,jsonb)') is null
   or to_regclass('authoring.author_identity_accounts') is null
   or to_regclass('authoring.first_work_registrations') is null then
  raise exception 'Reviewed enrollment, first-work and launch-032 prerequisites required for launch-042';
 end if;
end $$;

-- The private statement remains the single reservation for both bank and token payouts.
-- NULL preserves the meaning of statements issued before token quantities were recorded.
alter table authoring.settlement_statements
 add column if not exists stablecoin_quote jsonb,
 add column if not exists stablecoin_transfer jsonb;
revoke all on authoring.settlement_statements from public,anon,authenticated,service_role;
create unique index if not exists settlement_stablecoin_tx_uidx
 on authoring.settlement_statements(lower(payout_ref)) where stablecoin_transfer is not null;

-- Keep the existing bank workflow and projection private; public calls always enter the
-- checked wrapper. Moving the original function also preserves its PostgreSQL dependencies.
do $$ begin
 if to_regprocedure('authoring.stage45_bank_workflow(uuid,text,jsonb)') is null then
  alter function public.stage45_payout_workflow(uuid,text,jsonb) set schema authoring;
  alter function authoring.stage45_payout_workflow(uuid,text,jsonb) rename to stage45_bank_workflow;
 end if;
 if to_regprocedure('authoring.stage45_statement_base_json(authoring.settlement_statements)') is null then
  alter function authoring.stage45_statement_json(authoring.settlement_statements) rename to stage45_statement_base_json;
 end if;
end $$;
revoke all on function authoring.stage45_bank_workflow(uuid,text,jsonb),
 authoring.stage45_statement_base_json(authoring.settlement_statements) from public,anon,authenticated,service_role;

create or replace function authoring.stage45_statement_json(s authoring.settlement_statements)
returns jsonb language sql immutable set search_path='' as $$
 select authoring.stage45_statement_base_json(s) ||
  jsonb_build_object('stablecoin',s.stablecoin_quote,'stablecoinTransfer',s.stablecoin_transfer)
$$;
revoke all on function authoring.stage45_statement_json(authoring.settlement_statements) from public,anon,authenticated,service_role;

-- The next month's midnight must be computed on the Korean calendar. In a UTC
-- session, adding an interval to March 1 KST would add a month to February 28/29.
alter function public.stage45_generate_statement(uuid,text,uuid,bigint) set timezone='Asia/Seoul';

create or replace function authoring.stage45_wallet_currency_ok(p_chain text,p_currency text)
returns boolean language sql immutable set search_path='' as $$
 select p_chain='EVM' and p_currency in ('USDC','USDT')
$$;
revoke all on function authoring.stage45_wallet_currency_ok(text,text) from public,anon,authenticated,service_role;

create or replace function authoring.stablecoin_identity_ready(p_author_id bigint)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.authors a
  left join authoring.first_work_registrations r on r.author_id=a.id
  left join authoring.settlement_tax_profiles p on p.author_id=a.id
  where a.id=p_author_id and a.status::text='APPROVED' and (
   r.registration_path='FOREIGN' or (r.author_id is null and p.tax_entity_type='FOREIGN')
   or exists(select 1 from authoring.author_identity_accounts i
    join authoring.author_identity_attempts t on t.id=i.attempt_id and t.auth_user_id=i.auth_user_id
    where i.author_id=a.id and i.auth_user_id=a.auth_user_id and
     t.mode='LIVE' and t.status='CONSUMED' and t.verified_at is not null)
  ))
$$;
revoke all on function authoring.stablecoin_identity_ready(bigint) from public,anon,authenticated,service_role;

create or replace function authoring.stablecoin_statement_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='ISSUED' and old.status='CANCELLED' then
  new.stablecoin_quote:=null;
 elsif new.stablecoin_quote is distinct from old.stablecoin_quote and
   not (new.status='PAYOUT_REQUESTED' and old.status in ('ISSUED','CANCELLED')) then
  raise exception 'FROZEN_STABLECOIN_QUOTE';
 end if;
 if old.stablecoin_quote is not null and old.status in ('PAYOUT_REQUESTED','APPROVED','PAID') and
  (new.net_payable_krw,new.payout_wallet_address,new.payout_currency,new.payout_method) is distinct from
  (old.net_payable_krw,old.payout_wallet_address,old.payout_currency,old.payout_method) then
  raise exception 'FROZEN_STABLECOIN_QUOTE';
 end if;
 if new.stablecoin_transfer is distinct from old.stablecoin_transfer and
  not (old.stablecoin_transfer is null and old.status='APPROVED' and new.status='PAID' and new.stablecoin_quote is not null) then
  raise exception 'FROZEN_STABLECOIN_TRANSFER';
 end if;
 return new;
end $$;
revoke all on function authoring.stablecoin_statement_guard() from public,anon,authenticated,service_role;
drop trigger if exists settlement_stablecoin_guard on authoring.settlement_statements;
create trigger settlement_stablecoin_guard before update on authoring.settlement_statements
 for each row execute function authoring.stablecoin_statement_guard();

create or replace function public.stage45_payout_workflow(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 s authoring.settlement_statements;
 previous authoring.settlement_statements;
 wallet authoring.member_wallets;
 admin_ok boolean:=authoring.stage45_is_super_admin(p_user);
 is_owner boolean;
 rate numeric; quoted_at timestamptz; quoted jsonb; proof jsonb;
 token text; ref text; refresh jsonb;
begin
 if p_user is null then return jsonb_build_object('error','AUTH_REQUIRED','status',401); end if;
 if not authoring.stage45_active_user(p_user) then return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403); end if;
 if p_action='list' then return authoring.stage45_bank_workflow(p_user,p_action,p_data); end if;
 if coalesce(p_action,'') not in ('transfer-detail','request','approve','cancel','mark-paid')
  or jsonb_typeof(p_data) is distinct from 'object'
  or coalesce(p_data->>'statementId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400);
 end if;
 select * into s from authoring.settlement_statements where id=(p_data->>'statementId')::uuid;
 if not found then return jsonb_build_object('error','STATEMENT_NOT_FOUND','status',404); end if;
 select exists(select 1 from public.authors a where a.id=s.author_id and a.auth_user_id=p_user and a.status::text='APPROVED') into is_owner;
 if not (admin_ok or is_owner) or (p_action='request' and not is_owner) then
  return jsonb_build_object('error','STATEMENT_NOT_FOUND','status',404);
 end if;
 if p_action in ('approve','mark-paid') and not admin_ok then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_action='transfer-detail' then
  if (p_data-'statementId')<>'{}'::jsonb then return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400); end if;
  return jsonb_build_object('statement',authoring.stage45_statement_json(s));
 end if;

 perform authoring.stage45_lock_author(s.author_id);
 select * into s from authoring.settlement_statements where id=s.id for update;
 if s.payout_method='BANK' then
  if p_action='mark-paid' and (p_data->>'payoutRef') ~* '^0x[0-9a-f]{64}$' then
   return jsonb_build_object('error','INVALID_PAYOUT_TRANSFER','status',400);
  end if;
  return authoring.stage45_bank_workflow(p_user,p_action,p_data);
 end if;

 if p_action='cancel' then
  -- A new approved quote may already have an outgoing transfer in flight.
  if s.status='APPROVED' and s.stablecoin_quote is not null then
   return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',409);
  end if;
  return authoring.stage45_bank_workflow(p_user,'cancel',p_data);
 end if;
 if p_action='request' then
  if s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') and s.stablecoin_quote is not null then
   return jsonb_build_object('statement',authoring.stage45_statement_json(s),'replayed',true);
  end if;
  if s.status not in ('ISSUED','CANCELLED') then return jsonb_build_object('error','PAYOUT_REISSUE_REQUIRED','status',409); end if;
  if s.period_ym>=to_char(now() at time zone 'Asia/Seoul','YYYY-MM') then
   return jsonb_build_object('error','SETTLEMENT_PERIOD_OPEN','status',409);
  end if;
  if not authoring.stablecoin_identity_ready(s.author_id) then
   return jsonb_build_object('error','SETTLEMENT_IDENTITY_REQUIRED','status',403);
  end if;
  if (p_data-array['statementId','quoteCurrency','rateKrw','quotedAt','rateSource'])<>'{}'::jsonb
   or (p_data->>'quoteCurrency') is distinct from s.payout_currency
   or coalesce(p_data->>'rateKrw','') !~ '^[0-9]{1,10}(\.[0-9]{1,8})?$'
   or coalesce(p_data->>'rateSource','') not in ('upbit-krw','bithumb-krw','coingecko-krw')
   or coalesce(p_data->>'quotedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$' then
   return jsonb_build_object('error','INVALID_PAYOUT_QUOTE','status',400);
  end if;
  rate:=(p_data->>'rateKrw')::numeric;
  begin quoted_at:=(p_data->>'quotedAt')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
   return jsonb_build_object('error','INVALID_PAYOUT_QUOTE','status',400);
  end;
  if rate<=0 or quoted_at<now()-interval '5 minutes' or quoted_at>now()+interval '30 seconds' then
   return jsonb_build_object('error','INVALID_PAYOUT_QUOTE','status',400);
  end if;
  select w.* into wallet from authoring.settlement_tax_profiles p
   join authoring.member_wallets w on w.id=p.payout_wallet_id
   where p.author_id=s.author_id and p.payout_method='CRYPTO_WALLET' and p.payout_currency=s.payout_currency
    and authoring.stage45_wallet_currency_ok(w.chain,p.payout_currency)
    and w.auth_user_id=p_user and w.revoked_at is null
    and lower(w.address_display)=lower(s.payout_wallet_address)
    and w.address_normalized ~ '^0x[0-9a-f]{40}$' and w.address_normalized=lower(w.address_display)
    and w.address_normalized<>'0x0000000000000000000000000000000000000000'
   for share of w;
  if not found then return jsonb_build_object('error','PAYOUT_REISSUE_REQUIRED','status',409); end if;
  -- An ISSUED preview may predate late sales, a reconciliation or the month's close.
  -- Use the existing ledger/tax engine; a changed statement requires a fresh request.
  previous:=s;
  refresh:=public.stage45_generate_statement(p_user,s.period_ym,s.idempotency_key);
  if refresh?'error' then return refresh; end if;
  select * into s from authoring.settlement_statements where id=previous.id;
  if (previous.gross_points,previous.gross_krw,previous.tax_entity_type,previous.net_payable_krw)
   is distinct from (s.gross_points,s.gross_krw,s.tax_entity_type,s.net_payable_krw) then
   return jsonb_build_object('error','STATEMENT_CHANGED','status',409);
  end if;
  if s.net_payable_krw<10000 then return jsonb_build_object('error','MINIMUM_PAYOUT_NOT_MET','status',400); end if;
  token:=case s.payout_currency when 'USDC' then '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
   when 'USDT' then '0xdac17f958d2ee523a2206206994597c13d831ec7' end;
  quoted:=jsonb_build_object('network','ETH','currency',s.payout_currency,'tokenContract',token,
   'walletId',wallet.id,'recipient',wallet.address_display,'amountAtomic',div(s.net_payable_krw::numeric*1000000,rate)::text,
   'rateKrw',rate::text,'netPayableKrw',s.net_payable_krw::text,'quotedAt',quoted_at,'rateSource',p_data->>'rateSource');
  if (quoted->>'amountAtomic')='0' then return jsonb_build_object('error','INVALID_PAYOUT_QUOTE','status',400); end if;
  update authoring.settlement_statements set status='PAYOUT_REQUESTED',requested_at=now(),stablecoin_quote=quoted
   where id=s.id returning * into s;
  insert into authoring.settlement_audit_events(statement_id,actor_user_id,action,detail) values(s.id,p_user,'PAYOUT_REQUESTED',quoted);
  return jsonb_build_object('statement',authoring.stage45_statement_json(s));
 end if;
 if s.stablecoin_quote is null then return jsonb_build_object('error','PAYOUT_REISSUE_REQUIRED','status',409); end if;
 if p_action='approve' then
  if s.status='APPROVED' then return jsonb_build_object('statement',authoring.stage45_statement_json(s),'replayed',true); end if;
  if s.status='PAYOUT_REQUESTED' then
   if not authoring.stablecoin_identity_ready(s.author_id) then
    return jsonb_build_object('error','SETTLEMENT_IDENTITY_REQUIRED','status',403);
   end if;
   perform 1 from authoring.member_wallets w join public.authors a on a.auth_user_id=w.auth_user_id
    where w.id=(s.stablecoin_quote->>'walletId')::uuid and a.id=s.author_id and w.chain='EVM' and w.revoked_at is null
     and authoring.stage45_active_user(a.auth_user_id) for share of w;
   if not found then return jsonb_build_object('error','PAYOUT_REISSUE_REQUIRED','status',409); end if;
  end if;
  return authoring.stage45_bank_workflow(p_user,'approve',p_data);
 end if;

 -- Edge verifies the confirmed Ethereum receipt before supplying these fields.
 ref:=lower(coalesce(p_data->>'payoutRef',''));
 if ref !~ '^0x[0-9a-f]{64}$' then return jsonb_build_object('error','INVALID_PAYOUT_TRANSFER','status',400); end if;
 if s.status='PAID' and s.payout_ref=ref and s.stablecoin_transfer is not null then
  return jsonb_build_object('statement',authoring.stage45_statement_json(s),'replayed',true);
 end if;
 if s.status<>'APPROVED' then return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',409); end if;
 proof:=p_data->'transfer';
 if (p_data-array['statementId','payoutRef','transfer'])<>'{}'::jsonb or jsonb_typeof(proof) is distinct from 'object'
  or (proof-array['network','tokenContract','recipient','amountAtomic','blockNumber','logIndex'])<>'{}'::jsonb
  or proof->>'network' is distinct from 'ETH'
  or lower(proof->>'tokenContract') is distinct from s.stablecoin_quote->>'tokenContract'
  or lower(proof->>'recipient') is distinct from lower(s.stablecoin_quote->>'recipient')
  or proof->>'amountAtomic' is distinct from s.stablecoin_quote->>'amountAtomic'
  or coalesce(proof->>'blockNumber','') !~ '^[1-9][0-9]{0,18}$'
  or coalesce(proof->>'logIndex','') !~ '^(0|[1-9][0-9]{0,8})$' then
  return jsonb_build_object('error','INVALID_PAYOUT_TRANSFER','status',400);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('stage45:transfer:'||ref,0));
 if exists(select 1 from authoring.settlement_statements where lower(payout_ref)=ref) then
  return jsonb_build_object('error','PAYOUT_REF_ALREADY_USED','status',409);
 end if;
 proof:=proof||jsonb_build_object('txHash',ref);
 update authoring.settlement_statements set status='PAID',paid_by=p_user,paid_at=now(),payout_ref=ref,stablecoin_transfer=proof
  where id=s.id returning * into s;
 insert into authoring.settlement_audit_events(statement_id,actor_user_id,action,detail) values(s.id,p_user,'PAID',proof);
 return jsonb_build_object('statement',authoring.stage45_statement_json(s));
end $$;
revoke all on function public.stage45_payout_workflow(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage45_payout_workflow(uuid,text,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-042') on conflict(version) do nothing;
notify pgrst,'reload schema';
commit;
