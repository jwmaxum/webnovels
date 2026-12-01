begin;
create table if not exists authoring.crypto_watch_cursors (
 stream text primary key check(stream in ('ETH','BSC','AVAX_C','TRON','SOLANA')),
 started_at timestamptz not null default now(),
 position jsonb not null,
 updated_at timestamptz not null default now()
);
create table if not exists authoring.crypto_observations (
 id uuid primary key default gen_random_uuid(),
 network text not null, asset text not null, tx_hash text not null,
 sender text, recipient text not null, units numeric(39,0) not null check(units>0),
 confirmed_at timestamptz not null, confirmations integer not null check(confirmations>=1),
 status text not null default 'REVIEW' check(status in ('REVIEW','CREDITED','REJECTED','ALREADY_HANDLED')),
 reason text not null, order_id uuid references authoring.crypto_deposit_orders(id),
 reviewer uuid, note text, created_at timestamptz not null default now(),
 unique(network,tx_hash,asset)
);
create index if not exists crypto_observations_review on authoring.crypto_observations(created_at,id) where status='REVIEW';
create index if not exists crypto_watch_order_lookup on authoring.crypto_deposit_orders(asset_code,expected_units,created_at);
alter table authoring.crypto_watch_cursors enable row level security;
alter table authoring.crypto_observations enable row level security;
revoke all on authoring.crypto_watch_cursors,authoring.crypto_observations from public,anon,authenticated,service_role;

-- Compare-and-swap lets overlapping cron invocations replay a batch without skipping a range.
create or replace function public.crypto_watch_cursor(p_stream text,p_old jsonb default null,p_next jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare pos jsonb; did_apply boolean:=false;
begin
 if p_next is not null and p_old is null then
  insert into authoring.crypto_watch_cursors(stream,position) values(p_stream,p_next) on conflict do nothing;
  did_apply:=found;
 elsif p_next is not null then
  update authoring.crypto_watch_cursors c set position=p_next,updated_at=now()
  where c.stream=p_stream and c.position=p_old;
  did_apply:=found;
 end if;
 select position into pos from authoring.crypto_watch_cursors where stream=p_stream;
 return jsonb_build_object('position',pos,'applied',did_apply);
end $$;

create or replace function public.crypto_watch_observe(p_event jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 obs authoring.crypto_observations; ord authoring.crypto_deposit_orders; mw authoring.member_wallets;
 ids uuid[]; dep uuid; balance integer;
begin
 if coalesce(p_event->>'units','') !~ '^[1-9][0-9]{0,38}$'
 or coalesce(p_event->>'hash','') !~ '^[a-zA-Z0-9]{16,160}$'
 or coalesce(p_event->>'asset','') not in ('USDT_ETH','USDC_ETH','BNB_BSC','USDT_BSC','USDC_BSC','AVAX_AVAX_C','USDT_AVAX_C','USDC_AVAX_C','TRX_TRON','USDT_TRON','SOL_SOLANA','USDT_SOLANA','USDC_SOLANA')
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

create or replace function public.crypto_watch_review(p_admin uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare obs authoring.crypto_observations; ord authoring.crypto_deposit_orders; legacy_id uuid; result jsonb; items jsonb;
begin
 if not exists(select from public.admin_users a join auth.users u on u.id=a.auth_user_id
 where a.auth_user_id=p_admin and a.is_active and a.role::text='SUPER_ADMIN' and u.email_confirmed_at is not null
 and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now())) then
 return jsonb_build_object('error','ADMIN_REQUIRED','status',403); end if;
 if p_data->>'decision' is null then
  select coalesce(jsonb_agg(to_jsonb(r)),'[]') into items from (select id,network,asset,tx_hash as "txHash",
  sender as "fromAddress",units::text as "receivedUnits",confirmed_at as "confirmedAt",reason from authoring.crypto_observations
  where status='REVIEW' order by created_at,id limit 100) r;
  return jsonb_build_object('observations',items);
 end if;
 if coalesce(p_data->>'decision','') not in ('APPROVE','REJECT') or length(trim(coalesce(p_data->>'note',''))) not between 3 and 500
 then return jsonb_build_object('error','INVALID_FIELD','status',400); end if;
 select * into obs from authoring.crypto_observations where id=(p_data->>'observationId')::uuid for update;
 if not found or obs.status<>'REVIEW' then return jsonb_build_object('error','ALREADY_RESOLVED','status',409); end if;
 if p_data->>'decision'='REJECT' then
  update authoring.crypto_observations set status='REJECTED',reviewer=p_admin,note=p_data->>'note' where id=obs.id;
  return jsonb_build_object('status','REJECTED');
 end if;
 perform pg_advisory_xact_lock(hashtextextended('crypto-tx:'||obs.network||':'||lower(obs.tx_hash),0));
 select * into ord from authoring.crypto_deposit_orders where id=(p_data->>'orderId')::uuid for update;
 if not found or ord.status not in ('PENDING','EXPIRED') or ord.network<>obs.network or ord.asset_code<>obs.asset
 or (case when ord.chain='EVM' then lower(ord.treasury_address) else ord.treasury_address end)<>obs.recipient
 or ord.created_at>obs.confirmed_at or ord.expected_units::numeric>obs.units or not authoring.wallet_active_user(ord.auth_user_id)
 or exists(select from authoring.crypto_deposits where network=obs.network and tx_hash=obs.tx_hash)
 or exists(select from authoring.crypto_unmatched_deposits where network=obs.network and tx_hash=obs.tx_hash)
 then return jsonb_build_object('error','ORDER_NOT_ELIGIBLE','status',409); end if;
 insert into authoring.crypto_unmatched_deposits(order_id,auth_user_id,chain,network,currency,tx_hash,from_address,
 to_address,received_units,reason) values(ord.id,ord.auth_user_id,ord.chain,obs.network,ord.currency,obs.tx_hash,
 coalesce(obs.sender,'UNKNOWN_CONFIRMED_SOURCE'),obs.recipient,obs.units::text,obs.reason) returning id into legacy_id;
 result:=public.admin_crypto_unmatched(p_admin,'resolve',jsonb_build_object('unmatchedId',legacy_id,'decision','APPROVE','note',p_data->>'note'));
 if result ? 'error' then raise exception 'REVIEW_RESOLUTION_FAILED'; end if;
 update authoring.crypto_observations set status='CREDITED',order_id=ord.id,reviewer=p_admin,note=p_data->>'note' where id=obs.id;
 return result;
end $$;
revoke all on function public.crypto_watch_cursor(text,jsonb,jsonb),public.crypto_watch_observe(jsonb),public.crypto_watch_review(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crypto_watch_cursor(text,jsonb,jsonb),public.crypto_watch_observe(jsonb),public.crypto_watch_review(uuid,jsonb) to service_role;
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
 return jsonb_build_object('balance',coalesce(v_bal,0),'watchStartedAt',(select coalesce(jsonb_object_agg(stream,started_at),'{}'::jsonb) from authoring.crypto_watch_cursors),'linkedWallets',v_wallets,'recentOrders',v_orders,'recentLedger',v_ledger);
end $$;
revoke all on function public.crypto_member_summary(uuid) from public,anon,authenticated;
grant execute on function public.crypto_member_summary(uuid) to service_role;

-- Both the old hash form and the scanner serialize on the same network transaction.
do $$ begin
 if to_regprocedure('authoring.crypto_verify_before_watch(uuid,jsonb)') is null then
  alter function public.crypto_verify_deposit(uuid,jsonb) set schema authoring;
  alter function authoring.crypto_verify_deposit(uuid,jsonb) rename to crypto_verify_before_watch;
 end if;
end $$;
revoke all on function authoring.crypto_verify_before_watch(uuid,jsonb) from public,anon,authenticated,service_role;
create or replace function public.crypto_verify_deposit(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ord authoring.crypto_deposit_orders; tx text;
begin
 if coalesce(p_data->>'orderId','') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
  select * into ord from authoring.crypto_deposit_orders where id=(p_data->>'orderId')::uuid and auth_user_id=p_user;
  if found then
   tx:=case when ord.network='SOLANA' then trim(p_data->>'txHash') else lower(trim(p_data->>'txHash')) end;
   perform pg_advisory_xact_lock(hashtextextended('crypto-tx:'||ord.network||':'||lower(tx),0));
   if exists(select from authoring.crypto_watch_cursors where stream=ord.network and started_at<=ord.created_at)
   or exists(select from authoring.crypto_observations where network=ord.network and tx_hash=tx and status<>'ALREADY_HANDLED') then
    return jsonb_build_object('error','AUTOMATIC_TRACKING_ACTIVE','status',409);
   end if;
  end if;
 end if;
 return authoring.crypto_verify_before_watch(p_user,p_data);
end $$;
revoke all on function public.crypto_verify_deposit(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crypto_verify_deposit(uuid,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-036') on conflict do nothing;
notify pgrst,'reload schema';
commit;
