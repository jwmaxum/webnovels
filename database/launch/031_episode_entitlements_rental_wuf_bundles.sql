-- Stage 41 (launch-031): Single-viewer episode entitlements (free 1-2, 72h rental, own + rental-credit upgrade, 72h WUF, discounted bundles).
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regclass('authoring.crypto_point_ledger') is null
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed launch-030 crypto_point_ledger prerequisites required for launch-031';
 end if;
end $$;

create table if not exists authoring.work_pricing_policies(
 work_id bigint primary key references public.works(id) on delete cascade,
 free_episode_count integer not null default 2 check(free_episode_count between 0 and 100),
 own_price_points integer not null default 100 check(own_price_points between 1 and 100000),
 rental_price_points integer not null default 50 check(rental_price_points between 1 and 100000),
 rental_duration_hours integer not null default 72 check(rental_duration_hours between 1 and 720),
 wuf_enabled boolean not null default true,
 wuf_cooldown_hours integer not null default 72 check(wuf_cooldown_hours between 1 and 720),
 wuf_exclude_latest_count integer not null default 3 check(wuf_exclude_latest_count between 0 and 50),
 bundle_5_discount_bps integer not null default 1000 check(bundle_5_discount_bps between 0 and 8000),
 bundle_10_discount_bps integer not null default 1500 check(bundle_10_discount_bps between 0 and 8000),
 bundle_all_discount_bps integer not null default 2000 check(bundle_all_discount_bps between 0 and 8000),
 updated_at timestamptz not null default now(),
 check(rental_price_points < own_price_points)
);

create table if not exists authoring.bundle_orders(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null references auth.users(id),
 work_id bigint not null references public.works(id),
 bundle_kind text not null check(bundle_kind in ('BUNDLE_5','BUNDLE_10','BUNDLE_ALL')),
 grant_type text not null check(grant_type in ('RENTAL_72H','OWN')),
 episode_ids bigint[] not null check(cardinality(episode_ids) >= 1),
 excluded_episode_ids bigint[] not null default '{}',
 list_points integer not null check(list_points > 0),
 discount_points integer not null check(discount_points >= 0 and discount_points < list_points),
 paid_points integer not null check(paid_points = list_points - discount_points and paid_points > 0),
 idempotency_key uuid not null,
 created_at timestamptz not null default now(),
 unique(auth_user_id,idempotency_key)
);

create table if not exists authoring.episode_entitlements(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null references auth.users(id),
 work_id bigint not null references public.works(id),
 episode_id bigint not null references public.episodes(id),
 grant_type text not null check(grant_type in ('RENTAL_72H','OWN','WUF_72H')),
 source_type text not null check(source_type in ('SINGLE','BUNDLE','WUF','UPGRADE_OWN')),
 points_paid integer not null default 0 check(points_paid >= 0),
 granted_at timestamptz not null default now(),
 expires_at timestamptz,
 bundle_order_id uuid references authoring.bundle_orders(id),
 idempotency_key uuid,
 revoked_at timestamptz,
 check((grant_type='OWN' and expires_at is null) or (grant_type in ('RENTAL_72H','WUF_72H') and expires_at > granted_at))
);
create index if not exists episode_entitlements_user_ep_idx
 on authoring.episode_entitlements(auth_user_id,episode_id,granted_at desc);
create index if not exists episode_entitlements_user_work_idx
 on authoring.episode_entitlements(auth_user_id,work_id,granted_at desc);

create table if not exists authoring.wuf_work_timers(
 auth_user_id uuid not null references auth.users(id),
 work_id bigint not null references public.works(id),
 last_claimed_at timestamptz not null,
 next_available_at timestamptz not null,
 last_episode_id bigint not null references public.episodes(id),
 primary key(auth_user_id,work_id)
);

create table if not exists authoring.entitlement_idempotency(
 auth_user_id uuid not null references auth.users(id),
 idempotency_key uuid not null,
 request_fingerprint text not null,
 response jsonb not null,
 created_at timestamptz not null default now(),
 primary key(auth_user_id,idempotency_key)
);

do $$ declare t text; begin
 foreach t in array array['work_pricing_policies','bundle_orders','episode_entitlements','wuf_work_timers','entitlement_idempotency'] loop
  execute format('alter table authoring.%I enable row level security', t);
  execute format('revoke all on authoring.%I from public,anon,authenticated,service_role', t);
 end loop;
end $$;

drop trigger if exists bundle_orders_immutable on authoring.bundle_orders;
create trigger bundle_orders_immutable
 before update or delete on authoring.bundle_orders
 for each row execute function authoring.workflow_immutable();

drop trigger if exists entitlement_idempotency_immutable on authoring.entitlement_idempotency;
create trigger entitlement_idempotency_immutable
 before update or delete on authoring.entitlement_idempotency
 for each row execute function authoring.workflow_immutable();

create or replace function authoring.stage41_is_adult_work(p_rating text,p_genre jsonb)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_rating,'') in ('AGE_19','ADULT','19')
  or exists(
   select 1 from jsonb_array_elements_text(
    case when jsonb_typeof(p_genre)='array' then p_genre else jsonb_build_array(p_genre) end
   ) g where g in ('성인','19세 이상')
  )
$$;
revoke all on function authoring.stage41_is_adult_work(text,jsonb) from public,anon,authenticated,service_role;

create or replace function authoring.stage41_adult_ok(p_user uuid)
returns boolean language plpgsql stable set search_path='' as $$
declare v_ok boolean:=false;
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then
  return false;
 end if;
 if to_regprocedure('authoring.is_adult_confirmed(uuid)') is not null then
  execute 'select authoring.is_adult_confirmed($1)' into v_ok using p_user;
  return coalesce(v_ok,false);
 end if;
 return false;
end $$;
revoke all on function authoring.stage41_adult_ok(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.stage41_policy(p_work_id bigint)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object(
  'freeEpisodeCount',coalesce(p.free_episode_count,2),
  'ownPricePoints',coalesce(p.own_price_points,100),
  'rentalPricePoints',coalesce(p.rental_price_points,50),
  'rentalDurationHours',coalesce(p.rental_duration_hours,72),
  'wufEnabled',coalesce(p.wuf_enabled,true),
  'wufCooldownHours',coalesce(p.wuf_cooldown_hours,72),
  'wufExcludeLatestCount',coalesce(p.wuf_exclude_latest_count,3),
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
  where ee.auth_user_id=p_user and ee.episode_id=p_episode_id and ee.revoked_at is null
   and (ee.expires_at is null or ee.expires_at>now())
  order by case ee.grant_type when 'OWN' then 1 when 'RENTAL_72H' then 2 else 3 end, ee.granted_at desc
  limit 1
 ) end
$$;
revoke all on function authoring.stage41_active_grant(uuid,bigint) from public,anon,authenticated,service_role;

create or replace function authoring.stage41_episode_is_free(p_is_free boolean,p_access_policy text,p_episode_number integer,p_free_count integer)
returns boolean language sql immutable set search_path='' as $$
 select (coalesce(p_is_free,false)=true and coalesce(p_access_policy,'')='FREE')
  or p_episode_number <= coalesce(p_free_count,2)
$$;
revoke all on function authoring.stage41_episode_is_free(boolean,text,integer,integer) from public,anon,authenticated,service_role;

create or replace function authoring.stage41_quote_internal(p_user uuid,p_work_id bigint,p_episode_id bigint,p_episode_number integer default null)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 v_work_id bigint; v_work_title text; v_work_type text; v_work_rating text; v_work_genre jsonb; v_author_id bigint;
 v_ep_id bigint; v_ep_num integer; v_ep_title text; v_ep_free boolean; v_ep_policy text; v_version_id uuid;
 v_pol jsonb; v_free_count integer; v_own_price integer; v_rental_price integer; v_rental_hours integer;
 v_wuf_enabled boolean; v_wuf_hours integer; v_wuf_excl integer;
 v_b5 integer; v_b10 integer; v_ball integer;
 v_is_adult boolean; v_is_free boolean; v_is_author boolean:=false;
 v_grant jsonb; v_rental_credit integer:=0; v_own_final integer;
 v_bal integer:=0; v_auth_ok boolean:=false;
 v_wuf_eligible boolean:=false; v_wuf_reason text:=null; v_wuf_next timestamptz:=null; v_latest_rank integer;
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
 v_wuf_enabled:=(v_pol->>'wufEnabled')::boolean;
 v_wuf_hours:=(v_pol->>'wufCooldownHours')::integer;
 v_wuf_excl:=(v_pol->>'wufExcludeLatestCount')::integer;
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

 -- WUF eligibility
 if v_is_free then
  v_wuf_reason:='FREE_EPISODE';
 elsif v_grant is not null then
  v_wuf_reason:='ALREADY_ACCESSIBLE';
 elsif not v_wuf_enabled then
  v_wuf_reason:='WUF_DISABLED';
 else
  select r.rk into v_latest_rank from (
   select e2.id, row_number() over (order by e2.episode_number desc,e2.id desc)::integer rk
   from public.episodes e2
   join authoring.publication_heads h2 on h2.episode_id=e2.id
   where e2.work_id=v_work_id and authoring.stage8_visible(v_work_id,e2.id)
  ) r where r.id=v_ep_id;
  if coalesce(v_wuf_excl,0)>0 and coalesce(v_latest_rank,999)<=v_wuf_excl then
   v_wuf_reason:='WUF_EXCLUDED_LATEST';
  elsif v_auth_ok then
   select wt.next_available_at into v_wuf_next from authoring.wuf_work_timers wt
   where wt.auth_user_id=p_user and wt.work_id=v_work_id;
   if found and v_wuf_next>now() then
    v_wuf_reason:='WUF_COOLDOWN_ACTIVE';
   else
    v_wuf_eligible:=true;
    v_wuf_next:=null;
   end if;
  else
   v_wuf_eligible:=true;
  end if;
 end if;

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
     and not authoring.stage41_episode_is_free(e2.is_free,e2.access_policy,e2.episode_number,v_free_count)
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
  'accessGranted',v_is_free or v_is_author or (v_grant is not null),
  'activeGrant',v_grant,
  'policy',v_pol,
  'rental',jsonb_build_object(
   'eligible',(not v_is_free) and (v_grant is null or (v_grant->>'grantType')='WUF_72H'),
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
  'wuf',jsonb_build_object(
   'enabled',v_wuf_enabled,
   'eligible',v_wuf_eligible,
   'cooldownHours',v_wuf_hours,
   'excludeLatestCount',v_wuf_excl,
   'nextAvailableAt',v_wuf_next,
   'reason',v_wuf_reason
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
 v_quote jsonb; v_bal integer; v_next_bal integer;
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
  or (p_data-array['workId','episodeId','mode','bundleKind','bundleGrantType','idempotencyKey'])<>'{}'::jsonb
  or coalesce(p_data->>'episodeId','') !~ '^[1-9][0-9]{0,17}$'
  or (p_data?'workId' and coalesce(p_data->>'workId','') !~ '^[1-9][0-9]{0,17}$')
  or coalesce(p_data->>'mode','') not in ('RENTAL_72H','OWN','WUF_72H','BUNDLE')
  or coalesce(p_data->>'idempotencyKey','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;

 v_ep_id:=(p_data->>'episodeId')::bigint;
 v_work_id:=case when p_data?'workId' then (p_data->>'workId')::bigint else null end;
 v_mode:=p_data->>'mode';
 v_bkind:=p_data->>'bundleKind';
 v_bgrant:=p_data->>'bundleGrantType';
 v_idem:=(p_data->>'idempotencyKey')::uuid;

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
  coalesce(v_work_id::text,'')||':'||v_ep_id::text||':'||v_mode||':'||coalesce(v_bkind,'')||':'||coalesce(v_bgrant,''),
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

 if v_mode='RENTAL_72H' then
  if v_quote->'activeGrant' is not null and (v_quote->'activeGrant'->>'grantType') in ('OWN','RENTAL_72H') then
   return jsonb_build_object('error','ALREADY_ACCESSIBLE','status',409,'quote',v_quote);
  end if;
  v_price:=(v_quote->'rental'->>'pricePoints')::integer;
  if v_bal<v_price then
   return jsonb_build_object('error','INSUFFICIENT_POINTS','status',402,'requiredPoints',v_price,'balance',v_bal);
  end if;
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
  if v_quote->'activeGrant' is not null and (v_quote->'activeGrant'->>'grantType')='OWN' then
   return jsonb_build_object('error','ALREADY_OWNED','status',409,'quote',v_quote);
  end if;
  v_price:=(v_quote->'own'->>'finalPoints')::integer;
  if v_bal<v_price then
   return jsonb_build_object('error','INSUFFICIENT_POINTS','status',402,'requiredPoints',v_price,'balance',v_bal);
  end if;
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

 elsif v_mode='WUF_72H' then
  if not coalesce((v_quote->'wuf'->>'eligible')::boolean,false) then
   return jsonb_build_object(
    'error',coalesce(nullif(v_quote->'wuf'->>'reason',''),'WUF_NOT_ELIGIBLE'),
    'status',case when (v_quote->'wuf'->>'reason') in ('WUF_COOLDOWN_ACTIVE','ALREADY_ACCESSIBLE','FREE_EPISODE') then 409 else 403 end,
    'nextAvailableAt',v_quote->'wuf'->'nextAvailableAt',
    'quote',v_quote
   );
  end if;
  v_duration:=(v_quote->'wuf'->>'cooldownHours')::integer;
  v_expires:=now()+make_interval(hours=>v_duration);
  insert into authoring.episode_entitlements(
   auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at,idempotency_key
  ) values(
   p_user,v_work_id,v_ep_id,'WUF_72H','WUF',0,now(),v_expires,v_idem
  ) returning id into v_ent_id;
  insert into authoring.wuf_work_timers(auth_user_id,work_id,last_claimed_at,next_available_at,last_episode_id)
  values(p_user,v_work_id,now(),v_expires,v_ep_id)
  on conflict(auth_user_id,work_id) do update set
   last_claimed_at=excluded.last_claimed_at,
   next_available_at=excluded.next_available_at,
   last_episode_id=excluded.last_episode_id;
  v_result:=jsonb_build_object(
   'unlocked',true,'replayed',false,'mode','WUF_72H','pointsSpent',0,'balance',v_bal,
   'nextAvailableAt',v_expires,
   'entitlement',authoring.stage41_active_grant(p_user,v_ep_id)
  );

 else -- BUNDLE
  select b into v_bundle
  from jsonb_array_elements(v_quote->'bundles') b
  where b->>'kind'=v_bkind and b->>'grantType'=v_bgrant
  limit 1;
  if v_bundle is null or coalesce((v_bundle->>'episodeCount')::integer,0)=0 then
   return jsonb_build_object('error','BUNDLE_NO_ELIGIBLE_EPISODES','status',409,'quote',v_quote);
  end if;
  v_final_pts:=(v_bundle->>'finalPoints')::integer;
  if v_bal<v_final_pts then
   return jsonb_build_object('error','INSUFFICIENT_POINTS','status',402,'requiredPoints',v_final_pts,'balance',v_bal);
  end if;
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
 v_ep_title text; v_status text; v_view_count bigint; v_ad_free boolean; v_sched timestamptz; v_pub timestamptz;
 v_w_rating text; v_w_genre jsonb; v_w_type text; v_author_id bigint;
 v_is_adult boolean; v_is_free boolean; v_is_author boolean:=false;
 v_grant jsonb:=null; v_pol jsonb; v_free_count integer;
 v_content text; v_author_comment text; v_img jsonb; v_doc jsonb:=null; v_webtoon jsonb:=null; v_panels jsonb:=null;
begin
 if p_episode_id is null or p_episode_id<=0 then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;
 select e.work_id,e.episode_number,e.is_free,e.access_policy,h.version_id,
  coalesce(v.title,e.title),e.status::text,coalesce(e.view_count,0),coalesce(e.is_ad_free,true),e.scheduled_at,h.published_at,
  w.rating::text,to_jsonb(w.genre),w.content_type::text,w.author_id,
  v.content,v.author_comment,v.image_urls,
  (to_jsonb(v)->'content_document'),(to_jsonb(v)->'webtoon')
 into v_work_id,v_ep_num,v_is_free_col,v_policy_col,v_version_id,
  v_ep_title,v_status,v_view_count,v_ad_free,v_sched,v_pub,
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

 if p_user is not null and authoring.wallet_active_user(p_user) then
  v_is_author:=exists(select 1 from public.authors a where a.id=v_author_id and a.auth_user_id=p_user and a.status::text='APPROVED');
  v_grant:=authoring.stage41_active_grant(p_user,p_episode_id);
 end if;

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
   'is_ad_free',v_ad_free,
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
 v_wuf_on boolean; v_whours integer; v_wexcl integer;
 v_b5 integer; v_b10 integer; v_ball integer;
begin
 if p_actor is null or not authoring.wallet_active_user(p_actor) then
  return jsonb_build_object('error',case when p_actor is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
   'status',case when p_actor is null then 401 else 403 end);
 end if;
 if p_work_id is null or p_work_id<=0 or jsonb_typeof(p_data) is distinct from 'object'
  or (p_data-array['freeEpisodeCount','ownPricePoints','rentalPricePoints','rentalDurationHours','wufEnabled','wufCooldownHours','wufExcludeLatestCount','bundle5DiscountBps','bundle10DiscountBps','bundleAllDiscountBps'])<>'{}'::jsonb then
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
 v_wuf_on:=coalesce((p_data->>'wufEnabled')::boolean,true);
 v_whours:=coalesce((p_data->>'wufCooldownHours')::integer,72);
 v_wexcl:=coalesce((p_data->>'wufExcludeLatestCount')::integer,3);
 v_b5:=coalesce((p_data->>'bundle5DiscountBps')::integer,1000);
 v_b10:=coalesce((p_data->>'bundle10DiscountBps')::integer,1500);
 v_ball:=coalesce((p_data->>'bundleAllDiscountBps')::integer,2000);

 if v_free not between 0 and 100
  or v_own not between 1 and 100000
  or v_rental not between 1 and 100000
  or v_rental >= v_own
  or v_rhours not between 1 and 720
  or v_whours not between 1 and 720
  or v_wexcl not between 0 and 50
  or v_b5 not between 0 and 8000
  or v_b10 not between 0 and 8000
  or v_ball not between 0 and 8000 then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;

 insert into authoring.work_pricing_policies(
  work_id,free_episode_count,own_price_points,rental_price_points,rental_duration_hours,
  wuf_enabled,wuf_cooldown_hours,wuf_exclude_latest_count,
  bundle_5_discount_bps,bundle_10_discount_bps,bundle_all_discount_bps,updated_at
 ) values(
  p_work_id,v_free,v_own,v_rental,v_rhours,v_wuf_on,v_whours,v_wexcl,v_b5,v_b10,v_ball,now()
 ) on conflict(work_id) do update set
  free_episode_count=excluded.free_episode_count,
  own_price_points=excluded.own_price_points,
  rental_price_points=excluded.rental_price_points,
  rental_duration_hours=excluded.rental_duration_hours,
  wuf_enabled=excluded.wuf_enabled,
  wuf_cooldown_hours=excluded.wuf_cooldown_hours,
  wuf_exclude_latest_count=excluded.wuf_exclude_latest_count,
  bundle_5_discount_bps=excluded.bundle_5_discount_bps,
  bundle_10_discount_bps=excluded.bundle_10_discount_bps,
  bundle_all_discount_bps=excluded.bundle_all_discount_bps,
  updated_at=now();

 return jsonb_build_object('workId',p_work_id::text,'policy',authoring.stage41_policy(p_work_id));
end $$;
revoke all on function public.stage41_set_work_pricing(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.stage41_set_work_pricing(uuid,bigint,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-031') on conflict do nothing;
notify pgrst,'reload schema';
commit;
