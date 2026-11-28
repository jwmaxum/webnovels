-- Stage 40 (launch-030): No-PG KST crypto oracle orders, on-chain deposit verification & immutable point ledger.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regclass('authoring.member_wallets') is null
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed launch-029 member_wallets prerequisites required for launch-030';
 end if;
end $$;

create table if not exists authoring.crypto_price_snapshots(
 id uuid primary key default gen_random_uuid(),
 currency text not null check(currency in ('TRX','SOL','AVAX','BNB','USDT','USDC')),
 krw_price numeric(20,6) not null check(krw_price>0),
 source text not null check(length(source) between 1 and 80),
 quoted_at timestamptz not null,
 quoted_at_kst text not null check(length(quoted_at_kst) between 10 and 40),
 created_at timestamptz not null default now()
);

create table if not exists authoring.crypto_deposit_orders(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null references auth.users(id) on delete cascade,
 price_snapshot_id uuid not null references authoring.crypto_price_snapshots(id),
 tier_code text not null check(tier_code in ('KRW_3000','KRW_5000','KRW_10000','KRW_30000','KRW_50000','KRW_100000')),
 krw_amount integer not null check(krw_amount>0),
 base_points integer not null check(base_points>0),
 bonus_points integer not null check(bonus_points>=0),
 total_points integer not null check(total_points=base_points+bonus_points),
 asset_code text not null check(length(asset_code) between 3 and 32),
 currency text not null check(currency in ('TRX','SOL','AVAX','BNB','USDT','USDC')),
 chain text not null check(chain in ('EVM','TRON','SOLANA')),
 network text not null check(network in ('TRON','SOLANA','AVAX_C','BSC','ETH')),
 treasury_address text not null check(length(treasury_address) between 20 and 128),
 quoted_krw_price numeric(20,6) not null check(quoted_krw_price>0),
 quoted_at_kst text not null check(length(quoted_at_kst) between 10 and 40),
 expected_units text not null check(expected_units ~ '^[1-9][0-9]{0,38}$'),
 expected_amount_decimal text not null check(expected_amount_decimal ~ '^[0-9]+(\.[0-9]+)?$'),
 decimals smallint not null check(decimals between 0 and 18),
 status text not null default 'PENDING' check(status in ('PENDING','CREDITED','UNMATCHED_REVIEW','EXPIRED','CANCELLED')),
 expires_at timestamptz not null,
 credited_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists crypto_deposit_orders_user_idx
 on authoring.crypto_deposit_orders(auth_user_id,created_at desc);

create table if not exists authoring.crypto_deposits(
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null unique references authoring.crypto_deposit_orders(id),
 auth_user_id uuid not null references auth.users(id),
 member_wallet_id uuid not null references authoring.member_wallets(id),
 chain text not null check(chain in ('EVM','TRON','SOLANA')),
 network text not null check(network in ('TRON','SOLANA','AVAX_C','BSC','ETH')),
 currency text not null check(currency in ('TRX','SOL','AVAX','BNB','USDT','USDC')),
 tx_hash text not null check(length(tx_hash) between 16 and 160),
 from_address text not null check(length(from_address) between 20 and 128),
 to_address text not null check(length(to_address) between 20 and 128),
 received_units text not null check(received_units ~ '^[1-9][0-9]{0,38}$'),
 confirmations integer not null default 0 check(confirmations>=0),
 credited_points integer not null check(credited_points>0),
 created_at timestamptz not null default now(),
 unique(network,tx_hash)
);

create table if not exists authoring.crypto_unmatched_deposits(
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null unique references authoring.crypto_deposit_orders(id),
 auth_user_id uuid not null references auth.users(id),
 chain text not null check(chain in ('EVM','TRON','SOLANA')),
 network text not null check(network in ('TRON','SOLANA','AVAX_C','BSC','ETH')),
 currency text not null check(currency in ('TRX','SOL','AVAX','BNB','USDT','USDC')),
 tx_hash text not null check(length(tx_hash) between 16 and 160),
 from_address text not null check(length(from_address) between 20 and 128),
 to_address text not null check(length(to_address) between 20 and 128),
 received_units text not null check(received_units ~ '^[1-9][0-9]{0,38}$'),
 reason text not null check(length(reason) between 3 and 80),
 status text not null default 'PENDING_REVIEW' check(status in ('PENDING_REVIEW','RESOLVED_CREDITED','RESOLVED_REJECTED')),
 resolved_by uuid references auth.users(id),
 resolved_note text check(resolved_note is null or length(resolved_note) between 3 and 500),
 resolved_at timestamptz,
 created_at timestamptz not null default now(),
 unique(network,tx_hash)
);

create table if not exists authoring.crypto_point_ledger(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null references auth.users(id),
 entry_type text not null check(entry_type in ('CRYPTO_DEPOSIT_CREDIT','ADMIN_UNMATCHED_CREDIT','ADMIN_ADJUSTMENT','EPISODE_SPEND','REFUND_DEBIT')),
 delta_points integer not null check(delta_points<>0),
 balance_after integer not null check(balance_after>=0),
 ref_type text not null check(length(ref_type) between 2 and 40),
 ref_id uuid not null,
 detail jsonb not null default '{}',
 created_at timestamptz not null default now(),
 unique(entry_type,ref_type,ref_id)
);
create index if not exists crypto_point_ledger_user_idx
 on authoring.crypto_point_ledger(auth_user_id,created_at desc,id desc);

alter table authoring.crypto_price_snapshots enable row level security;
alter table authoring.crypto_deposit_orders enable row level security;
alter table authoring.crypto_deposits enable row level security;
alter table authoring.crypto_unmatched_deposits enable row level security;
alter table authoring.crypto_point_ledger enable row level security;

revoke all on authoring.crypto_price_snapshots from public,anon,authenticated,service_role;
revoke all on authoring.crypto_deposit_orders from public,anon,authenticated,service_role;
revoke all on authoring.crypto_deposits from public,anon,authenticated,service_role;
revoke all on authoring.crypto_unmatched_deposits from public,anon,authenticated,service_role;
revoke all on authoring.crypto_point_ledger from public,anon,authenticated,service_role;

drop trigger if exists crypto_deposits_immutable on authoring.crypto_deposits;
create trigger crypto_deposits_immutable
 before update or delete on authoring.crypto_deposits
 for each row execute function authoring.workflow_immutable();

drop trigger if exists crypto_point_ledger_immutable on authoring.crypto_point_ledger;
create trigger crypto_point_ledger_immutable
 before update or delete on authoring.crypto_point_ledger
 for each row execute function authoring.workflow_immutable();

create or replace function authoring.crypto_order_json(o authoring.crypto_deposit_orders)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object(
  'id',o.id,'tierCode',o.tier_code,'krwAmount',o.krw_amount,'basePoints',o.base_points,
  'bonusPoints',o.bonus_points,'totalPoints',o.total_points,'assetCode',o.asset_code,
  'currency',o.currency,'chain',o.chain,'network',o.network,'treasuryAddress',o.treasury_address,
  'quotedKrwPrice',o.quoted_krw_price,'quotedAtKst',o.quoted_at_kst,
  'expectedUnits',o.expected_units,'expectedAmountDecimal',o.expected_amount_decimal,
  'decimals',o.decimals,'status',o.status,'expiresAt',o.expires_at,
  'creditedAt',o.credited_at,'createdAt',o.created_at
 )
$$;
revoke all on function authoring.crypto_order_json(authoring.crypto_deposit_orders) from public,anon,authenticated,service_role;

create or replace function authoring.crypto_sync_reader_points(p_user uuid,p_balance integer)
returns void language plpgsql set search_path='' as $$
begin
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='readers' and column_name='points') then
  execute 'update public.readers set points=$2 where auth_user_id=$1' using p_user,p_balance;
 end if;
end $$;
revoke all on function authoring.crypto_sync_reader_points(uuid,integer) from public,anon,authenticated,service_role;

create or replace function public.crypto_create_order(p_user uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_pending integer; v_snap authoring.crypto_price_snapshots; v_ord authoring.crypto_deposit_orders;
 v_chain text; v_wallets jsonb;
begin
 if not authoring.wallet_active_user(p_user) then
  return jsonb_build_object('error',case when p_user is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
   'status',case when p_user is null then 401 else 403 end);
 end if;
 if jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_REQUEST','status',400);
 end if;
 v_chain:=p_data->>'chain';
 if coalesce(v_chain,'') not in ('EVM','TRON','SOLANA')
  or coalesce(p_data->>'currency','') not in ('TRX','SOL','AVAX','BNB','USDT','USDC')
  or coalesce(p_data->>'network','') not in ('TRON','SOLANA','AVAX_C','BSC','ETH')
  or coalesce(p_data->>'tierCode','') not in ('KRW_3000','KRW_5000','KRW_10000','KRW_30000','KRW_50000','KRW_100000')
  or coalesce(p_data->>'expectedUnits','') !~ '^[1-9][0-9]{0,38}$'
  or coalesce(p_data->>'expectedAmountDecimal','') !~ '^[0-9]+(\.[0-9]+)?$' then
  return jsonb_build_object('error','INVALID_CRYPTO_ORDER','status',400);
 end if;

 if not exists(select 1 from authoring.member_wallets mw where mw.auth_user_id=p_user and mw.chain=v_chain and mw.revoked_at is null) then
  return jsonb_build_object('error','MEMBER_WALLET_REQUIRED','status',400);
 end if;

 select count(*)::integer into v_pending from authoring.crypto_deposit_orders
 where auth_user_id=p_user and status='PENDING' and expires_at>now();
 if v_pending>=5 then
  return jsonb_build_object('error','ORDER_LIMIT_REACHED','status',429);
 end if;

 insert into authoring.crypto_price_snapshots(currency,krw_price,source,quoted_at,quoted_at_kst)
 values(
  p_data->>'currency',
  (p_data->>'quotedKrwPrice')::numeric(20,6),
  coalesce(nullif(p_data->>'priceSource',''),'kst-oracle'),
  (p_data->>'quotedAt')::timestamptz,
  p_data->>'quotedAtKst'
 ) returning * into v_snap;

 insert into authoring.crypto_deposit_orders(
  auth_user_id,price_snapshot_id,tier_code,krw_amount,base_points,bonus_points,total_points,
  asset_code,currency,chain,network,treasury_address,quoted_krw_price,quoted_at_kst,
  expected_units,expected_amount_decimal,decimals,status,expires_at
 ) values(
  p_user,v_snap.id,p_data->>'tierCode',
  (p_data->>'krwAmount')::integer,(p_data->>'basePoints')::integer,
  (p_data->>'bonusPoints')::integer,(p_data->>'totalPoints')::integer,
  p_data->>'assetCode',p_data->>'currency',v_chain,p_data->>'network',
  p_data->>'treasuryAddress',v_snap.krw_price,v_snap.quoted_at_kst,
  p_data->>'expectedUnits',p_data->>'expectedAmountDecimal',
  (p_data->>'decimals')::smallint,'PENDING',now()+interval '15 minutes'
 ) returning * into v_ord;

 select coalesce(jsonb_agg(authoring.wallet_json(mw) order by mw.created_at desc),'[]'::jsonb) into v_wallets
 from authoring.member_wallets mw where mw.auth_user_id=p_user and mw.chain=v_chain and mw.revoked_at is null;

 return jsonb_build_object('order',authoring.crypto_order_json(v_ord),'linkedWallets',v_wallets);
end $$;
revoke all on function public.crypto_create_order(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crypto_create_order(uuid,jsonb) to service_role;

create or replace function public.crypto_verify_deposit(p_user uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_ord authoring.crypto_deposit_orders;
 v_dep authoring.crypto_deposits;
 v_mw authoring.member_wallets;
 v_unmatched authoring.crypto_unmatched_deposits;
 v_oid uuid; v_tx text; v_from text; v_from_norm text; v_to text; v_recv text; v_conf integer;
 v_prev integer; v_bal integer; v_to_ok boolean;
begin
 if not authoring.wallet_active_user(p_user) then
  return jsonb_build_object('error',case when p_user is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
   'status',case when p_user is null then 401 else 403 end);
 end if;
 if jsonb_typeof(p_data) is distinct from 'object'
  or coalesce(p_data->>'orderId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or coalesce(p_data->>'receivedUnits','') !~ '^[1-9][0-9]{0,38}$'
  or length(coalesce(p_data->>'txHash','')) not between 16 and 160
  or length(coalesce(p_data->>'fromAddress','')) not between 20 and 128
  or length(coalesce(p_data->>'toAddress','')) not between 20 and 128 then
  return jsonb_build_object('error','INVALID_DEPOSIT_VERIFICATION','status',400);
 end if;

 v_oid:=(p_data->>'orderId')::uuid;
 v_tx:=p_data->>'txHash';
 v_from:=p_data->>'fromAddress';
 v_to:=p_data->>'toAddress';
 v_recv:=p_data->>'receivedUnits';
 v_conf:=coalesce((p_data->>'confirmations')::integer,0);

 select * into v_ord from authoring.crypto_deposit_orders where id=v_oid for update;
 if not found or v_ord.auth_user_id<>p_user then
  return jsonb_build_object('error','ORDER_NOT_FOUND','status',404);
 end if;

 if v_ord.status='CREDITED' then
  select * into v_dep from authoring.crypto_deposits where order_id=v_ord.id;
  if found and lower(v_dep.tx_hash)=lower(v_tx) then
   select coalesce(l.balance_after,0) into v_bal from authoring.crypto_point_ledger l
   where l.auth_user_id=p_user order by l.created_at desc,l.id desc limit 1;
   return jsonb_build_object('status','CREDITED','alreadyCredited',true,'pointsCredited',v_dep.credited_points,
    'balance',coalesce(v_bal,0),'order',authoring.crypto_order_json(v_ord));
  end if;
  return jsonb_build_object('error','ORDER_ALREADY_SETTLED','status',409);
 end if;

 if v_ord.status<>'PENDING' then
  return jsonb_build_object('error','ORDER_NOT_PENDING','status',409);
 end if;
 if v_ord.expires_at<=now() then
  update authoring.crypto_deposit_orders set status='EXPIRED' where id=v_ord.id;
  return jsonb_build_object('error','ORDER_EXPIRED','status',400);
 end if;

 perform pg_advisory_xact_lock(hashtextextended('crypto-tx:'||v_ord.network||':'||lower(v_tx),0));
 if exists(select 1 from authoring.crypto_deposits where network=v_ord.network and lower(tx_hash)=lower(v_tx))
  or exists(select 1 from authoring.crypto_unmatched_deposits where network=v_ord.network and lower(tx_hash)=lower(v_tx)) then
  return jsonb_build_object('error','TX_HASH_ALREADY_USED','status',409);
 end if;

 v_to_ok:=case when v_ord.chain='EVM' then lower(v_to)=lower(v_ord.treasury_address) else v_to=v_ord.treasury_address end;
 if not v_to_ok then
  return jsonb_build_object('error','TREASURY_MISMATCH','status',400);
 end if;

 if (v_recv::numeric)<floor((v_ord.expected_units::numeric)*0.995) then
  return jsonb_build_object('error','DEPOSIT_AMOUNT_UNDERPAID','status',400);
 end if;

 v_from_norm:=case when v_ord.chain='EVM' then lower(v_from) else v_from end;
 select * into v_mw from authoring.member_wallets
 where auth_user_id=p_user and chain=v_ord.chain and address_normalized=v_from_norm and revoked_at is null;

 if not found then
  insert into authoring.crypto_unmatched_deposits(
   order_id,auth_user_id,chain,network,currency,tx_hash,from_address,to_address,received_units,reason
  ) values(
   v_ord.id,p_user,v_ord.chain,v_ord.network,v_ord.currency,v_tx,v_from,v_to,v_recv,'SENDER_WALLET_NOT_MATCHED'
  ) returning * into v_unmatched;
  update authoring.crypto_deposit_orders set status='UNMATCHED_REVIEW' where id=v_ord.id returning * into v_ord;
  return jsonb_build_object(
   'status','UNMATCHED_REVIEW','unmatchedId',v_unmatched.id,'reason',v_unmatched.reason,
   'order',authoring.crypto_order_json(v_ord)
  );
 end if;

 insert into authoring.crypto_deposits(
  order_id,auth_user_id,member_wallet_id,chain,network,currency,tx_hash,from_address,to_address,
  received_units,confirmations,credited_points
 ) values(
  v_ord.id,p_user,v_mw.id,v_ord.chain,v_ord.network,v_ord.currency,v_tx,v_from,v_to,
  v_recv,v_conf,v_ord.total_points
 ) returning * into v_dep;

 update authoring.crypto_deposit_orders set status='CREDITED',credited_at=now() where id=v_ord.id returning * into v_ord;

 perform pg_advisory_xact_lock(hashtextextended('crypto-ledger:'||p_user::text,0));
 select coalesce(balance_after,0) into v_prev from authoring.crypto_point_ledger
 where auth_user_id=p_user order by created_at desc,id desc limit 1;
 v_prev:=coalesce(v_prev,0);
 v_bal:=v_prev+v_ord.total_points;

 insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail)
 values(p_user,'CRYPTO_DEPOSIT_CREDIT',v_ord.total_points,v_bal,'CRYPTO_DEPOSIT',v_dep.id,
  jsonb_build_object('orderId',v_ord.id,'currency',v_ord.currency,'network',v_ord.network,'txHash',v_tx));
 perform authoring.crypto_sync_reader_points(p_user,v_bal);

 return jsonb_build_object(
  'status','CREDITED','alreadyCredited',false,'pointsCredited',v_ord.total_points,'balance',v_bal,
  'order',authoring.crypto_order_json(v_ord),
  'deposit',jsonb_build_object('id',v_dep.id,'txHash',v_dep.tx_hash,'fromAddress',v_dep.from_address,'confirmations',v_dep.confirmations)
 );
end $$;
revoke all on function public.crypto_verify_deposit(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crypto_verify_deposit(uuid,jsonb) to service_role;

create or replace function public.crypto_member_summary(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_bal integer; v_wallets jsonb; v_orders jsonb; v_ledger jsonb;
begin
 if not authoring.wallet_active_user(p_user) then
  return jsonb_build_object('error',case when p_user is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
   'status',case when p_user is null then 401 else 403 end);
 end if;
 select coalesce(balance_after,0) into v_bal from authoring.crypto_point_ledger
 where auth_user_id=p_user order by created_at desc,id desc limit 1;
 select coalesce(jsonb_agg(authoring.wallet_json(mw) order by mw.created_at desc),'[]'::jsonb) into v_wallets
 from authoring.member_wallets mw where mw.auth_user_id=p_user and mw.revoked_at is null;
 select coalesce(jsonb_agg(authoring.crypto_order_json(o) order by o.created_at desc),'[]'::jsonb) into v_orders
 from (select * from authoring.crypto_deposit_orders where auth_user_id=p_user order by created_at desc limit 20) o;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',l.id,'entryType',l.entry_type,'deltaPoints',l.delta_points,'balanceAfter',l.balance_after,
  'refType',l.ref_type,'refId',l.ref_id,'detail',l.detail,'createdAt',l.created_at
 ) order by l.created_at desc,l.id desc),'[]'::jsonb) into v_ledger
 from (select * from authoring.crypto_point_ledger where auth_user_id=p_user order by created_at desc,id desc limit 30) l;
 return jsonb_build_object('balance',coalesce(v_bal,0),'linkedWallets',v_wallets,'recentOrders',v_orders,'recentLedger',v_ledger);
end $$;
revoke all on function public.crypto_member_summary(uuid) from public,anon,authenticated;
grant execute on function public.crypto_member_summary(uuid) to service_role;

create or replace function public.admin_crypto_unmatched(p_admin uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_adm public.admin_users; v_u authoring.crypto_unmatched_deposits; v_ord authoring.crypto_deposit_orders;
 items jsonb; v_uid uuid; v_dec text; v_note text; v_prev integer; v_bal integer;
begin
 select * into v_adm from public.admin_users where auth_user_id=p_admin and is_active=true for update;
 if not found or v_adm.role::text not in ('SUPER_ADMIN','ADMIN','SUB_ADMIN')
  or not exists(select 1 from auth.users where id=p_admin and email_confirmed_at is not null
   and is_anonymous is not true and (banned_until is null or banned_until<=now())) then
  return jsonb_build_object('error','ADMIN_REQUIRED','status',403);
 end if;
 if coalesce(p_action,'') not in ('list','resolve') or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_ACTION','status',400);
 end if;
 if p_action='list' then
  select coalesce(jsonb_agg(x.item),'[]'::jsonb) into items from (
   select jsonb_build_object(
    'id',u.id,'orderId',u.order_id,'userId',u.auth_user_id,'chain',u.chain,'network',u.network,
    'currency',u.currency,'txHash',u.tx_hash,'fromAddress',u.from_address,'toAddress',u.to_address,
    'receivedUnits',u.received_units,'reason',u.reason,'status',u.status,'resolvedNote',u.resolved_note,
    'createdAt',u.created_at,'resolvedAt',u.resolved_at,'totalPoints',o.total_points,'krwAmount',o.krw_amount
   ) item
   from authoring.crypto_unmatched_deposits u
   join authoring.crypto_deposit_orders o on o.id=u.order_id
   order by (u.status='PENDING_REVIEW') desc,u.created_at desc limit 100
  ) x;
  return jsonb_build_object('unmatched',items);
 end if;

 if (p_data-array['unmatchedId','decision','note'])<>'{}'::jsonb
  or coalesce(p_data->>'unmatchedId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or coalesce(p_data->>'decision','') not in ('APPROVE','REJECT')
  or length(trim(coalesce(p_data->>'note',''))) not between 3 and 500 then
  return jsonb_build_object('error','INVALID_FIELD','status',400);
 end if;
 v_uid:=(p_data->>'unmatchedId')::uuid;
 v_dec:=p_data->>'decision';
 v_note:=trim(p_data->>'note');

 select * into v_u from authoring.crypto_unmatched_deposits where id=v_uid for update;
 if not found then return jsonb_build_object('error','UNMATCHED_NOT_FOUND','status',404); end if;
 if v_u.status<>'PENDING_REVIEW' then return jsonb_build_object('error','UNMATCHED_ALREADY_RESOLVED','status',409); end if;
 select * into v_ord from authoring.crypto_deposit_orders where id=v_u.order_id for update;

 if v_dec='REJECT' then
  update authoring.crypto_unmatched_deposits
   set status='RESOLVED_REJECTED',resolved_by=p_admin,resolved_note=v_note,resolved_at=now()
   where id=v_u.id returning * into v_u;
  update authoring.crypto_deposit_orders set status='CANCELLED' where id=v_ord.id;
  return jsonb_build_object('status',v_u.status,'unmatchedId',v_u.id);
 end if;

 perform pg_advisory_xact_lock(hashtextextended('crypto-ledger:'||v_ord.auth_user_id::text,0));
 select coalesce(balance_after,0) into v_prev from authoring.crypto_point_ledger
 where auth_user_id=v_ord.auth_user_id order by created_at desc,id desc limit 1;
 v_prev:=coalesce(v_prev,0);
 v_bal:=v_prev+v_ord.total_points;

 insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail)
 values(v_ord.auth_user_id,'ADMIN_UNMATCHED_CREDIT',v_ord.total_points,v_bal,'UNMATCHED_DEPOSIT',v_u.id,
  jsonb_build_object('orderId',v_ord.id,'adminUserId',p_admin,'note',v_note,'txHash',v_u.tx_hash));
 perform authoring.crypto_sync_reader_points(v_ord.auth_user_id,v_bal);

 update authoring.crypto_unmatched_deposits
  set status='RESOLVED_CREDITED',resolved_by=p_admin,resolved_note=v_note,resolved_at=now()
  where id=v_u.id returning * into v_u;
 update authoring.crypto_deposit_orders set status='CREDITED',credited_at=now() where id=v_ord.id;
 return jsonb_build_object('status',v_u.status,'unmatchedId',v_u.id,'pointsCredited',v_ord.total_points,'balance',v_bal);
end $$;
revoke all on function public.admin_crypto_unmatched(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.admin_crypto_unmatched(uuid,text,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-030') on conflict do nothing;
notify pgrst,'reload schema';
commit;
