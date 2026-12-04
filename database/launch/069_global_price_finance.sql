begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-068') then raise exception 'Reviewed launch-068 required';end if;
end $$;

-- Append-only price history. A shared transaction lock orders purchases against price changes.
create table if not exists authoring.episode_rates(
 revision bigint generated always as identity primary key,
 points integer not null check(points between 1 and 10000),
 changed_by uuid, changed_at timestamptz not null default clock_timestamp()
);
alter table authoring.episode_rates enable row level security;
revoke all on authoring.episode_rates from public,anon,authenticated,service_role;
revoke all on sequence authoring.episode_rates_revision_seq from public,anon,authenticated,service_role;
insert into authoring.episode_rates(points) select 100 where not exists(select from authoring.episode_rates);

create or replace function public.admin_episode_rate(p_admin uuid,p_points integer,p_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r authoring.episode_rates;
begin
 if (authoring.admin_queue_actor(p_admin)).role::text is distinct from 'SUPER_ADMIN' then
  return '{"error":"ADMIN_FORBIDDEN","status":403}';
 end if;
 if p_points is not null then
  if p_points not between 1 and 10000 then return '{"error":"INVALID_PRICE","status":400}';end if;
  perform pg_advisory_xact_lock(69001,1);
 end if;
 select * into strict r from authoring.episode_rates order by revision desc limit 1;
 if p_points is not null then
  if r.revision is distinct from p_revision then return '{"error":"PRICE_CHANGED","status":409}';end if;
  if r.points<>p_points then
   insert into authoring.episode_rates(points,changed_by) values(p_points,p_admin) returning * into r;
  end if;
 end if;
 return jsonb_build_object('points',r.points,'revision',r.revision::text,'changedAt',r.changed_at,
  'history',(select jsonb_agg(jsonb_build_object('points',points,'at',changed_at) order by revision desc)
   from (select * from authoring.episode_rates order by revision desc limit 10) h));
end $$;
revoke all on function public.admin_episode_rate(uuid,integer,bigint) from public,anon,authenticated,service_role;
grant execute on function public.admin_episode_rate(uuid,integer,bigint) to service_role;

create or replace function authoring.stage41_policy(p_work_id bigint)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('freeEpisodeCount',2,'ownPricePoints',points,'globalPrice',true,
  'rentalPricePoints',0,'rentalDurationHours',0,'bundle5DiscountBps',0,'bundle10DiscountBps',0,'bundleAllDiscountBps',0)
 from authoring.episode_rates order by revision desc limit 1
$$;
revoke all on function authoring.stage41_policy(bigint) from public,anon,authenticated,service_role;

create or replace function public.stage41_set_work_pricing(p_actor uuid,p_work_id bigint,p_data jsonb)
returns jsonb language sql set search_path='' as $$
 select '{"error":"GLOBAL_PRICE_ONLY","status":409}'::jsonb
$$;

create or replace function authoring.stage41_quote_internal(p_user uuid,p_work_id bigint,p_episode_id bigint,p_episode_number integer default null)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 v_work_id bigint; v_work_title text; v_work_type text; v_work_rating text; v_work_genre jsonb; v_author_id bigint;
 v_ep_id bigint; v_ep_num integer; v_ep_title text; v_ep_free boolean; v_ep_policy text; v_version_id uuid;
 v_pol jsonb; v_free_count integer; v_own_price integer; v_rental_price integer; v_rental_hours integer;
 v_is_adult boolean; v_is_free boolean; v_is_author boolean:=false;
 v_grant jsonb; v_rental_credit integer:=0; v_own_final integer;
 v_bal integer:=0; v_auth_ok boolean:=false;
 v_bundles jsonb:='[]'::jsonb;
 v_kind text; v_limit integer;
 v_ep_ids bigint[]; v_excl_ids bigint[]; v_total_in_window integer;
 v_final_pts integer;
begin
 select e.id,e.work_id,e.episode_number,coalesce(v.title,e.title),e.is_free,e.access_policy,h.version_id,
  w.title,w.content_type::text,w.rating::text,to_jsonb(w.genre),w.author_id
 into v_ep_id,v_work_id,v_ep_num,v_ep_title,v_ep_free,v_ep_policy,v_version_id,
  v_work_title,v_work_type,v_work_rating,v_work_genre,v_author_id
 from public.episodes e
 join public.works w on w.id=e.work_id
 join authoring.publication_heads h on h.episode_id=e.id
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
 where ((p_episode_id is not null and e.id=p_episode_id and (p_work_id is null or e.work_id=p_work_id))
   or (p_episode_id is null and p_work_id is not null and p_episode_number is not null and e.work_id=p_work_id and e.episode_number=p_episode_number))
  and authoring.stage8_visible(w.id,e.id);
 if not found then
  return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404);
 end if;

 v_is_adult:=authoring.stage41_is_adult_work(v_work_rating,v_work_genre);
 if v_is_adult and not authoring.stage41_adult_ok(p_user) then
  return jsonb_build_object('error','ADULT_VERIFICATION_REQUIRED','status',403);
 end if;

 v_pol:=authoring.stage41_policy(v_work_id);
 v_free_count:=(v_pol->>'freeEpisodeCount')::integer;
 v_own_price:=(v_pol->>'ownPricePoints')::integer;
 v_rental_price:=(v_pol->>'rentalPricePoints')::integer;
 v_rental_hours:=(v_pol->>'rentalDurationHours')::integer;

 if p_user is not null and authoring.wallet_active_user(p_user) then
  v_auth_ok:=true;
  select coalesce(l.balance_after,0) into v_bal from authoring.crypto_point_ledger l
  where l.auth_user_id=p_user order by l.created_at desc,l.id desc limit 1;
  v_bal:=coalesce(v_bal,0);
  v_is_author:=exists(select 1 from public.authors a where a.id=v_author_id and a.auth_user_id=p_user and a.status::text='APPROVED');
 end if;

 v_is_free:=authoring.stage41_episode_is_free(v_ep_free,v_ep_policy,v_ep_num,v_free_count);
 v_grant:=case when v_auth_ok then authoring.stage41_active_grant(p_user,v_ep_id) else null end;


 v_own_final:=case when v_is_free or v_grant is not null or v_is_author then 0 else v_own_price end;
 if not v_is_author then
 for v_kind,v_limit in select * from (values ('BUNDLE_5',5),('BUNDLE_10',10),('BUNDLE_ALL',1000000)) k loop
   with paid_pool as (
    select e2.id,e2.episode_number,
     (authoring.stage41_active_grant(case when v_auth_ok then p_user else null end,e2.id)) as gr
    from public.episodes e2
    join authoring.publication_heads h2 on h2.episode_id=e2.id
    where e2.work_id=v_work_id and authoring.stage8_visible(v_work_id,e2.id)
     and not authoring.stage41_episode_is_free(e2.is_free,e2.access_policy::text,e2.episode_number,v_free_count)
     and (v_kind='BUNDLE_ALL' or e2.episode_number>=v_ep_num)
    order by e2.episode_number asc,e2.id asc
    limit v_limit
   ),

   available as (select id,episode_number,gr is not null as excluded from paid_pool)
   select count(*),coalesce(array_agg(id order by episode_number,id) filter(where not excluded),'{}'),
    coalesce(array_agg(id order by episode_number,id) filter(where excluded),'{}')
   into v_total_in_window,v_ep_ids,v_excl_ids from available;
   v_final_pts:=cardinality(v_ep_ids)*v_own_price;
   v_bundles:=v_bundles||jsonb_build_array(jsonb_build_object(
    'kind',v_kind,'grantType','OWN','discountBps',0,'discountPercent',0,
    'windowCount',v_total_in_window,'episodeCount',cardinality(v_ep_ids),'excludedCount',cardinality(v_excl_ids),
    'episodeIds',to_jsonb(v_ep_ids),'excludedEpisodeIds',to_jsonb(v_excl_ids),
    'listPoints',v_final_pts,'rentalCreditPoints',0,'discountPoints',0,'finalPoints',v_final_pts));
 end loop;
 end if;
 return jsonb_build_object(
  'workId',v_work_id::text,
  'workTitle',v_work_title,
  'contentType',v_work_type,
  'episodeId',v_ep_id::text,
  'episodeNumber',v_ep_num,
  'episodeTitle',v_ep_title,
  'versionId',v_version_id,
  'authRequired',not v_auth_ok,
  'balance',v_bal,
  'freeEpisode',v_is_free,
  'authorOwned',v_is_author,
  'accessGranted',v_auth_ok and (v_is_free or v_is_author or v_grant is not null),
  'activeGrant',v_grant,
  'policy',v_pol,
  'rental',jsonb_build_object(
   'eligible',false,
   'pricePoints',case when v_is_free then 0 else v_rental_price end,
   'durationHours',v_rental_hours
  ),
  'own',jsonb_build_object(
   'eligible',v_own_final>0,
   'pricePoints',case when v_is_free then 0 else v_own_price end,
   'upgradeFromRental',v_rental_credit>0,
   'upgradeDiscountPoints',v_rental_credit,
   'finalPoints',v_own_final
  ),
  'bundles',v_bundles
 );
end $$;
revoke all on function authoring.stage41_quote_internal(uuid,bigint,bigint,integer) from public,anon,authenticated,service_role;

create or replace function public.stage41_unlock_episode(p_user uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_work_id bigint; v_ep_id bigint; v_mode text; v_bkind text; v_bgrant text; v_idem uuid;
 v_fp text; v_cached authoring.entitlement_idempotency;
 v_quote jsonb; v_bal integer; v_next_bal integer; v_expected integer;
 v_price integer; v_source text; v_expires timestamptz;
 v_ent_id uuid; v_bundle_id uuid; v_bundle jsonb; v_ep_ids bigint[]; v_excl_ids bigint[];
 v_list_pts integer; v_disc_pts integer; v_final_pts integer; v_per_ep integer; v_target_ep bigint;
 v_result jsonb;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.wallet_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if jsonb_typeof(p_data) is distinct from 'object'
  or (p_data-array['workId','episodeId','mode','bundleKind','bundleGrantType','expectedPoints','expectedUnitPoints','idempotencyKey'])<>'{}'::jsonb
  or coalesce(p_data->>'episodeId','') !~ '^[1-9][0-9]{0,17}$'
  or (p_data?'workId' and coalesce(p_data->>'workId','') !~ '^[1-9][0-9]{0,17}$')
  or coalesce(p_data->>'mode','') not in ('RENTAL_72H','OWN','BUNDLE')
  or coalesce(p_data->>'idempotencyKey','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;

 v_ep_id:=(p_data->>'episodeId')::bigint;
 v_work_id:=case when p_data?'workId' then (p_data->>'workId')::bigint else null end;
 v_mode:=p_data->>'mode';
 v_bkind:=p_data->>'bundleKind';
 v_bgrant:=p_data->>'bundleGrantType';
 v_idem:=(p_data->>'idempotencyKey')::uuid;
 if p_data?'expectedPoints' then
  if jsonb_typeof(p_data->'expectedPoints') <> 'number' or (p_data->>'expectedPoints') !~ '^[0-9]{1,10}$' then
   return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
  end if;
  if (p_data->>'expectedPoints')::bigint > 2147483647 then
   return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
  end if;
  v_expected:=(p_data->>'expectedPoints')::integer;
 end if;

 if v_mode='BUNDLE' then
  if coalesce(v_bkind,'') not in ('BUNDLE_5','BUNDLE_10','BUNDLE_ALL')
   or coalesce(v_bgrant,'') not in ('RENTAL_72H','OWN') then
   return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
  end if;
 elsif p_data?'bundleKind' or p_data?'bundleGrantType' then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;

 perform pg_advisory_xact_lock(hashtextextended('crypto-ledger:'||p_user::text,0));

 v_fp:=encode(sha256(convert_to(
  coalesce(v_work_id::text,'')||':'||v_ep_id::text||':'||v_mode||':'||coalesce(v_bkind,'')||':'||coalesce(v_bgrant,'')
   ||coalesce(':'||v_expected::text,'')||coalesce(':'||(p_data->>'expectedUnitPoints'),''),
  'UTF8'
 )),'hex');

 select * into v_cached from authoring.entitlement_idempotency
 where auth_user_id=p_user and idempotency_key=v_idem;
 if found then
  if v_cached.request_fingerprint<>v_fp then
   return jsonb_build_object('error','IDEMPOTENCY_CONFLICT','status',409);
  end if;
  return v_cached.response||jsonb_build_object('replayed',true);
 end if;

 if v_expected is null or v_mode='RENTAL_72H' or (v_mode='BUNDLE' and v_bgrant<>'OWN') then
  return '{"error":"INVALID_ENTITLEMENT_REQUEST","status":400}';
 end if;
 perform pg_advisory_xact_lock_shared(69001,1);
 v_quote:=authoring.stage41_quote_internal(p_user,v_work_id,v_ep_id);
 if v_quote?'error' then
  return v_quote;
 end if;
 v_work_id:=(v_quote->>'workId')::bigint;
 v_bal:=coalesce((v_quote->>'balance')::integer,0);

 if (v_quote->>'freeEpisode')::boolean or (v_quote->>'authorOwned')::boolean then
  return jsonb_build_object('error','ALREADY_ACCESSIBLE','status',409,'quote',v_quote);
 end if;

 if v_mode='BUNDLE' then
  if (p_data->'expectedUnitPoints') is distinct from (v_quote#>'{policy,ownPricePoints}') then
   return jsonb_build_object('error','PRICE_CHANGED','status',409,'quote',v_quote);
  end if;
  select b into v_bundle from jsonb_array_elements(v_quote->'bundles') b
   where b->>'kind'=v_bkind and b->>'grantType'=v_bgrant limit 1;
  if v_bundle is null or coalesce((v_bundle->>'episodeCount')::integer,0)=0 then
   return jsonb_build_object('error','BUNDLE_NO_ELIGIBLE_EPISODES','status',409,'quote',v_quote);
  end if;
  v_price:=(v_bundle->>'finalPoints')::integer;
 else
  if v_quote->'activeGrant'->>'grantType' is not null then
   return jsonb_build_object('error','ALREADY_OWNED','status',409,'quote',v_quote);
  end if;
  v_price:=(v_quote->'own'->>'finalPoints')::integer;
 end if;
 if v_expected is not null and v_expected<>v_price then
  return jsonb_build_object('error','PRICE_CHANGED','status',409,'quote',v_quote);
 end if;
 if v_bal<v_price then
  return jsonb_build_object('error','INSUFFICIENT_POINTS','status',402,'requiredPoints',v_price,'balance',v_bal);
 end if;

 if v_mode='OWN' then
  v_source:='SINGLE';
  insert into authoring.episode_entitlements(
   auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at,idempotency_key
  ) values(
   p_user,v_work_id,v_ep_id,'OWN',v_source,v_price,now(),null,v_idem
  ) returning id into v_ent_id;
  v_next_bal:=v_bal-v_price;
  insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail)
  values(p_user,'EPISODE_SPEND',-v_price,v_next_bal,'EPISODE_ENTITLEMENT',v_ent_id,
   jsonb_build_object('workId',v_work_id::text,'episodeId',v_ep_id::text,'mode','OWN','sourceType',v_source,'upgradeDiscountPoints',(v_quote->'own'->>'upgradeDiscountPoints')::integer));
  perform authoring.crypto_sync_reader_points(p_user,v_next_bal);
  v_result:=jsonb_build_object(
   'unlocked',true,'replayed',false,'mode','OWN','sourceType',v_source,'pointsSpent',v_price,'balance',v_next_bal,
   'entitlement',authoring.stage41_active_grant(p_user,v_ep_id)
  );

 else -- BUNDLE
  v_final_pts:=v_price;
  select array_agg(x::bigint) into v_ep_ids from jsonb_array_elements_text(v_bundle->'episodeIds') x;
  select coalesce(array_agg(x::bigint),'{}'::bigint[]) into v_excl_ids from jsonb_array_elements_text(v_bundle->'excludedEpisodeIds') x;
  v_list_pts:=(v_bundle->>'listPoints')::integer;
  v_disc_pts:=v_list_pts-v_final_pts;

  insert into authoring.bundle_orders(
   auth_user_id,work_id,bundle_kind,grant_type,episode_ids,excluded_episode_ids,
   list_points,discount_points,paid_points,idempotency_key
  ) values(
   p_user,v_work_id,v_bkind,v_bgrant,v_ep_ids,coalesce(v_excl_ids,'{}'::bigint[]),
   v_list_pts,v_disc_pts,v_final_pts,v_idem
  ) returning id into v_bundle_id;

  v_expires:=null;
  v_per_ep:=floor(v_final_pts::numeric/cardinality(v_ep_ids))::integer;
  foreach v_target_ep in array v_ep_ids loop
   insert into authoring.episode_entitlements(
    auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at,bundle_order_id,idempotency_key
   ) values(
    p_user,v_work_id,v_target_ep,v_bgrant,'BUNDLE',v_per_ep,now(),v_expires,v_bundle_id,v_idem
   );
  end loop;

  v_next_bal:=v_bal-v_final_pts;
  insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail)
  values(p_user,'EPISODE_SPEND',-v_final_pts,v_next_bal,'BUNDLE_ORDER',v_bundle_id,
   jsonb_build_object('workId',v_work_id::text,'bundleKind',v_bkind,'grantType',v_bgrant,'episodeCount',cardinality(v_ep_ids),'excludedCount',coalesce(cardinality(v_excl_ids),0)));
  perform authoring.crypto_sync_reader_points(p_user,v_next_bal);

  v_result:=jsonb_build_object(
   'unlocked',true,'replayed',false,'mode','BUNDLE','bundleKind',v_bkind,'bundleGrantType',v_bgrant,
   'bundleOrderId',v_bundle_id,'unlockedEpisodeCount',cardinality(v_ep_ids),'excludedCount',coalesce(cardinality(v_excl_ids),0),
   'pointsSpent',v_final_pts,'balance',v_next_bal,
   'entitlement',authoring.stage41_active_grant(p_user,v_ep_id)
  );
 end if;

 insert into authoring.entitlement_idempotency(auth_user_id,idempotency_key,request_fingerprint,response)
 values(p_user,v_idem,v_fp,v_result);
 return v_result;
end $$;
revoke all on function public.stage41_unlock_episode(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.stage41_unlock_episode(uuid,jsonb) to service_role;


create or replace function public.admin_finance_report(p_admin uuid,p_from text,p_to text)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='Asia/Seoul' as $$
declare first_month date; last_month date; result jsonb;
begin
 if (authoring.admin_queue_actor(p_admin)).role::text is distinct from 'SUPER_ADMIN' then
  return '{"error":"ADMIN_FORBIDDEN","status":403}';
 end if;
 if coalesce(p_from,'') !~ '^20[0-9]{2}-(0[1-9]|1[012])$' or coalesce(p_to,'') !~ '^20[0-9]{2}-(0[1-9]|1[012])$' then
  return '{"error":"INVALID_PERIOD","status":400}';
 end if;
 first_month:=(p_from||'-01')::date; last_month:=(p_to||'-01')::date;
 if last_month<first_month or last_month>=first_month+interval '1 year' then return '{"error":"INVALID_PERIOD","status":400}';end if;

 -- Match work_revenue rounding across each author's entire month, before ranking.
 with sales as (
  select work_id,to_char(granted_at,'YYYY-MM') ym,points_paid points from authoring.episode_entitlements
   where revoked_at is null and source_type in ('SINGLE','UPGRADE_OWN') and points_paid>0
   and granted_at>=first_month and granted_at<last_month+interval '1 month'
  union all
  select work_id,to_char(created_at,'YYYY-MM'),paid_points from authoring.bundle_orders
   where created_at>=first_month and created_at<last_month+interval '1 month'
 ), totals as (
  select work_id,ym,sum(points)::numeric gross from sales group by work_id,ym
 ), parts as (
  select t.*,w.author_id,w.title,s.status,
   t.gross*(case when s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then s.author_share_bps else 7500 end) weighted
  from totals t join public.works w on w.id=t.work_id
  left join authoring.settlement_statements s on s.author_id=w.author_id and s.period_ym=t.ym
 ), allocated as (
  select *,floor(weighted/10000)+case when row_number() over(partition by author_id,ym order by mod(weighted,10000) desc,work_id)
   <=floor(sum(mod(weighted,10000)) over(partition by author_id,ym)/10000) then 1 else 0 end earned from parts
 ), monthly as (
  select to_char(m,'YYYY-MM') as month,coalesce(sum(gross),0)::text sales,coalesce(sum(earned),0)::text earned,
   coalesce(sum(earned) filter(where status is null or status not in ('PAYOUT_REQUESTED','APPROVED','PAID')),0)::text unrequested
  from generate_series(first_month::timestamp,last_month::timestamp,interval '1 month') m
  left join allocated on ym=to_char(m,'YYYY-MM') group by m
 ), ranked as (
  select k.kind,k.label,k.id,sum(gross) sales,sum(earned)::text earned
  from allocated x left join public.authors a on a.id=x.author_id
  cross join lateral (values ('works',x.title,x.work_id),('authors',a.pen_name,x.author_id)) k(kind,label,id)
  group by k.kind,k.label,k.id
 ), ledger as (
  select author_id,ym,sum(gross) gross,sum(earned) earned from allocated group by author_id,ym
 ), bills as (
  select s.*,a.pen_name,l.gross=s.gross_points and l.earned=s.gross_krw as agrees,
    s.stablecoin_quote q,s.stablecoin_transfer proof
  from authoring.settlement_statements s left join public.authors a on a.id=s.author_id
  left join ledger l on l.author_id=s.author_id and l.ym=s.period_ym
  where s.period_ym between p_from and p_to and s.status in ('PAYOUT_REQUESTED','APPROVED','PAID')
 )
 select jsonb_build_object(
 'months',(select jsonb_agg(monthly order by monthly.month desc) from monthly),
 'ranking',coalesce((select jsonb_agg(jsonb_build_object('kind',kind,'label',label,'id',id::text,'sales',sales::text,'earned',earned) order by sales desc,id)
  from (select *,row_number() over(partition by kind order by sales desc,id) n from ranked) z where n<=10),'[]'),
 'statements',coalesce((select jsonb_agg(jsonb_build_object('month',period_ym,'author',pen_name,'status',status,'net',net_payable_krw::text,
   'network',payout_network,'tx',case when proof is not null then payout_ref end,
   'check',case when agrees is not true then 'LEDGER'
    when payout_method<>'CRYPTO_WALLET' then 'MANUAL'
    when (q->>'network'=payout_network and q->>'currency'=payout_currency and q->>'netPayableKrw'=net_payable_krw::text
      and (case when payout_network='TRON' then q->>'recipient'=payout_wallet_address else lower(q->>'recipient')=lower(payout_wallet_address) end) and q->>'amountAtomic' ~ '^[1-9][0-9]*$'
      and case when q->>'rateKrw' ~ '^[1-9][0-9]*([.][0-9]+)?$' then div(net_payable_krw::numeric*1000000,(q->>'rateKrw')::numeric)::text=q->>'amountAtomic' else false end) is not true then 'QUOTE'
    when status<>'PAID' then 'WAIT'
    when proof->>'txHash'=payout_ref and proof->>'network'=payout_network and proof->>'amountAtomic'=q->>'amountAtomic'
      and proof->>'blockNumber' ~ '^[1-9][0-9]*$' and proof->>'logIndex' ~ '^[0-9]+$'
      and case when payout_network='TRON' then proof->>'recipient'=q->>'recipient' and proof->>'tokenContract'=q->>'tokenContract'
       else lower(proof->>'recipient')=lower(q->>'recipient') and lower(proof->>'tokenContract')=lower(q->>'tokenContract') end
      then 'MATCH' else 'PROOF' end) order by period_ym desc,author_id) from bills),'[]'),
 'reserves',coalesce((select jsonb_agg(r) from (
   select payout_network network,payout_currency currency,count(*) requests,
    case when bool_and(coalesce(stablecoin_quote->>'amountAtomic','') ~ '^[1-9][0-9]*$')
     then sum((stablecoin_quote->>'amountAtomic')::numeric)::text end atomic
   from authoring.settlement_statements where status in ('PAYOUT_REQUESTED','APPROVED') and payout_method='CRYPTO_WALLET'
   group by payout_network,payout_currency) r),'[]')) into result;
 return result;
end $$;
revoke all on function public.admin_finance_report(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_finance_report(uuid,text,text) to service_role;
insert into authoring.migrations(version) values('launch-069') on conflict do nothing;
notify pgrst,'reload schema';
commit;
