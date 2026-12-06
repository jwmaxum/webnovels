begin;
-- Orders must also pause if a supported stream has no usable checkpoint.
create or replace function authoring.delayed_wallet_networks() returns setof text
language sql stable security definer set search_path='' as $$
 select n.network from (values ('ETH'),('BSC'),('AVAX_C'),('TRON'),('SOLANA')) n(network)
 left join authoring.crypto_watch_cursors c on c.stream=n.network
 where c.updated_at is null or c.updated_at < now()-interval '8 minutes'
 or coalesce((c.position->>'ms')::numeric,(c.position->>'blockTimeMs')::numeric,0) <
 extract(epoch from now()-case when n.network='ETH' then interval '40 minutes' else interval '15 minutes' end)*1000
$$;
revoke all on function authoring.delayed_wallet_networks() from public,anon,authenticated,service_role;

-- Preserve the existing allocation and reconciliation rules. Cash is grouped
-- by the date payment was recorded, independently of the earnings period.
create or replace function public.admin_finance_operations(p_admin uuid,p_from text,p_to text)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='Asia/Seoul' as $$
declare base jsonb; extra jsonb;
begin
 base:=public.admin_finance_report(p_admin,p_from,p_to);
 if base is null or base ? 'error' then return base; end if;
 with payments as (
   select to_char(paid_at,'YYYY-MM') as month,net_payable_krw net,payout_network network,
          payout_currency currency,stablecoin_transfer proof,payout_method method
   from authoring.settlement_statements
   where status='PAID' and paid_at >= (p_from||'-01')::date
     and paid_at < (p_to||'-01')::date+interval '1 month'
 ), assets as (
   select month,network,currency,count(*) payments,sum(net)::text net,
     case when bool_and(coalesce(proof->>'amountAtomic','') ~ '^[1-9][0-9]*$')
          then sum((proof->>'amountAtomic')::numeric)::text end atomic
   from payments where method='CRYPTO_WALLET' group by month,network,currency
 ), obligations as (
   select payout_network network,payout_currency currency,status,count(*) requests,
     case when bool_and(coalesce(stablecoin_quote->>'amountAtomic','') ~ '^[1-9][0-9]*$')
          then sum((stablecoin_quote->>'amountAtomic')::numeric)::text end atomic
   from authoring.settlement_statements where status in ('PAYOUT_REQUESTED','APPROVED')
     and payout_method='CRYPTO_WALLET' group by payout_network,payout_currency,status
 ), watches as (
   select n.network,c.updated_at as updated,
     to_timestamp(coalesce(c.position->>'ms',c.position->>'blockTimeMs')::numeric/1000) as scanned,
     c.stream is not null and n.network not in (select authoring.delayed_wallet_networks())
       and (n.network<>'ETH' or authoring.eth_native_watch_ready()) as healthy
   from (values ('ETH'),('AVAX_C'),('TRON'),('BSC'),('SOLANA')) n(network)
   left join authoring.crypto_watch_cursors c on c.stream=n.network
 )
 select jsonb_build_object(
   'cash',coalesce((select jsonb_agg(r order by month desc) from
     (select month,count(*) payments,sum(net)::text net from payments group by month) r),'[]'),
   'paidAssets',coalesce((select jsonb_agg(a order by month desc,network,currency) from assets a),'[]'),
   'obligations',coalesce((select jsonb_agg(o) from obligations o),'[]'),
   'watch', (select jsonb_agg(w order by network) from watches w)
 ) into extra;
 return base||extra;
end $$;
revoke all on function public.admin_finance_operations(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_finance_operations(uuid,text,text) to service_role;
insert into authoring.migrations(version) values('launch-075') on conflict do nothing;
notify pgrst,'reload schema';
commit;
