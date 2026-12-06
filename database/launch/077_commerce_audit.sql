begin;
set local lock_timeout='5s';
-- One opening per settlement wallet. No client, including service_role, can
-- change it to hide an unexplained difference. Provision before first activity.
create table if not exists authoring.treasury_openings (
 network text not null check(network in ('ETH','AVAX_C','TRON')),
 currency text not null check(currency in ('USDT','USDC') and (network<>'TRON' or currency='USDT')),
 address text not null, atomic numeric(78,0) not null check(atomic>=0),
 height bigint not null check(height>0), observed_at timestamptz not null,
 primary key(network,currency)
);
alter table authoring.treasury_openings enable row level security;
revoke all on authoring.treasury_openings from public,anon,authenticated,service_role;

-- No personal identifiers or manuscript content leave this check.
create or replace function authoring.first_purchase_check() returns jsonb
language sql stable set search_path='' as $$
 with owned as (
   select e.auth_user_id,e.episode_id,e.id,e.bundle_order_id,
    case when e.bundle_order_id is null then e.points_paid else b.paid_points end cost
   from authoring.first_crypto_topup_audit a
   join authoring.crypto_deposit_orders o on o.id=a.order_id and a.ledger_matches
   join authoring.episode_entitlements e on e.auth_user_id=o.auth_user_id and e.granted_at>=o.credited_at
   join public.episodes ep on ep.id=e.episode_id and ep.episode_number=3
   left join authoring.bundle_orders b on b.id=e.bundle_order_id and b.auth_user_id=e.auth_user_id
   where e.grant_type='OWN' and e.revoked_at is null order by e.granted_at,e.id limit 1
 ), checked as (
   select o.cost,
    (select count(*) from authoring.episode_entitlements e where e.auth_user_id=o.auth_user_id
      and e.episode_id=o.episode_id and e.grant_type='OWN' and e.revoked_at is null) grants,
    count(l.id) entries, bool_and(l.auth_user_id=o.auth_user_id and l.entry_type='EPISODE_SPEND'
      and -l.delta_points=o.cost) matches
   from owned o left join authoring.crypto_point_ledger l on l.ref_id=coalesce(o.bundle_order_id,o.id)
    and l.ref_type=case when o.bundle_order_id is null then 'EPISODE_ENTITLEMENT' else 'BUNDLE_ORDER' end
   group by o.auth_user_id,o.episode_id,o.cost
 )
 select coalesce((select jsonb_build_object('status',case when grants=1 and entries=1 and matches then 'MATCHED' else 'MISMATCH' end,
   'grants',grants,'entries',entries,'points',cost) from checked),jsonb_build_object('status','WAITING'))
$$;
revoke all on function authoring.first_purchase_check() from public,anon,authenticated,service_role;

create or replace function public.admin_watch_alerts(p_admin uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if (authoring.admin_queue_actor(p_admin)).role::text is distinct from 'SUPER_ADMIN' then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 return jsonb_build_object('checkedAt',now(),'delayed',array(
   select n from authoring.delayed_wallet_networks() n
   union select 'ETH' where not authoring.eth_native_watch_ready() order by 1));
end $$;
revoke all on function public.admin_watch_alerts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_watch_alerts(uuid) to service_role;

create or replace function authoring.purchase_distribution(start_at timestamptz,end_at timestamptz) returns jsonb
language sql stable set search_path='' set timezone='Asia/Seoul' as $$
 -- A bundle is one payment. Never sum its rounded episode allocations.
 with sales as (
   select 'EPISODE_ENTITLEMENT' kind,id,auth_user_id,work_id,points_paid points,granted_at at_time
   from authoring.episode_entitlements where revoked_at is null and source_type in ('SINGLE','UPGRADE_OWN') and points_paid>0
    and granted_at>=start_at and granted_at<end_at
   union all
   select 'BUNDLE_ORDER',id,auth_user_id,work_id,paid_points,created_at from authoring.bundle_orders
    where created_at>=start_at and created_at<end_at
 ), matched as (
   select s.*,to_char(s.at_time,'YYYY-MM') ym,w.author_id,l.entries,l.debit,
    (l.entries=1 and l.correct and w.author_id is not null) ok
   from sales s left join public.works w on w.id=s.work_id
   cross join lateral (
    select count(*) entries,coalesce(-sum(delta_points),0) debit,
     bool_and(auth_user_id=s.auth_user_id and -delta_points=s.points) correct
    from authoring.crypto_point_ledger where entry_type='EPISODE_SPEND' and ref_type=s.kind and ref_id=s.id
   ) l
 ), totals as (
   select ym,author_id,count(*) purchases,sum(points) gross,sum(debit) debit,count(*) filter(where ok is not true) issues
   from matched group by ym,author_id
 ), allocations as (
   select t.*,a.pen_name,s.status,s.gross_points,s.gross_krw,
    case when s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then s.author_share_bps else 7500 end bps
   from totals t left join public.authors a on a.id=t.author_id
   left join authoring.settlement_statements s on s.author_id=t.author_id and s.period_ym=t.ym
 ), checked as (
   select *,floor(gross*bps::numeric/10000) earned from allocations
 )
 select jsonb_build_object(
   'orphanDebits',(select count(*) from authoring.crypto_point_ledger l where l.entry_type='EPISODE_SPEND'
     and l.created_at>=start_at and l.created_at<end_at
     and not exists(select from sales s where s.kind=l.ref_type and s.id=l.ref_id)),
   'authors',coalesce((select jsonb_agg(jsonb_build_object('month',ym,'author',pen_name,'authorId',author_id::text,
     'orders',purchases,'issues',issues,'sales',gross::text,'debit',debit::text,'bps',bps,'earned',earned::text,
     'platform',(gross-earned)::text,'status',case when issues>0 or pen_name is null then 'MISMATCH'
       when status in ('PAYOUT_REQUESTED','APPROVED','PAID') then
         case when gross_points=gross and gross_krw=earned then 'MATCHED' else 'MISMATCH' end
       else 'ESTIMATED' end) order by ym desc,author_id) from checked),'[]')
 );
$$;
revoke all on function authoring.purchase_distribution(timestamptz,timestamptz) from public,anon,authenticated,service_role;

create or replace function public.admin_commerce_audit(p_admin uuid,p_from text,p_to text) returns jsonb
language plpgsql stable security definer set search_path='' set timezone='Asia/Seoul' as $$
declare base jsonb; start_at timestamptz; end_at timestamptz; spend jsonb; assets jsonb;
begin
 base:=public.admin_finance_operations(p_admin,p_from,p_to);
 if base is null or base ? 'error' then return base;end if;
 start_at:=(p_from||'-01')::date;end_at:=(p_to||'-01')::date+interval '1 month';
 spend:=authoring.purchase_distribution(start_at,end_at);
 -- Count confirmed receipts, including unallocated deposits. They are assets,
 -- but must not be reported as revenue or silently turned into points.
 select coalesce(jsonb_agg(jsonb_build_object('network',b.network,'currency',b.currency,'address',b.address,
   'opening',b.atomic::text,'openedAt',b.observed_at,'height',b.height::text,
   'received',i.received::text,'review',i.review,'paid',p.paid::text,'unproven',p.unproven,
   'lastBlock',p.last_block::text,'payments',p.payments)),'[]') into assets
 from authoring.treasury_openings b
 cross join lateral (
   select coalesce(sum(units),0) received,count(*) filter(where status='REVIEW') review
   from authoring.crypto_observations where network=b.network and asset=b.currency||'_'||b.network
    and created_at>=b.observed_at and (case when b.network='TRON' then recipient=b.address else lower(recipient)=lower(b.address) end)
 ) i
 cross join lateral (
   select count(*) payments,count(*) filter(where (stablecoin_transfer->>'amountAtomic' ~ '^[1-9][0-9]*$'
     and stablecoin_transfer->>'blockNumber' ~ '^[1-9][0-9]*$'
     and stablecoin_transfer->>'network'=b.network and stablecoin_transfer->>'txHash'=payout_ref
     and stablecoin_quote->>'network'=b.network and stablecoin_quote->>'currency'=b.currency
     and stablecoin_transfer->>'logIndex' ~ '^(0|[1-9][0-9]*)$'
     and (case when b.network='TRON' then stablecoin_transfer->>'recipient'=stablecoin_quote->>'recipient'
          and stablecoin_transfer->>'tokenContract'=stablecoin_quote->>'tokenContract'
       else lower(stablecoin_transfer->>'recipient')=lower(stablecoin_quote->>'recipient')
          and lower(stablecoin_transfer->>'tokenContract')=lower(stablecoin_quote->>'tokenContract') end)
     and stablecoin_transfer->>'amountAtomic'=stablecoin_quote->>'amountAtomic') is not true) unproven,
     coalesce(sum(case when stablecoin_transfer->>'amountAtomic' ~ '^[1-9][0-9]*$' then (stablecoin_transfer->>'amountAtomic')::numeric end),0) paid,
     max(case when stablecoin_transfer->>'blockNumber' ~ '^[1-9][0-9]*$' then (stablecoin_transfer->>'blockNumber')::numeric end) last_block
   from authoring.settlement_statements where payout_network=b.network and payout_currency=b.currency
    and payout_method='CRYPTO_WALLET' and status='PAID' and paid_at>=b.observed_at
 ) p;
 return base||jsonb_build_object('firstDeposit',public.admin_first_crypto_topup_audit(p_admin),
   'third',authoring.first_purchase_check(),'spend',spend,'assets',assets);
end $$;
revoke all on function public.admin_commerce_audit(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_commerce_audit(uuid,text,text) to service_role;
insert into authoring.migrations(version) values('launch-077') on conflict do nothing;
notify pgrst,'reload schema';
commit;
