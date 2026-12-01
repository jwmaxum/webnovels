-- Preserve closed statements while enabling native USDC/USDT settlements on supported networks.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-042') then
  raise exception 'Reviewed launch-042 prerequisite required';
 end if;
end $$;

alter table authoring.settlement_tax_profiles add column if not exists payout_network text
 check(payout_network in ('ETH','AVAX_C','TRON'));
alter table authoring.settlement_statements add column if not exists payout_network text
 check(payout_network in ('ETH','AVAX_C','TRON'));
revoke all on authoring.settlement_tax_profiles,authoring.settlement_statements from public,anon,authenticated,service_role;

-- The frozen quote is authoritative. Older unsnapshotted EVM stablecoin instructions
-- used Ethereum. Do not infer a network for unrelated historical currencies.
update authoring.settlement_tax_profiles p
 set payout_network=case w.chain when 'EVM' then 'ETH' when 'TRON' then 'TRON' end
 from authoring.member_wallets w where p.payout_method='CRYPTO_WALLET' and p.payout_network is null
 and p.payout_wallet_id=w.id and ((w.chain='EVM' and p.payout_currency in ('USDC','USDT')) or (w.chain='TRON' and p.payout_currency='USDT'));
update authoring.settlement_statements set payout_network=coalesce(stablecoin_quote->>'network',
 case when payout_wallet_address ~* '^0x[0-9a-f]{40}$' then 'ETH'
      when payout_wallet_address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$' and payout_currency='USDT' then 'TRON' end)
 where payout_method='CRYPTO_WALLET' and payout_currency in ('USDC','USDT') and payout_network is null
 and (stablecoin_quote is not null or payout_wallet_address ~* '^0x[0-9a-f]{40}$' or
   (payout_currency='USDT' and payout_wallet_address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'));

-- A transfer belongs to a chain. Legacy and bank reference uniqueness is preserved separately.
drop index if exists authoring.settlement_statements_payout_ref_uidx;
drop index if exists authoring.settlement_stablecoin_tx_uidx;
create unique index if not exists settlement_other_payout_ref_uidx on authoring.settlement_statements(payout_ref)
 where payout_ref is not null and stablecoin_transfer is null;
create unique index if not exists settlement_network_transfer_uidx on authoring.settlement_statements(payout_network,lower(payout_ref))
 where stablecoin_transfer is not null;

create or replace function authoring.stablecoin_contract(p_network text,p_currency text)
returns text language sql immutable strict set search_path='' as $$
 select case p_network
  when 'ETH' then case p_currency
   when 'USDC' then '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
   when 'USDT' then '0xdac17f958d2ee523a2206206994597c13d831ec7' end
  when 'AVAX_C' then case p_currency
   when 'USDC' then '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e'
   when 'USDT' then '0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7' end
  when 'TRON' then case when p_currency='USDT' then 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' end
 end
$$;

-- member_wallets contains only signature-verified links. TRON's Base58Check
-- addresses are checked at link time and must preserve case throughout settlement.
create or replace function authoring.stablecoin_wallet_matches(w authoring.member_wallets,p_network text,p_recipient text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(w.revoked_at is null and w.verified_at is not null and case
  when p_network in ('ETH','AVAX_C') then w.chain='EVM' and w.address_normalized ~ '^0x[0-9a-f]{40}$'
   and w.address_normalized=lower(w.address_display) and w.address_normalized=lower(p_recipient)
   and w.address_normalized<>'0x0000000000000000000000000000000000000000'
  when p_network='TRON' then w.chain='TRON' and w.address_normalized ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'
   and w.address_normalized=w.address_display and w.address_normalized=p_recipient
   and w.address_normalized<>'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb'
  else false end,false)
$$;

create or replace function authoring.stablecoin_statement_network()
returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' and old.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then
  if old.payout_network is distinct from new.payout_network then raise exception 'FROZEN_STABLECOIN_QUOTE'; end if;
 elsif new.status='ISSUED' then
  if new.payout_method='BANK' then new.payout_network:=null;
  else
   select payout_network into new.payout_network from authoring.settlement_tax_profiles where author_id=new.author_id;
  end if;
 end if;
 return new;
end $$;
drop trigger if exists settlement_capture_network on authoring.settlement_statements;
create trigger settlement_capture_network before insert or update of payout_method,payout_currency,payout_wallet_address,payout_network
 on authoring.settlement_statements for each row execute function authoring.stablecoin_statement_network();
revoke all on function authoring.stablecoin_contract(text,text),
 authoring.stablecoin_wallet_matches(authoring.member_wallets,text,text),
 authoring.stablecoin_statement_network() from public,anon,authenticated,service_role;

create or replace function authoring.stage45_statement_json(s authoring.settlement_statements)
returns jsonb language sql immutable set search_path='' as $$
 select authoring.stage45_statement_base_json(s) || jsonb_build_object(
  'payoutNetwork',s.payout_network,'stablecoin',s.stablecoin_quote,'stablecoinTransfer',s.stablecoin_transfer)
$$;
revoke all on function authoring.stage45_statement_json(authoring.settlement_statements) from public,anon,authenticated,service_role;

create or replace function public.stage45_tax_profile(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_author public.authors;
 v_profile authoring.settlement_tax_profiles;
 v_entity text;
 v_method text;
 v_currency text;
 v_network text;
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
    'payoutMethod',coalesce(v_profile.payout_method,'CRYPTO_WALLET'),
    'payoutCurrency',coalesce(v_profile.payout_currency,'USDC'),
    'payoutNetwork',v_profile.payout_network,
    'payoutWalletId',case when v_profile.payout_wallet_id is not null then v_profile.payout_wallet_id::text else null end,
    'payoutWalletAddress',v_wallet.address_display,
    'authorShareBps',coalesce(v_profile.author_share_bps,6250)
   )
  );
 end if;

 -- p_action = 'set'
 if (p_data-array['taxEntityType','payoutMethod','payoutCurrency','payoutWalletId','payoutNetwork'])<>'{}'::jsonb then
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
  return jsonb_build_object('error','WEB3_PAYOUT_REQUIRED','status',409);
 else
  v_network:=case when p_data?'payoutNetwork' then p_data->>'payoutNetwork' else 'ETH' end;
  if authoring.stablecoin_contract(v_network,v_currency) is null
   or coalesce(p_data->>'payoutWalletId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','PAYOUT_WALLET_REQUIRED','status',400);
  end if;
  v_wallet_id:=(p_data->>'payoutWalletId')::uuid;
  select * into v_wallet from authoring.member_wallets
  where id=v_wallet_id and auth_user_id=p_user and revoked_at is null for share;
  if not found or not authoring.stablecoin_wallet_matches(v_wallet,v_network,v_wallet.address_display) then
   return jsonb_build_object('error','PAYOUT_WALLET_REQUIRED','status',400);
  end if;
 end if;

 insert into authoring.settlement_tax_profiles(author_id,tax_entity_type,payout_method,payout_wallet_id,payout_currency,payout_network,updated_by,updated_at)
 values(v_author.id,v_entity,v_method,v_wallet_id,v_currency,v_network,p_user,now())
 on conflict(author_id) do update set
  tax_entity_type=excluded.tax_entity_type,
  payout_method=excluded.payout_method,
  payout_wallet_id=excluded.payout_wallet_id,
  payout_currency=excluded.payout_currency,
  payout_network=excluded.payout_network,
  updated_by=p_user,
  updated_at=now()
 returning * into v_profile;

 return jsonb_build_object(
  'profile',jsonb_build_object(
   'authorId',v_author.id::text,
   'taxEntityType',v_profile.tax_entity_type,
   'payoutMethod',v_profile.payout_method,
   'payoutCurrency',v_profile.payout_currency,
   'payoutNetwork',v_profile.payout_network,
   'payoutWalletId',case when v_profile.payout_wallet_id is not null then v_profile.payout_wallet_id::text else null end,
   'payoutWalletAddress',v_wallet.address_display,
   'authorShareBps',v_profile.author_share_bps
  )
 );
end $$;
revoke all on function public.stage45_tax_profile(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage45_tax_profile(uuid,text,jsonb) to service_role;

create or replace function public.stage45_payout_workflow(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 s authoring.settlement_statements;
 previous authoring.settlement_statements;
 wallet authoring.member_wallets;
 admin_ok boolean:=authoring.stage45_is_super_admin(p_user);
 is_owner boolean;
 rate numeric; quoted_at timestamptz; quoted jsonb; proof jsonb;
 token text; ref text; refresh jsonb; result jsonb;
begin
 if p_user is null then return jsonb_build_object('error','AUTH_REQUIRED','status',401); end if;
 if not authoring.stage45_active_user(p_user) then return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403); end if;
 if p_action='list' then
  if p_data?'payoutNetwork' then
   if coalesce(p_data->>'payoutNetwork','') not in ('ETH','AVAX_C','TRON') then
    return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',400);
   end if;
   result:=authoring.stage45_bank_workflow(p_user,p_action,p_data-'payoutNetwork');
   if result?'error' then return result; end if;
   return jsonb_set(result,'{statements}',(select coalesce(jsonb_agg(item order by seq),'[]'::jsonb)
    from jsonb_array_elements(result->'statements') with ordinality as rows(item,seq)
    where item->>'payoutNetwork'=p_data->>'payoutNetwork'));
  end if;
  return authoring.stage45_bank_workflow(p_user,p_action,p_data);
 end if;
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
  if p_action='request' then
   if s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') and p_data=jsonb_build_object('statementId',p_data->>'statementId') then
    return jsonb_build_object('statement',authoring.stage45_statement_json(s),'replayed',true);
   end if;
   return jsonb_build_object('error','WEB3_PAYOUT_REQUIRED','status',409);
  end if;
  if p_action='mark-paid' and (p_data->>'payoutRef') ~* '^(0x)?[0-9a-f]{64}$' then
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
  if (p_data-array['statementId','quoteCurrency','quoteNetwork','rateKrw','quotedAt','rateSource'])<>'{}'::jsonb
   or (p_data->>'quoteCurrency') is distinct from s.payout_currency
   or (case when p_data?'quoteNetwork' then p_data->>'quoteNetwork' else 'ETH' end) is distinct from s.payout_network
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
    and p.payout_network=s.payout_network and w.auth_user_id=p_user
    and authoring.stablecoin_contract(p.payout_network,p.payout_currency) is not null
    and authoring.stablecoin_wallet_matches(w,p.payout_network,s.payout_wallet_address)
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
  token:=authoring.stablecoin_contract(s.payout_network,s.payout_currency);
  quoted:=jsonb_build_object('network',s.payout_network,'currency',s.payout_currency,'tokenContract',token,
   'walletId',wallet.id,'recipient',wallet.address_normalized,'amountAtomic',div(s.net_payable_krw::numeric*1000000,rate)::text,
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
   perform 1 from authoring.member_wallets w join public.authors a on a.auth_user_id=w.auth_user_id
    where w.id=(s.stablecoin_quote->>'walletId')::uuid and a.id=s.author_id and authoring.stablecoin_wallet_matches(w,s.payout_network,s.stablecoin_quote->>'recipient')
     and authoring.stage45_active_user(a.auth_user_id) for share of w;
   if not found then return jsonb_build_object('error','PAYOUT_REISSUE_REQUIRED','status',409); end if;
  end if;
  return authoring.stage45_bank_workflow(p_user,'approve',p_data);
 end if;

 -- The server verifies sender, confirmations and transfer against this frozen network and token.
 ref:=lower(coalesce(p_data->>'payoutRef',''));
 if (s.payout_network='TRON' and ref !~ '^[0-9a-f]{64}$')
  or (s.payout_network in ('ETH','AVAX_C') and ref !~ '^0x[0-9a-f]{64}$')
  or s.payout_network is null then return jsonb_build_object('error','INVALID_PAYOUT_TRANSFER','status',400); end if;
 if s.status='PAID' and s.payout_ref=ref and s.stablecoin_transfer is not null then
  return jsonb_build_object('statement',authoring.stage45_statement_json(s),'replayed',true);
 end if;
 if s.status<>'APPROVED' then return jsonb_build_object('error','INVALID_PAYOUT_STATE','status',409); end if;
 proof:=p_data->'transfer';
 if (p_data-array['statementId','payoutRef','transfer'])<>'{}'::jsonb or jsonb_typeof(proof) is distinct from 'object'
  or (proof-array['network','tokenContract','recipient','amountAtomic','blockNumber','logIndex'])<>'{}'::jsonb
  or proof->>'network' is distinct from s.stablecoin_quote->>'network'
  or (case when s.payout_network='TRON' then proof->>'tokenContract' else lower(proof->>'tokenContract') end)
   is distinct from s.stablecoin_quote->>'tokenContract'
  or (case when s.payout_network='TRON' then proof->>'recipient' else lower(proof->>'recipient') end)
   is distinct from (case when s.payout_network='TRON' then s.stablecoin_quote->>'recipient' else lower(s.stablecoin_quote->>'recipient') end)
  or proof->>'amountAtomic' is distinct from s.stablecoin_quote->>'amountAtomic'
  or coalesce(proof->>'blockNumber','') !~ '^[1-9][0-9]{0,18}$'
  or coalesce(proof->>'logIndex','') !~ '^(0|[1-9][0-9]{0,8})$' then
  return jsonb_build_object('error','INVALID_PAYOUT_TRANSFER','status',400);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('stage45:transfer:'||s.payout_network||':'||ref,0));
 if exists(select 1 from authoring.settlement_statements where lower(payout_ref)=ref
  and (stablecoin_transfer is null or payout_network=s.payout_network)) then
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

insert into authoring.migrations(version) values('launch-044') on conflict(version) do nothing;
notify pgrst,'reload schema';
commit;
