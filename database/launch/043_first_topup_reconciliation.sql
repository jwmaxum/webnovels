-- Reconcile the first credited order, including operator-reviewed deposits, without moving funds.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create or replace view authoring.first_crypto_topup_audit as
with first_order as (
 select * from authoring.crypto_deposit_orders
 where status='CREDITED' or credited_at is not null order by credited_at nulls last,id limit 1
), receipts as (
 select d.order_id,d.auth_user_id,d.id,d.network,d.currency,d.tx_hash,d.received_units,d.from_address,d.to_address,
  d.credited_points,'CRYPTO_DEPOSIT' as ref_type,'CRYPTO_DEPOSIT_CREDIT' as entry_type
 from authoring.crypto_deposits d join first_order o on o.id=d.order_id
 union all
 select u.order_id,u.auth_user_id,u.id,u.network,u.currency,u.tx_hash,u.received_units,u.from_address,u.to_address,
  o.total_points,'UNMATCHED_DEPOSIT','ADMIN_UNMATCHED_CREDIT'
 from authoring.crypto_unmatched_deposits u join first_order o on o.id=u.order_id where u.status='RESOLVED_CREDITED'
), totals as (
 select (select count(*) from authoring.crypto_deposit_orders) as orders,
  (select count(*) from authoring.crypto_observations) as observations,
  (select count(*) from authoring.crypto_point_ledger where entry_type in ('CRYPTO_DEPOSIT_CREDIT','ADMIN_UNMATCHED_CREDIT')) as credits
)
select t.*,o.id as order_id,o.asset_code,o.currency,o.krw_amount,o.expected_amount_decimal,o.total_points,
 d.tx_hash,d.received_units,d.from_address,d.to_address,d.ref_type,
 trim_scale(d.received_units::numeric * ('1e-' || o.decimals)::numeric)::text as received_amount_decimal,
 l.points as credited_points,
 coalesce(o.status='CREDITED' and o.credited_at is not null and (select count(*) from receipts)=1
  and d.auth_user_id=o.auth_user_id and d.network=o.network and d.currency=o.currency and d.credited_points=o.total_points
  and (case when o.chain='EVM' then lower(o.treasury_address)=lower(d.to_address) else o.treasury_address=d.to_address end)
  and exists(select from authoring.crypto_observations ob where ob.status='CREDITED' and ob.order_id=o.id
   and ob.network=d.network and ob.asset=o.asset_code and ob.tx_hash=d.tx_hash and ob.units=d.received_units::numeric
   and (case when o.chain='EVM' then lower(ob.recipient)=lower(d.to_address) else ob.recipient=d.to_address end)
   and ob.confirmed_at>=o.created_at and
   ((d.ref_type='CRYPTO_DEPOSIT' and ob.sender=d.from_address and ob.confirmed_at<=o.expires_at and ob.units=o.expected_units::numeric)
    or (d.ref_type='UNMATCHED_DEPOSIT' and ob.reviewer is not null and ob.units>=o.expected_units::numeric)))
  and l.entries=1 and l.checks,false) as ledger_matches
from totals t left join first_order o on true
left join lateral (select * from receipts order by id limit 1) d on true
left join lateral (
 select count(*) as entries,sum(p.delta_points) as points,
 bool_and(p.auth_user_id=o.auth_user_id and p.ref_type=d.ref_type and p.ref_id=d.id and p.entry_type=d.entry_type
  and p.detail->>'orderId'=o.id::text and p.delta_points=o.total_points
  and p.balance_after=(select sum(prev.delta_points) from authoring.crypto_point_ledger prev
   where prev.auth_user_id=p.auth_user_id and (prev.created_at,prev.id)<=(p.created_at,p.id))) as checks
 from authoring.crypto_point_ledger p where
 (p.ref_type=d.ref_type and p.ref_id=d.id) or
 (p.entry_type in ('CRYPTO_DEPOSIT_CREDIT','ADMIN_UNMATCHED_CREDIT') and p.detail->>'orderId'=o.id::text)
) l on true;
revoke all on authoring.first_crypto_topup_audit from public,anon,authenticated,service_role;

create or replace function public.admin_first_crypto_topup_audit(p_admin uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a public.admin_users;
begin
 a:=authoring.stage46_find_admin(p_admin);
 if a.id is null or not authoring.stage46_has_perm(a,'SUPER_ADMIN') then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 return (select jsonb_build_object('status',case when ledger_matches then 'MATCHED'
  when order_id is not null or credits>0 then 'MISMATCH' when observations>0 then 'OBSERVED' else 'WAITING' end,
  'orderId',order_id,'currency',currency,'expectedAmount',expected_amount_decimal,'receivedAmount',received_amount_decimal,
  'expectedPoints',total_points,'creditedPoints',credited_points,'reviewed',ref_type='UNMATCHED_DEPOSIT')
  from authoring.first_crypto_topup_audit);
end $$;
revoke all on function public.admin_first_crypto_topup_audit(uuid) from public,anon,authenticated;
grant execute on function public.admin_first_crypto_topup_audit(uuid) to service_role;
insert into authoring.migrations(version) values('launch-043') on conflict do nothing;
notify pgrst,'reload schema';
commit;
