begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table authoring.crypto_price_snapshots
 drop constraint crypto_price_snapshots_currency_check,
 add constraint crypto_price_snapshots_currency_check check(currency in ('TRX','SOL','AVAX','BNB','USDT','USDC','ETH'));
alter table authoring.crypto_deposit_orders
 drop constraint crypto_deposit_orders_currency_check,
 add constraint crypto_deposit_orders_currency_check check(currency in ('TRX','SOL','AVAX','BNB','USDT','USDC','ETH'));
alter table authoring.crypto_deposits
 drop constraint crypto_deposits_currency_check,
 add constraint crypto_deposits_currency_check check(currency in ('TRX','SOL','AVAX','BNB','USDT','USDC','ETH'));
alter table authoring.crypto_unmatched_deposits
 drop constraint crypto_unmatched_deposits_currency_check,
 add constraint crypto_unmatched_deposits_currency_check check(currency in ('TRX','SOL','AVAX','BNB','USDT','USDC','ETH'));

create or replace function authoring.crypto_create_order_before_health(p_user uuid,p_data jsonb)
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
  or coalesce(p_data->>'currency','') not in ('TRX','SOL','AVAX','BNB','USDT','USDC','ETH')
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

create or replace function public.crypto_watch_observe(p_event jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 obs authoring.crypto_observations; ord authoring.crypto_deposit_orders; mw authoring.member_wallets;
 ids uuid[]; dep uuid; balance integer;
begin
 if coalesce(p_event->>'units','') !~ '^[1-9][0-9]{0,38}$'
 or coalesce(p_event->>'hash','') !~ '^[a-zA-Z0-9]{16,160}$'
 or coalesce(p_event->>'asset','') not in ('ETH_ETH','USDT_ETH','USDC_ETH','BNB_BSC','USDT_BSC','USDC_BSC','AVAX_AVAX_C','USDT_AVAX_C','USDC_AVAX_C','TRX_TRON','USDT_TRON','SOL_SOLANA','USDT_SOLANA','USDC_SOLANA')
 or p_event->>'asset' is distinct from split_part(p_event->>'asset','_',1)||'_'||(p_event->>'network')
 or (p_event->>'confirmations')::integer < (case p_event->>'network' when 'TRON' then 19 when 'AVAX_C' then 3 when 'BSC' then 6 when 'ETH' then 2 else 1 end)
 then raise exception 'INVALID_CONFIRMED_OBSERVATION'; end if;
 insert into authoring.crypto_observations(network,asset,tx_hash,sender,recipient,units,confirmed_at,confirmations,reason)
 values(p_event->>'network',p_event->>'asset',p_event->>'hash',p_event->>'sender',p_event->>'to',
 (p_event->>'units')::numeric,(p_event->>'time')::timestamptz,(p_event->>'confirmations')::integer,
 coalesce(p_event->>'review','NO_MATCH'))
 on conflict(network,tx_hash,asset) do nothing returning * into obs;
 if not found then return jsonb_build_object('status','DUPLICATE'); end if;
 perform pg_advisory_xact_lock(hashtextextended('crypto-tx:'||obs.network||':'||lower(obs.tx_hash),0));
 if exists(select from authoring.crypto_deposits where network=obs.network and tx_hash=obs.tx_hash)
 or exists(select from authoring.crypto_unmatched_deposits where network=obs.network and tx_hash=obs.tx_hash) then
  update authoring.crypto_observations set status='ALREADY_HANDLED' where id=obs.id;
  return jsonb_build_object('status','ALREADY_HANDLED');
 end if;
 if obs.sender is null or p_event->>'review' is not null then return jsonb_build_object('status','REVIEW'); end if;
 select * into mw from authoring.member_wallets where chain=p_event->>'chain' and address_normalized=obs.sender
 and verified_at<=obs.confirmed_at and revoked_at is null for share;
 if not found then update authoring.crypto_observations set reason='SENDER_NOT_LINKED' where id=obs.id; return jsonb_build_object('status','REVIEW'); end if;
 select array_agg(id) into ids from (select id from authoring.crypto_deposit_orders o
 where o.auth_user_id=mw.auth_user_id and o.network=obs.network and o.asset_code=obs.asset
 and o.expected_units=obs.units::text and o.created_at<=obs.confirmed_at and o.expires_at>=obs.confirmed_at
 and (case when o.chain='EVM' then lower(o.treasury_address) else o.treasury_address end)=obs.recipient
 and o.created_at >= (select started_at from authoring.crypto_watch_cursors where stream=obs.network) and o.status in ('PENDING','EXPIRED') order by id limit 2 for update) candidates;
 if coalesce(cardinality(ids),0)<>1 or not authoring.wallet_active_user(mw.auth_user_id) then
  update authoring.crypto_observations set reason=case when cardinality(ids)>1 then 'AMBIGUOUS_ORDERS' else 'NO_MATCH' end where id=obs.id;
  return jsonb_build_object('status','REVIEW');
 end if;
 select * into strict ord from authoring.crypto_deposit_orders where id=ids[1];
 perform pg_advisory_xact_lock(hashtextextended('crypto-ledger:'||ord.auth_user_id::text,0));
 insert into authoring.crypto_deposits(order_id,auth_user_id,member_wallet_id,chain,network,currency,tx_hash,
 from_address,to_address,received_units,confirmations,credited_points)
 values(ord.id,ord.auth_user_id,mw.id,ord.chain,obs.network,ord.currency,obs.tx_hash,obs.sender,obs.recipient,
 obs.units::text,obs.confirmations,ord.total_points) returning id into dep;
 select coalesce(sum(delta_points),0)+ord.total_points into balance from authoring.crypto_point_ledger where auth_user_id=ord.auth_user_id;
 insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail,created_at)
 values(ord.auth_user_id,'CRYPTO_DEPOSIT_CREDIT',ord.total_points,balance,'CRYPTO_DEPOSIT',dep,
 jsonb_build_object('orderId',ord.id,'currency',ord.currency,'network',obs.network,'txHash',obs.tx_hash),clock_timestamp());
 perform authoring.crypto_sync_reader_points(ord.auth_user_id,balance);
 update authoring.crypto_deposit_orders set status='CREDITED',credited_at=now() where id=ord.id;
 update authoring.crypto_observations set status='CREDITED',reason='MATCHED',order_id=ord.id where id=obs.id;
 return jsonb_build_object('status','CREDITED');
end $$;

-- Token-only checkpoints predate the native ETH scanner. Admit ETH orders only
-- after the worker has durably scanned a finalized block with native state.
create or replace function authoring.eth_native_watch_ready() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from authoring.crypto_watch_cursors where stream='ETH'
   and jsonb_typeof(position->'nativeState')='array'
   and position->'nativeState'->>2 is not null
   and (position->>'blockTimeMs')::numeric >= extract(epoch from now()-interval '40 minutes')*1000
   and updated_at >= now()-interval '8 minutes')
$$;
create or replace function public.crypto_create_order(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if p_data->>'currency'='ETH' or p_data->>'assetCode'='ETH_ETH' then
  if (p_data->>'currency',p_data->>'assetCode',p_data->>'network',p_data->>'chain',p_data->>'decimals') is distinct from ('ETH','ETH_ETH','ETH','EVM','18') then
   return jsonb_build_object('error','INVALID_CRYPTO_ORDER','status',400);
  end if;
  if not authoring.eth_native_watch_ready() then
   return jsonb_build_object('error','DEPOSIT_TRACKER_DELAYED','status',503);
  end if;
 end if;
 if p_data->>'network' in (select authoring.delayed_wallet_networks()) then
  return jsonb_build_object('error','DEPOSIT_TRACKER_DELAYED','status',503);
 end if;
 return authoring.crypto_create_order_before_health(p_user,p_data);
end $$;
create or replace function public.crypto_member_summary(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select result || case when result ? 'error' then '{}'::jsonb else jsonb_build_object(
  'watchDelayedNetworks',array(select authoring.delayed_wallet_networks()),
  'ethNativeWatchReady',authoring.eth_native_watch_ready()) end
 from (select authoring.crypto_summary_before_health(p_user) result) member
$$;
revoke all on function authoring.eth_native_watch_ready(),authoring.crypto_create_order_before_health(uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.crypto_create_order(uuid,jsonb),public.crypto_member_summary(uuid),public.crypto_watch_observe(jsonb) from public,anon,authenticated;
grant execute on function public.crypto_create_order(uuid,jsonb),public.crypto_member_summary(uuid),public.crypto_watch_observe(jsonb) to service_role;
insert into authoring.migrations(version) values('launch-038') on conflict do nothing;
notify pgrst,'reload schema';
commit;
