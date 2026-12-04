begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-069') then raise exception 'Reviewed launch-069 required';end if;
end $$;

-- The collection is derived from the same grants as the reader. Never mint a
-- blanket entitlement that could accidentally unlock future episodes.
create or replace function public.reader_collection(p_user uuid,p_work bigint,p_before bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_user is null and p_work is null then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_user is not null and not authoring.wallet_active_user(p_user) then
  return '{"error":"ACCOUNT_INACTIVE","status":403}';
 end if;
 with candidates as (
  select w.id,w.title,w.content_type,(coalesce(w.is_completed,false) or w.status::text='COMPLETED') finished
  from public.works w
  where ((p_work is not null and w.id=p_work) or (p_work is null and (p_before is null or w.id<p_before)
   and exists(select 1 from authoring.episode_entitlements g where g.auth_user_id=p_user and g.work_id=w.id
     and g.grant_type='OWN' and g.revoked_at is null)))
   and authoring.stage8_visible(w.id)
   and (not authoring.stage41_is_adult_work(w.rating::text,to_jsonb(w.genre)) or authoring.stage41_adult_ok(p_user))
 ), items as (
  select w.*,e.episode_number n,authoring.stage41_active_grant(p_user,e.id)->>'grantType' kind
  from candidates w join public.episodes e on e.work_id=w.id
  join authoring.publication_heads h on h.episode_id=e.id
  where e.episode_number>2 and authoring.stage8_visible(w.id,e.id)
 ), grouped as (
  select id,title,content_type,finished,count(*) paid,count(*) filter(where kind='OWN') owned,
   min(n) filter(where kind='OWN') first_owned,
   case when p_work is not null then jsonb_object_agg(n::text,kind) filter(where kind is not null) end grants
  from items group by id,title,content_type,finished
  having p_work is not null or bool_or(kind='OWN')
  order by id desc limit 21
 ), page as (select * from grouped order by id desc limit 20)
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object(
   'id',id::text,'title',title,'type',content_type,'paid',paid,'owned',owned,'firstOwned',first_owned,
   'complete',finished and paid>0 and owned=paid,'grants',coalesce(grants,'{}'::jsonb)
  ) order by id desc),'[]'::jsonb),
  'next',case when (select count(*) from grouped)>20 then min(id)::text end,
  'policy',authoring.stage41_policy(p_work)) into result from page;
 return result;
end $$;
revoke all on function public.reader_collection(uuid,bigint,bigint) from public,anon,authenticated,service_role;
grant execute on function public.reader_collection(uuid,bigint,bigint) to service_role;

-- A scheduled price takes effect at the database clock, including during worker downtime.
alter table authoring.episode_rates add column if not exists starts_at timestamptz,
 add column if not exists cancelled_at timestamptz,add column if not exists cancelled_by uuid;

create or replace function authoring.stage41_policy(p_work_id bigint)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('freeEpisodeCount',2,'ownPricePoints',points,'globalPrice',true,
  'rentalPricePoints',0,'rentalDurationHours',0,'bundle5DiscountBps',0,'bundle10DiscountBps',0,'bundleAllDiscountBps',0,
  'upcoming',(select jsonb_build_object('points',points,'at',starts_at) from authoring.episode_rates
   where cancelled_at is null and starts_at>statement_timestamp() order by revision desc limit 1))
 from authoring.episode_rates where cancelled_at is null and (starts_at is null or starts_at<=statement_timestamp())
 order by revision desc limit 1
$$;

create or replace function public.admin_rate_plan(p_admin uuid,p_points integer,p_revision bigint,p_at timestamptz,p_cancel boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rev bigint; active authoring.episode_rates; upcoming jsonb;
begin
 if (authoring.admin_queue_actor(p_admin)).role::text is distinct from 'SUPER_ADMIN' then
  return '{"error":"ADMIN_FORBIDDEN","status":403}';
 end if;
 if p_points is not null or p_cancel then
  perform pg_advisory_xact_lock(69001,1);
  select max(revision) into rev from authoring.episode_rates;
  if rev is distinct from p_revision then return '{"error":"PRICE_CHANGED","status":409}';end if;
  if p_cancel then
   update authoring.episode_rates set cancelled_at=clock_timestamp(),cancelled_by=p_admin
    where revision=rev and starts_at>clock_timestamp() and cancelled_at is null;
   if not found then return '{"error":"PRICE_CHANGED","status":409}';end if;
   insert into authoring.episode_rates(points,changed_by)
    select points,p_admin from authoring.episode_rates where cancelled_at is null order by revision desc limit 1;
  else
   if p_points not between 1 and 10000 or (p_at is not null and (not isfinite(p_at) or p_at<=clock_timestamp())) then
    return '{"error":"INVALID_PRICE","status":400}';
   end if;
   if exists(select from authoring.episode_rates where cancelled_at is null and starts_at>clock_timestamp()) then
    return '{"error":"SCHEDULE_EXISTS","status":409}';
   end if;
   insert into authoring.episode_rates(points,changed_by,starts_at) values(p_points,p_admin,p_at);
  end if;
 end if;
 select * into strict active from authoring.episode_rates where cancelled_at is null
  and (starts_at is null or starts_at<=statement_timestamp()) order by revision desc limit 1;
 upcoming:=authoring.stage41_policy(null)->'upcoming';
 return jsonb_build_object('points',active.points,'revision',(select max(revision)::text from authoring.episode_rates),
  'changedAt',coalesce(active.starts_at,active.changed_at),'upcoming',upcoming,
  'history',(select jsonb_agg(jsonb_build_object('points',points,'at',coalesce(starts_at,changed_at),'cancelled',cancelled_at is not null) order by revision desc)
   from (select * from authoring.episode_rates order by revision desc limit 10) h));
end $$;
revoke all on function public.admin_rate_plan(uuid,integer,bigint,timestamptz,boolean) from public,anon,authenticated,service_role;
grant execute on function public.admin_rate_plan(uuid,integer,bigint,timestamptz,boolean) to service_role;
create or replace function public.admin_episode_rate(p_admin uuid,p_points integer,p_revision bigint)
returns jsonb language sql security definer set search_path='' as $$
 select public.admin_rate_plan(p_admin,p_points,p_revision,null,false)
$$;

create or replace function public.author_wallet_income(p_user uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' set timezone='Asia/Seoul' as $$
declare a bigint; ym text:=p_data->>'periodYm'; start_at timestamptz; result jsonb; args jsonb;
 q authoring.wallet_payout_previews; s authoring.settlement_statements; share integer:=7500; snap jsonb;
begin
 if not authoring.stage45_active_user(p_user) then return '{"error":"ACCOUNT_INACTIVE","status":403}';end if;
 select id into a from public.authors where auth_user_id=p_user and status::text='APPROVED';
 if a is null then return '{"error":"AUTHOR_REQUIRED","status":403}';end if;
 if p_action='income' then
  if coalesce(ym,'') !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then return '{"error":"INVALID_STATEMENT_PERIOD","status":400}';end if;
  start_at:=(ym||'-01')::timestamptz;
  select * into s from authoring.settlement_statements where author_id=a and period_ym=ym;
  if s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then share:=s.author_share_bps;end if;
  -- Allocate remaining whole points by largest fractional share so the sum equals the monthly floor.
  with sales as (
   select e.work_id,e.points_paid points from authoring.episode_entitlements e join public.works w on w.id=e.work_id
    where w.author_id=a and e.revoked_at is null and e.source_type in ('SINGLE','UPGRADE_OWN')
     and e.granted_at>=start_at and e.granted_at<start_at+interval '1 month'
   union all
   select b.work_id,b.paid_points from authoring.bundle_orders b join public.works w on w.id=b.work_id
    where w.author_id=a and b.created_at>=start_at and b.created_at<start_at+interval '1 month'
  ), totals as (
   select w.id,w.title,coalesce(sum(points),0)::numeric gross from public.works w left join sales on work_id=w.id
    where w.author_id=a group by w.id,w.title
  ), split as (
   select *,floor(gross*share/10000) base,mod(gross*share,10000) fraction from totals
  ), amounts as (
   select *,base+case when row_number() over(order by fraction desc,id)<=floor(sum(fraction) over()/10000) then 1 else 0 end earned from split
  )
  select jsonb_build_object('periodYm',ym,'shareBps',share,'grossPoints',coalesce(sum(gross),0)::text,
   'authorPoints',coalesce(sum(earned),0)::text,'works',coalesce(jsonb_agg(jsonb_build_object(
    'id',id::text,'title',title,'grossPoints',gross::text,'authorPoints',earned::text) order by gross desc,id),'[]'))
   into result from amounts;
  -- Sales counts include one unit for each episode actually covered by a bundle.
  with sales as (
   select e.work_id,e.episode_id,to_char(e.granted_at,'YYYY-MM') period,e.points_paid::bigint points
   from authoring.episode_entitlements e join public.works w on w.id=e.work_id
   where w.author_id=a and e.revoked_at is null and e.source_type in ('SINGLE','UPGRADE_OWN') and e.points_paid>0
   union all
   select b.work_id,item.id,to_char(b.created_at,'YYYY-MM'),
    b.paid_points/cardinality(b.episode_ids)+case when item.ord<=mod(b.paid_points,cardinality(b.episode_ids)) then 1 else 0 end
   from authoring.bundle_orders b join public.works w on w.id=b.work_id
   cross join lateral unnest(b.episode_ids) with ordinality item(id,ord)
   where w.author_id=a and b.paid_points>0
  ), monthly as (
   select period,sum(points) gross from sales group by period
  ), earned as (
   select m.period,floor(m.gross*(case when st.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then st.author_share_bps else 7500 end)/10000) amount
   from monthly m left join authoring.settlement_statements st on st.author_id=a and st.period_ym=m.period
  ), episodes as (
   select x.work_id::text as "workId",e.episode_number as number,e.title,count(*) units,sum(x.points)::text points
   from sales x left join public.episodes e on e.id=x.episode_id
   where x.period=ym group by x.work_id,x.episode_id,e.episode_number,e.title
  ), estimate as (
   select tax.net_payable_krw net,
    exists(select from authoring.member_wallets mw where mw.id=p.payout_wallet_id and mw.auth_user_id=p_user
     and p.payout_method='CRYPTO_WALLET' and authoring.stablecoin_contract(p.payout_network,p.payout_currency) is not null
     and authoring.stablecoin_wallet_matches(mw,p.payout_network,mw.address_display)) ready
   from (select 1) seed left join authoring.settlement_tax_profiles p on p.author_id=a
   cross join lateral authoring.stage45_compute_tax(greatest(0,coalesce((select amount from earned where period=ym),0)
    +coalesce((select sum(delta_krw) from authoring.settlement_reconciliations where author_id=a and period_ym=ym),0))::bigint,
    coalesce(p.tax_entity_type,'INDIVIDUAL')) tax
  )
  select result||jsonb_build_object(
    'lifetimePoints',coalesce((select sum(amount) from earned),0)::text,
    'episodes',coalesce((select jsonb_agg(episodes order by "workId",number) from episodes),'[]'),
    'requestableKrw',case when start_at+interval '1 month'<=now() and (s.status is null or s.status in ('ISSUED','CANCELLED'))
      and ready and net>=10000 then net::text else '0' end)
   into result from estimate;
  return result;
 end if;
 if coalesce(p_action,'') not in ('quote','confirm') then return '{"error":"INVALID_PAYOUT_STATE","status":400}';end if;
 perform authoring.stage45_lock_author(a);
 if p_action='confirm' then
  select * into q from authoring.wallet_payout_previews where id::text=p_data->>'quoteId' and user_id=p_user for update;
  if not found or q.statement_id::text is distinct from p_data->>'statementId' then return '{"error":"QUOTE_CHANGED","status":409}';end if;
  args:=q.request_data;
 else
  args:=p_data;
 end if;
 select * into s from authoring.settlement_statements where author_id=a and id::text=args->>'statementId' for update;
 if not found then return '{"error":"STATEMENT_NOT_FOUND","status":404}';end if;
 if q.confirmed_at is not null then
  if s.stablecoin_quote=q.snapshot->'stablecoin' and s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then
   return jsonb_build_object('statement',authoring.stage45_statement_json(s),'replayed',true);
  end if;
  return '{"error":"QUOTE_CHANGED","status":409}';
 end if;
 if s.status not in ('ISSUED','CANCELLED') or s.payout_method<>'CRYPTO_WALLET' then return '{"error":"PAYOUT_REISSUE_REQUIRED","status":409}';end if;
 if p_action='confirm' and q.expires_at<=clock_timestamp() then return '{"error":"QUOTE_EXPIRED","status":409}';end if;
 if p_action='quote' then
  -- Refresh an editable statement first, including late sales and changes to the registered wallet.
  result:=public.stage45_generate_statement(p_user,s.period_ym,s.idempotency_key);
  if result?'error' then return result;end if;
  -- Rehearse the exact wallet, tax, minimum and price checks. Roll back the request
  -- and audit write together. The local result survives the PL/pgSQL subtransaction.
  begin
   result:=public.stage45_payout_workflow(p_user,'request',args);
   raise exception using errcode='P6501';
  exception when sqlstate 'P6501' then null;
  end;
 else
  result:=public.stage45_payout_workflow(p_user,'request',args);
 end if;
 if result?'error' then return result;end if;
 snap:=result->'statement';
 if snap->>'status' is distinct from 'PAYOUT_REQUESTED' or snap#>>'{stablecoin,amountAtomic}' is null then raise exception 'Invalid payout snapshot';end if;
 -- Request timestamps may change. All financial fields and the exact recipient must match.
 snap:=jsonb_build_object('stablecoin',snap->'stablecoin','grossPoints',snap->'grossPoints','grossKrw',snap->'grossKrw',
  'share',snap->'authorShareBps','tax',snap->'taxEntityType','income',snap->'incomeTaxKrw','local',snap->'localTaxKrw','vat',snap->'vatKrw');
 if p_action='quote' then
  delete from authoring.wallet_payout_previews where expires_at<now()-interval '1 day' or
   (user_id=p_user and statement_id=s.id and confirmed_at is null);
  insert into authoring.wallet_payout_previews(user_id,statement_id,request_data,snapshot,expires_at)
   values(p_user,s.id,args,snap,(args->>'quotedAt')::timestamptz+interval '5 minutes') returning * into q;
  return jsonb_build_object('quoteId',q.id,'expiresAt',q.expires_at,'stablecoin',snap->'stablecoin','statementId',s.id,'breakdown',snap-'stablecoin');
 end if;
 if snap is distinct from q.snapshot or q.expires_at<=clock_timestamp() then raise exception using errcode='P6502';end if;
 update authoring.wallet_payout_previews set confirmed_at=now() where id=q.id;
 return result;
exception when sqlstate 'P6502' then
 -- A different wallet, amount or expired preview must never leave a submitted request.
 return '{"error":"QUOTE_CHANGED","status":409}';
end $$;
revoke all on function public.author_wallet_income(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.author_wallet_income(uuid,text,jsonb) to service_role;
insert into authoring.migrations(version) values('launch-070') on conflict do nothing;
notify pgrst,'reload schema';
commit;
