-- Require member access for episodes 1–2 and a paid entitlement from episode 3.
-- Keep the append-only financial history, including previously issued expired or retired grants.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regprocedure('public.stage41_episode_content(uuid,bigint)') is null
  or to_regprocedure('public.stage43_reader_notifications(uuid,text,jsonb)') is null then
  raise exception 'Reviewed launch-031 and authoring-037 prerequisites required for launch-039';
 end if;
end $$;

create or replace function authoring.stage41_policy(p_work_id bigint)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object(
  'freeEpisodeCount',2,
  'ownPricePoints',coalesce(p.own_price_points,100),
  'rentalPricePoints',coalesce(p.rental_price_points,50),
  'rentalDurationHours',coalesce(p.rental_duration_hours,72),
  'bundle5DiscountBps',coalesce(p.bundle_5_discount_bps,1000),
  'bundle10DiscountBps',coalesce(p.bundle_10_discount_bps,1500),
  'bundleAllDiscountBps',coalesce(p.bundle_all_discount_bps,2000)
 )
 from (select 1) d
 left join authoring.work_pricing_policies p on p.work_id=p_work_id
$$;
revoke all on function authoring.stage41_policy(bigint) from public,anon,authenticated,service_role;

create or replace function authoring.stage41_active_grant(p_user uuid,p_episode_id bigint)
returns jsonb language sql stable set search_path='' as $$
 select case when p_user is null then null else (
  select jsonb_build_object(
   'id',ee.id,'grantType',ee.grant_type,'sourceType',ee.source_type,
   'pointsPaid',ee.points_paid,'grantedAt',ee.granted_at,'expiresAt',ee.expires_at,
   'bundleOrderId',ee.bundle_order_id
  )
  from authoring.episode_entitlements ee
  where ee.auth_user_id=p_user and ee.episode_id=p_episode_id and ee.revoked_at is null and ee.grant_type in ('OWN','RENTAL_72H')
   and ((ee.source_type in ('SINGLE','UPGRADE_OWN') and ee.points_paid>0) or
    (ee.source_type='BUNDLE' and exists(select 1 from authoring.bundle_orders b
     where b.id=ee.bundle_order_id and b.auth_user_id=p_user and b.work_id=ee.work_id
      and b.grant_type=ee.grant_type and ee.episode_id=any(b.episode_ids) and b.paid_points>0)))
   and (ee.expires_at is null or ee.expires_at>now())
  order by case ee.grant_type when 'OWN' then 1 when 'RENTAL_72H' then 2 else 3 end, ee.granted_at desc
  limit 1
 ) end
$$;
revoke all on function authoring.stage41_active_grant(uuid,bigint) from public,anon,authenticated,service_role;

create or replace function authoring.stage41_episode_is_free(p_is_free boolean,p_access_policy text,p_episode_number integer,p_free_count integer)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_episode_number between 1 and 2,false)
$$;
revoke all on function authoring.stage41_episode_is_free(boolean,text,integer,integer) from public,anon,authenticated,service_role;

create or replace function authoring.stage41_quote_internal(p_user uuid,p_work_id bigint,p_episode_id bigint,p_episode_number integer default null)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 v_work_id bigint; v_work_title text; v_work_type text; v_work_rating text; v_work_genre jsonb; v_author_id bigint;
 v_ep_id bigint; v_ep_num integer; v_ep_title text; v_ep_free boolean; v_ep_policy text; v_version_id uuid;
 v_pol jsonb; v_free_count integer; v_own_price integer; v_rental_price integer; v_rental_hours integer;
 v_b5 integer; v_b10 integer; v_ball integer;
 v_is_adult boolean; v_is_free boolean; v_is_author boolean:=false;
 v_grant jsonb; v_rental_credit integer:=0; v_own_final integer;
 v_bal integer:=0; v_auth_ok boolean:=false;
 v_bundles jsonb:='[]'::jsonb;
 v_kind text; v_gtype text; v_bps integer; v_limit integer;
 v_ep_ids bigint[]; v_excl_ids bigint[]; v_total_in_window integer;
 v_base_sum integer; v_credit_sum integer; v_list_pts integer; v_disc_pts integer; v_final_pts integer;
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
 v_b5:=(v_pol->>'bundle5DiscountBps')::integer;
 v_b10:=(v_pol->>'bundle10DiscountBps')::integer;
 v_ball:=(v_pol->>'bundleAllDiscountBps')::integer;

 if p_user is not null and authoring.wallet_active_user(p_user) then
  v_auth_ok:=true;
  select coalesce(l.balance_after,0) into v_bal from authoring.crypto_point_ledger l
  where l.auth_user_id=p_user order by l.created_at desc,l.id desc limit 1;
  v_bal:=coalesce(v_bal,0);
  v_is_author:=exists(select 1 from public.authors a where a.id=v_author_id and a.auth_user_id=p_user and a.status::text='APPROVED');
 end if;

 v_is_free:=authoring.stage41_episode_is_free(v_ep_free,v_ep_policy,v_ep_num,v_free_count);
 v_grant:=case when v_auth_ok then authoring.stage41_active_grant(p_user,v_ep_id) else null end;

 if v_grant is not null and (v_grant->>'grantType')='RENTAL_72H' then
  v_rental_credit:=least(coalesce((v_grant->>'pointsPaid')::integer,0),greatest(v_own_price-1,0));
 end if;
 v_own_final:=case
  when v_is_free then 0
  when v_grant is not null and (v_grant->>'grantType')='OWN' then 0
  else greatest(1,v_own_price-v_rental_credit)
 end;

 -- Build 6 bundle options (BUNDLE_5/10/ALL x RENTAL_72H/OWN) with auto-exclusion of already owned/valid grants
 for v_kind, v_limit, v_bps in
  select * from (values
   ('BUNDLE_5', 5, v_b5),
   ('BUNDLE_10', 10, v_b10),
   ('BUNDLE_ALL', 1000000, v_ball)
  ) t(k, lim, bps)
 loop
  for v_gtype in select * from (values ('RENTAL_72H'),('OWN')) g(gt) loop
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
   classified as (
    select id,episode_number,gr,
     case
      when v_gtype='OWN' then (gr is not null and (gr->>'grantType')='OWN')
      else (gr is not null)
     end as is_excluded,
     case
      when v_gtype='OWN' and gr is not null and (gr->>'grantType')='RENTAL_72H'
       then least(coalesce((gr->>'pointsPaid')::integer,0),greatest(v_own_price-1,0))
      else 0
     end as credit_pts
    from paid_pool
   )
   select
    count(*)::integer,
    coalesce(array_agg(id order by episode_number,id) filter (where not is_excluded),'{}'::bigint[]),
    coalesce(array_agg(id order by episode_number,id) filter (where is_excluded),'{}'::bigint[]),
    coalesce(sum(credit_pts) filter (where not is_excluded),0)::integer
   into v_total_in_window,v_ep_ids,v_excl_ids,v_credit_sum
   from classified;

   if coalesce(cardinality(v_ep_ids),0)>0 then
    v_base_sum:=cardinality(v_ep_ids)*(case when v_gtype='OWN' then v_own_price else v_rental_price end);
    v_list_pts:=greatest(1,v_base_sum-coalesce(v_credit_sum,0));
    v_final_pts:=greatest(1,v_list_pts-floor((v_list_pts::numeric*v_bps)/10000.0)::integer);
    v_disc_pts:=v_base_sum-v_final_pts;
   else
    v_base_sum:=0;
    v_list_pts:=0;
    v_disc_pts:=0;
    v_final_pts:=0;
   end if;

   v_bundles:=v_bundles||jsonb_build_array(jsonb_build_object(
    'kind',v_kind,
    'grantType',v_gtype,
    'discountBps',v_bps,
    'discountPercent',round((v_bps::numeric/100.0),1),
    'windowCount',coalesce(v_total_in_window,0),
    'episodeCount',coalesce(cardinality(v_ep_ids),0),
    'excludedCount',coalesce(cardinality(v_excl_ids),0),
    'episodeIds',to_jsonb(v_ep_ids),
    'excludedEpisodeIds',to_jsonb(v_excl_ids),
    'listPoints',v_base_sum,
    'rentalCreditPoints',coalesce(v_credit_sum,0),
    'discountPoints',v_disc_pts,
    'finalPoints',v_final_pts
   ));
  end loop;
 end loop;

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
   'eligible',(not v_is_free) and v_grant is null,
   'pricePoints',case when v_is_free then 0 else v_rental_price end,
   'durationHours',v_rental_hours
  ),
  'own',jsonb_build_object(
   'eligible',(not v_is_free) and (v_grant is null or (v_grant->>'grantType')<>'OWN'),
   'pricePoints',case when v_is_free then 0 else v_own_price end,
   'upgradeFromRental',v_rental_credit>0,
   'upgradeDiscountPoints',v_rental_credit,
   'finalPoints',v_own_final
  ),
  'bundles',v_bundles
 );
end $$;
revoke all on function authoring.stage41_quote_internal(uuid,bigint,bigint,integer) from public,anon,authenticated,service_role;

create or replace function public.stage41_episode_quote(p_user uuid,p_work_id bigint default null,p_episode_id bigint default null,p_episode_number integer default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if (p_episode_id is null and (p_work_id is null or p_work_id<=0 or p_episode_number is null or p_episode_number<=0))
  or (p_episode_id is not null and p_episode_id<=0) then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;
 return authoring.stage41_quote_internal(p_user,p_work_id,p_episode_id,p_episode_number);
end $$;
revoke all on function public.stage41_episode_quote(uuid,bigint,bigint,integer) from public,anon,authenticated;
grant execute on function public.stage41_episode_quote(uuid,bigint,bigint,integer) to service_role;

create or replace function public.stage41_unlock_episode(p_user uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_work_id bigint; v_ep_id bigint; v_mode text; v_bkind text; v_bgrant text; v_idem uuid;
 v_fp text; v_cached authoring.entitlement_idempotency;
 v_quote jsonb; v_bal integer; v_next_bal integer; v_expected integer;
 v_price integer; v_source text; v_duration integer; v_expires timestamptz;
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
  or (p_data-array['workId','episodeId','mode','bundleKind','bundleGrantType','expectedPoints','idempotencyKey'])<>'{}'::jsonb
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
   ||coalesce(':'||v_expected::text,''),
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

 v_quote:=authoring.stage41_quote_internal(p_user,v_work_id,v_ep_id);
 if v_quote?'error' then
  return v_quote;
 end if;
 v_work_id:=(v_quote->>'workId')::bigint;
 v_bal:=coalesce((v_quote->>'balance')::integer,0);

 if (v_quote->>'freeEpisode')::boolean then
  return jsonb_build_object('error','ALREADY_ACCESSIBLE','status',409,'quote',v_quote);
 end if;

 if v_mode='BUNDLE' then
  select b into v_bundle from jsonb_array_elements(v_quote->'bundles') b
   where b->>'kind'=v_bkind and b->>'grantType'=v_bgrant limit 1;
  if v_bundle is null or coalesce((v_bundle->>'episodeCount')::integer,0)=0 then
   return jsonb_build_object('error','BUNDLE_NO_ELIGIBLE_EPISODES','status',409,'quote',v_quote);
  end if;
  v_price:=(v_bundle->>'finalPoints')::integer;
 elsif v_mode='RENTAL_72H' then
  if v_quote->'activeGrant' is not null and (v_quote->'activeGrant'->>'grantType') in ('OWN','RENTAL_72H') then
   return jsonb_build_object('error','ALREADY_ACCESSIBLE','status',409,'quote',v_quote);
  end if;
  v_price:=(v_quote->'rental'->>'pricePoints')::integer;
 else
  if v_quote->'activeGrant' is not null and (v_quote->'activeGrant'->>'grantType')='OWN' then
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

 if v_mode='RENTAL_72H' then
  v_duration:=(v_quote->'rental'->>'durationHours')::integer;
  v_expires:=now()+make_interval(hours=>v_duration);
  insert into authoring.episode_entitlements(
   auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at,idempotency_key
  ) values(
   p_user,v_work_id,v_ep_id,'RENTAL_72H','SINGLE',v_price,now(),v_expires,v_idem
  ) returning id into v_ent_id;
  v_next_bal:=v_bal-v_price;
  insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail)
  values(p_user,'EPISODE_SPEND',-v_price,v_next_bal,'EPISODE_ENTITLEMENT',v_ent_id,
   jsonb_build_object('workId',v_work_id::text,'episodeId',v_ep_id::text,'mode','RENTAL_72H','durationHours',v_duration));
  perform authoring.crypto_sync_reader_points(p_user,v_next_bal);
  v_result:=jsonb_build_object(
   'unlocked',true,'replayed',false,'mode','RENTAL_72H','pointsSpent',v_price,'balance',v_next_bal,
   'entitlement',authoring.stage41_active_grant(p_user,v_ep_id)
  );

 elsif v_mode='OWN' then
  v_source:=case when (v_quote->'own'->>'upgradeFromRental')::boolean then 'UPGRADE_OWN' else 'SINGLE' end;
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

  v_duration:=(v_quote->'rental'->>'durationHours')::integer;
  v_expires:=case when v_bgrant='OWN' then null else now()+make_interval(hours=>v_duration) end;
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

create or replace function public.stage41_episode_content(p_user uuid,p_episode_id bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_work_id bigint; v_ep_num integer; v_is_free_col boolean; v_policy_col text; v_version_id uuid;
 v_ep_title text; v_status text; v_view_count bigint; v_sched timestamptz; v_pub timestamptz;
 v_w_rating text; v_w_genre jsonb; v_w_type text; v_author_id bigint;
 v_is_adult boolean; v_is_free boolean; v_is_author boolean:=false;
 v_grant jsonb:=null; v_pol jsonb; v_free_count integer;
 v_content text; v_author_comment text; v_img jsonb; v_doc jsonb:=null; v_webtoon jsonb:=null; v_panels jsonb:=null;
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then
  return jsonb_build_object('error',case when p_user is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
   'status',case when p_user is null then 401 else 403 end);
 end if;
 if p_episode_id is null or p_episode_id<=0 then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;
 select e.work_id,e.episode_number,e.is_free,e.access_policy,h.version_id,
  coalesce(v.title,e.title),e.status::text,coalesce(e.view_count,0),e.scheduled_at,h.published_at,
  w.rating::text,to_jsonb(w.genre),w.content_type::text,w.author_id,
  v.content,v.author_comment,v.image_urls,
  (to_jsonb(v)->'content_document'),(to_jsonb(v)->'webtoon')
 into v_work_id,v_ep_num,v_is_free_col,v_policy_col,v_version_id,
  v_ep_title,v_status,v_view_count,v_sched,v_pub,
  v_w_rating,v_w_genre,v_w_type,v_author_id,
  v_content,v_author_comment,v_img,v_doc,v_webtoon
 from public.episodes e
 join public.works w on w.id=e.work_id
 join authoring.publication_heads h on h.episode_id=e.id
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
 where e.id=p_episode_id and authoring.stage8_visible(w.id,e.id);
 if not found then
  return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404);
 end if;

 v_is_adult:=authoring.stage41_is_adult_work(v_w_rating,v_w_genre);
 if v_is_adult and not authoring.stage41_adult_ok(p_user) then
  return jsonb_build_object('error','ADULT_VERIFICATION_REQUIRED','status',403);
 end if;

 v_pol:=authoring.stage41_policy(v_work_id);
 v_free_count:=(v_pol->>'freeEpisodeCount')::integer;
 v_is_free:=authoring.stage41_episode_is_free(v_is_free_col,v_policy_col,v_ep_num,v_free_count);

 v_is_author:=exists(select 1 from public.authors a where a.id=v_author_id and a.auth_user_id=p_user and a.status::text='APPROVED');
 v_grant:=authoring.stage41_active_grant(p_user,p_episode_id);

 if not v_is_free and not v_is_author and v_grant is null then
  return jsonb_build_object(
   'error','EPISODE_LOCKED',
   'status',403,
   'quote',authoring.stage41_quote_internal(p_user,v_work_id,p_episode_id)
  );
 end if;

 if v_webtoon is not null and v_webtoon<>'null'::jsonb and to_regprocedure('authoring.webtoon_panels_json(jsonb)') is not null then
  execute 'select authoring.webtoon_panels_json($1)' into v_panels using v_webtoon;
 end if;

 return jsonb_build_object(
  'episode',jsonb_build_object(
   'id',p_episode_id::text,
   'work_id',v_work_id::text,
   'episode_number',v_ep_num,
   'title',v_ep_title,
   'status',v_status,
   'view_count',v_view_count,
   'is_free',v_is_free,
   'access_policy',case when v_is_free then 'FREE' else 'PAID' end,
   'scheduled_at',v_sched,
   'published_at',v_pub,
   'versionId',v_version_id,
   'content',coalesce(v_content,''),
   'contentDocument',case when v_doc='null'::jsonb then null else v_doc end,
   'author_comment',coalesce(v_author_comment,''),
   'image_urls',coalesce(v_img,'[]'::jsonb),
   'contentType',v_w_type,
   'webtoon',case when v_webtoon is null or v_webtoon='null'::jsonb then null else jsonb_build_object(
    'schemaVersion',1,'credits',v_webtoon->'credits','thumbnailAssetId',v_webtoon->'thumbnailAssetId',
    'panels',coalesce(v_panels,'[]'::jsonb)
   ) end
  ),
  'entitlement',v_grant
 );
end $$;
revoke all on function public.stage41_episode_content(uuid,bigint) from public,anon,authenticated;
grant execute on function public.stage41_episode_content(uuid,bigint) to service_role;

create or replace function public.stage41_set_work_pricing(p_actor uuid,p_work_id bigint,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_author_id bigint; v_is_admin boolean:=false;
 v_free integer; v_own integer; v_rental integer; v_rhours integer;
 v_b5 integer; v_b10 integer; v_ball integer;
begin
 if p_actor is null or not authoring.wallet_active_user(p_actor) then
  return jsonb_build_object('error',case when p_actor is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
   'status',case when p_actor is null then 401 else 403 end);
 end if;
 if p_work_id is null or p_work_id<=0 or jsonb_typeof(p_data) is distinct from 'object'
  or (p_data-array['freeEpisodeCount','ownPricePoints','rentalPricePoints','rentalDurationHours','bundle5DiscountBps','bundle10DiscountBps','bundleAllDiscountBps'])<>'{}'::jsonb then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;

 select w.author_id into v_author_id from public.works w where w.id=p_work_id;
 if not found then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404);
 end if;
 v_is_admin:=exists(select 1 from public.admin_users m where m.auth_user_id=p_actor and m.role::text='SUPER_ADMIN' and m.is_active=true);
 if not v_is_admin and not exists(select 1 from public.authors a where a.id=v_author_id and a.auth_user_id=p_actor and a.status::text='APPROVED') then
  return jsonb_build_object('error','AUTHOR_REQUIRED','status',403);
 end if;

 v_free:=coalesce((p_data->>'freeEpisodeCount')::integer,2);
 v_own:=coalesce((p_data->>'ownPricePoints')::integer,100);
 v_rental:=coalesce((p_data->>'rentalPricePoints')::integer,50);
 v_rhours:=coalesce((p_data->>'rentalDurationHours')::integer,72);
 v_b5:=coalesce((p_data->>'bundle5DiscountBps')::integer,1000);
 v_b10:=coalesce((p_data->>'bundle10DiscountBps')::integer,1500);
 v_ball:=coalesce((p_data->>'bundleAllDiscountBps')::integer,2000);

 if v_free <> 2
  or v_own not between 1 and 100000
  or v_rental not between 1 and 100000
  or v_rental >= v_own
  or v_rhours not between 1 and 720
  or v_b5 not between 0 and 8000
  or v_b10 not between 0 and 8000
  or v_ball not between 0 and 8000 then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;

 insert into authoring.work_pricing_policies(
  work_id,free_episode_count,own_price_points,rental_price_points,rental_duration_hours,
  bundle_5_discount_bps,bundle_10_discount_bps,bundle_all_discount_bps,updated_at
 ) values(
  p_work_id,v_free,v_own,v_rental,v_rhours,v_b5,v_b10,v_ball,now()
 ) on conflict(work_id) do update set
  free_episode_count=excluded.free_episode_count,
  own_price_points=excluded.own_price_points,
  rental_price_points=excluded.rental_price_points,
  rental_duration_hours=excluded.rental_duration_hours,
  bundle_5_discount_bps=excluded.bundle_5_discount_bps,
  bundle_10_discount_bps=excluded.bundle_10_discount_bps,
  bundle_all_discount_bps=excluded.bundle_all_discount_bps,
  updated_at=now();

 return jsonb_build_object('workId',p_work_id::text,'policy',authoring.stage41_policy(p_work_id));
end $$;
revoke all on function public.stage41_set_work_pricing(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.stage41_set_work_pricing(uuid,bigint,jsonb) to service_role;

create or replace function authoring.stage16_episode_rows(p_work bigint,p_asof timestamptz)
returns table(episode_id bigint,episode_number integer,item jsonb)
language sql stable set search_path='' as $$
 select e.id,e.episode_number,jsonb_build_object(
  'id',e.id::text,'work_id',e.work_id::text,'episode_number',e.episode_number,'title',v.title,
  'status',e.status::text,'view_count',e.view_count,'is_free',e.episode_number between 1 and 2,
  'access_policy',case when e.episode_number between 1 and 2 then 'FREE' else 'PAID' end,'scheduled_at',e.scheduled_at,'published_at',h.published_at,'versionId',h.version_id)
 from public.episodes e join authoring.publication_heads h on h.episode_id=e.id
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
 where e.work_id=p_work and authoring.stage16_work_visible(e.work_id) and authoring.stage8_visible(e.work_id,e.id)
  and h.published_at<=p_asof
$$;
revoke all on function authoring.stage16_episode_rows(bigint,timestamptz) from public,anon,authenticated,service_role;

create or replace function authoring.stage18_episode_rows(p_work bigint,p_asof timestamptz)
returns table(episode_id bigint,episode_number integer,item jsonb)
language sql stable set search_path='' as $$
 select e.id,e.episode_number,jsonb_build_object(
  'id',e.id::text,'work_id',e.work_id::text,'episode_number',e.episode_number,'title',v.title,
  'status',e.status::text,'view_count',e.view_count,'is_free',e.episode_number between 1 and 2,
  'access_policy',case when e.episode_number between 1 and 2 then 'FREE' else 'PAID' end,'scheduled_at',e.scheduled_at,'published_at',h.published_at,'versionId',h.version_id)
 from public.episodes e join authoring.publication_heads h on h.episode_id=e.id
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
 where e.work_id=p_work and authoring.stage18_work_visible(e.work_id) and authoring.stage8_visible(e.work_id,e.id)
  and h.published_at<=p_asof
  and ((select content_type from public.works where id=e.work_id)='NOVEL' or authoring.webtoon_manifest_valid(e.work_id,v.webtoon,true))
$$;
revoke all on function authoring.stage18_episode_rows(bigint,timestamptz) from public,anon,authenticated,service_role;

create or replace function authoring.stage38_episode_rows(p_work bigint,p_asof timestamptz,p_allow_adult boolean default false)
returns table(episode_id bigint,episode_number integer,item jsonb)
language sql stable set search_path='' as $$
 select e.id,e.episode_number,jsonb_build_object(
  'id',e.id::text,'work_id',e.work_id::text,'episode_number',e.episode_number,'title',v.title,
  'status',e.status::text,'view_count',e.view_count,'is_free',e.episode_number between 1 and 2,
  'access_policy',case when e.episode_number between 1 and 2 then 'FREE' else 'PAID' end,'scheduled_at',e.scheduled_at,'published_at',h.published_at,'versionId',h.version_id)
 from public.episodes e join authoring.publication_heads h on h.episode_id=e.id
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
 where e.work_id=p_work and authoring.stage38_work_visible(e.work_id,p_allow_adult) and authoring.stage8_visible(e.work_id,e.id)
  and h.published_at<=p_asof
  and ((select content_type from public.works where id=e.work_id)='NOVEL' or authoring.webtoon_manifest_valid(e.work_id,v.webtoon,true))
$$;
revoke all on function authoring.stage38_episode_rows(bigint,timestamptz,boolean) from public,anon,authenticated,service_role;

-- A panel must belong to the current publication and the requesting reader must hold the same
-- access as for the episode body. No storage location is returned for an unsuccessful check.
create or replace function public.stage49_episode_image(p_user uuid,p_episode bigint,p_version uuid,p_panel uuid,p_format text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 row_data record;
begin
 if p_user is null then return jsonb_build_object('error','AUTH_REQUIRED','status',401); end if;
 if not authoring.wallet_active_user(p_user) then return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403); end if;
 if p_format is null or p_format not in ('png','webp') then return jsonb_build_object('error','PANEL_NOT_FOUND','status',404); end if;
 select w.id work_id,w.author_id,w.rating::text rating,to_jsonb(w.genre) genre,e.episode_number,
  a.id asset_id,p.part,p.webp_sha,p.png_sha into row_data
 from public.episodes e
 join public.works w on w.id=e.work_id and w.content_type::text='WEBTOON'
 join authoring.publication_heads h on h.episode_id=e.id and h.version_id=p_version
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=w.id
 join authoring.webtoon_panels p on p.id=p_panel
 join authoring.webtoon_assets a on a.id=p.asset_id and a.work_id=w.id and a.state='READY'
 where e.id=p_episode and authoring.stage8_visible(w.id,e.id) and v.webtoon->'assetIds' ? a.id::text;
 if not found then return jsonb_build_object('error','PANEL_NOT_FOUND','status',404); end if;
 if authoring.stage41_is_adult_work(row_data.rating,row_data.genre) and not authoring.stage41_adult_ok(p_user) then
  return jsonb_build_object('error','ADULT_VERIFICATION_REQUIRED','status',403);
 end if;
 if row_data.episode_number not between 1 and 2 and authoring.stage41_active_grant(p_user,p_episode) is null
  and not exists(select 1 from public.authors a where a.id=row_data.author_id and a.auth_user_id=p_user and a.status::text='APPROVED') then
  return jsonb_build_object('error','EPISODE_LOCKED','status',403);
 end if;
 return jsonb_build_object('bucket','authoring-webtoons','path',
  'webtoon/'||row_data.work_id||'/'||row_data.asset_id||'/'||row_data.part||'/'||
  case when p_format='webp' then row_data.webp_sha||'.webp' else row_data.png_sha||'.png' end);
end $$;
revoke all on function public.stage49_episode_image(uuid,bigint,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.stage49_episode_image(uuid,bigint,uuid,uuid,text) to service_role;

create or replace function public.stage43_reader_notifications(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_limit integer:=20;
 v_unread_only boolean:=false;
 v_id uuid;
 v_target uuid;
 v_kind text;
 v_work_id bigint;
 v_episode_id bigint;
 v_title text;
 v_body text;
 v_link text;
 v_row authoring.reader_notifications;
 v_items jsonb;
 v_unread integer:=0;
 v_updated integer:=0;
 v_is_admin boolean:=false;
 v_is_author boolean:=false;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage43_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if coalesce(p_action,'') not in ('list','mark-read','mark-all-read','enqueue')
  or p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;

 if p_action='list' then
  if (p_data-array['limit','unreadOnly'])<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  if p_data ? 'limit' then
   if jsonb_typeof(p_data->'limit')<>'number' or coalesce(p_data->>'limit','') !~ '^[1-9][0-9]?$'
    or (p_data->>'limit')::integer>50 then
    return jsonb_build_object('error','INVALID_LIMIT','status',400);
   end if;
   v_limit:=(p_data->>'limit')::integer;
  end if;
  if p_data ? 'unreadOnly' then
   if jsonb_typeof(p_data->'unreadOnly')<>'boolean' then
    return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
   end if;
   v_unread_only:=(p_data->'unreadOnly'='true'::jsonb);
  end if;
  select coalesce(jsonb_agg(authoring.stage43_notification_json(n) order by n.created_at desc,n.id desc),'[]'::jsonb)
  into v_items
  from (
   select * from authoring.reader_notifications rn
   where rn.auth_user_id=p_user and rn.kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and (not v_unread_only or not rn.is_read)
   order by rn.created_at desc,rn.id desc
   limit v_limit
  ) n;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
  return jsonb_build_object('notifications',v_items,'unreadCount',v_unread);
 end if;

 if p_action='mark-read' then
  if (p_data-array['id'])<>'{}'::jsonb
   or coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  v_id:=(p_data->>'id')::uuid;
  update authoring.reader_notifications
  set is_read=true,read_at=coalesce(read_at,now())
  where id=v_id and auth_user_id=p_user and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM')
  returning * into v_row;
  if not found then
   return jsonb_build_object('error','NOTIFICATION_NOT_FOUND','status',404);
  end if;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
  return jsonb_build_object('read',true,'id',v_row.id::text,'unreadCount',v_unread);
 end if;

 if p_action='mark-all-read' then
  if p_data<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  update authoring.reader_notifications
  set is_read=true,read_at=coalesce(read_at,now())
  where auth_user_id=p_user and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('updated',v_updated,'unreadCount',0);
 end if;

 -- p_action = 'enqueue'
 if (p_data-array['targetUserId','kind','workId','episodeId','title','body','linkPath'])<>'{}'::jsonb then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;
 if p_data ? 'targetUserId' and nullif(p_data->>'targetUserId','') is not null then
  if coalesce(p_data->>'targetUserId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  v_target:=(p_data->>'targetUserId')::uuid;
 else
  v_target:=p_user;
 end if;
 v_kind:=p_data->>'kind';
 if coalesce(v_kind,'') not in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;
 if p_data ? 'workId' and nullif(p_data->>'workId','') is not null then
  if coalesce(p_data->>'workId','') !~ '^[1-9][0-9]{0,18}$' then
   return jsonb_build_object('error','INVALID_ID','status',400);
  end if;
  v_work_id:=(p_data->>'workId')::bigint;
 end if;
 if p_data ? 'episodeId' and nullif(p_data->>'episodeId','') is not null then
  if coalesce(p_data->>'episodeId','') !~ '^[1-9][0-9]{0,18}$' then
   return jsonb_build_object('error','INVALID_ID','status',400);
  end if;
  v_episode_id:=(p_data->>'episodeId')::bigint;
 end if;
 v_title:=btrim(coalesce(p_data->>'title',''));
 v_body:=coalesce(p_data->>'body','');
 v_link:=coalesce(nullif(p_data->>'linkPath',''),'/');
 if char_length(v_title) not between 1 and 140
  or char_length(v_body) > 500
  or v_link !~ '^/[A-Za-z0-9/_?=&%-]{0,200}$'
  or left(v_link,2) = '//' then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;

 if v_target is distinct from p_user then
  select exists(select 1 from public.admin_users m where m.auth_user_id=p_user and m.is_active=true) into v_is_admin;
  if not v_is_admin then
   select exists(
    select 1 from public.works w
    join public.authors a on a.id=w.author_id
    join authoring.reader_subscriptions rs on rs.author_id=w.author_id and rs.user_id=v_target
    where w.id=v_work_id and a.auth_user_id=p_user and a.status::text='APPROVED'
   ) into v_is_author;
   if not (v_is_author and v_work_id is not null and v_kind in ('NEW_EPISODE','SYSTEM')) then
    return jsonb_build_object('error','FORBIDDEN','status',403);
   end if;
  end if;
 end if;

 if not exists(select 1 from auth.users where id=v_target) then
  return jsonb_build_object('error','USER_NOT_FOUND','status',404);
 end if;

 insert into authoring.reader_notifications(auth_user_id,kind,work_id,episode_id,title,body,link_path)
 values(v_target,v_kind,v_work_id,v_episode_id,v_title,v_body,v_link)
 returning * into v_row;

 return jsonb_build_object('notification',authoring.stage43_notification_json(v_row));
end $$;
revoke all on function public.stage43_reader_notifications(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage43_reader_notifications(uuid,text,jsonb) to service_role;

-- Reader content now goes through the authenticated entitlement RPCs exclusively.
-- Keep explicit public catalog metadata grants. Legacy raw price flags and author notes
-- are served only through the public catalog and authenticated body projections respectively.
revoke select on public.episodes from public,anon,authenticated;
revoke select(content,image_urls,author_comment,is_free,is_ad_free,access_policy)
 on public.episodes from public,anon,authenticated;

do $$ declare fn regprocedure; sig text; begin
 foreach sig in array array[
  'public.stage16_episode_content(bigint)','public.stage18_episode_content(bigint)',
  'public.stage22_episode_content(uuid,bigint,boolean)','public.stage38_episode_content(uuid,bigint)',
  'public.stage18_image(bigint,uuid,uuid,text)','public.stage38_image(uuid,bigint,uuid,uuid,text)'
 ] loop
  fn:=to_regprocedure(sig);
  if fn is not null then execute format('revoke all on function %s from public,anon,authenticated,service_role',fn); end if;
 end loop;
end $$;

insert into authoring.migrations(version) values('launch-039') on conflict do nothing;
notify pgrst,'reload schema';
commit;
