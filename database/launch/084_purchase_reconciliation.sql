begin;
set local lock_timeout='5s';
-- Read-only reporting. Existing finalized rates remain authoritative.
-- admin_commerce_audit performs the finance permission check before calling this helper.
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
 ), statements as (
   select * from authoring.settlement_statements
   where status in ('PAYOUT_REQUESTED','APPROVED','PAID')
    and period_ym>=to_char(start_at,'YYYY-MM') and period_ym<to_char(end_at,'YYYY-MM')
 ), allocations as (
   -- Include finalized statements even when their underlying purchases are absent.
   select coalesce(t.ym,s.period_ym) ym,coalesce(t.author_id,s.author_id) author_id,
    coalesce(t.purchases,0) purchases,coalesce(t.gross,0) gross,coalesce(t.debit,0) debit,
    coalesce(t.issues,0) issues,t.ym is null missing_sales,a.pen_name,s.status,s.gross_points,s.gross_krw,
    s.net_payable_krw,coalesce(s.author_share_bps,7500) bps
   from totals t full join statements s on s.author_id=t.author_id and s.period_ym=t.ym
   left join public.authors a on a.id=coalesce(t.author_id,s.author_id)
 ), checked as (
   select *,floor(gross*bps::numeric/10000) earned from allocations
 )
 select jsonb_build_object(
   'orphanDebits',(select count(*) from authoring.crypto_point_ledger l where l.entry_type='EPISODE_SPEND'
     and l.created_at>=start_at and l.created_at<end_at
     and not exists(select from sales s where s.kind=l.ref_type and s.id=l.ref_id)),
   'authors',coalesce((select jsonb_agg(jsonb_build_object('month',ym,'author',pen_name,'authorId',author_id::text,
     'orders',purchases,'issues',issues,'sales',gross::text,'debit',debit::text,'bps',bps,'earned',earned::text,
     'statementStatus',status,'statementSales',gross_points::text,'statementEarned',gross_krw::text,
     'difference',(gross_krw-earned)::text,'net',net_payable_krw::text,
     'paid',case when status='PAID' then net_payable_krw::text else null end,
     'missingSales',missing_sales,'standardShare',bps=7500,
     'platform',(gross-earned)::text,'status',case when missing_sales or issues>0 or pen_name is null then 'MISMATCH'
       when status in ('PAYOUT_REQUESTED','APPROVED','PAID') then
         case when gross_points=gross and gross_krw=earned then 'MATCHED' else 'MISMATCH' end
       else 'ESTIMATED' end) order by ym desc,author_id) from checked),'[]')
 );
$$;
revoke all on function authoring.purchase_distribution(timestamptz,timestamptz) from public,anon,authenticated,service_role;

commit;
