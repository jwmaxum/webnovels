-- Stage 44 (authoring-038): Creator Analytics 2.0 (episode retention funnel,
-- rental/own/bundle/WUF conversion metrics, and work referral channels).
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='authoring-009')
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed authoring-009 prerequisites required for authoring-038';
 end if;
end $$;

-- ============================================================================
-- Part A: Immutable private table for work referral attribution
-- ============================================================================
create table if not exists authoring.work_referral_events(
 id uuid primary key default gen_random_uuid(),
 work_id bigint not null references public.works(id) on delete cascade,
 reader_user_id uuid references auth.users(id) on delete set null,
 source_channel text not null check(source_channel in ('HOME','DISCOVER','RANKING','NEW_BOOSTER','SEARCH','SHARE','NOTIFICATION','EXTERNAL','DIRECT')),
 source_detail text not null default '' check(char_length(source_detail) <= 80),
 kst_day date not null default ((now() at time zone 'Asia/Seoul')::date),
 created_at timestamptz not null default now()
);
create index if not exists work_referral_events_work_day_idx
 on authoring.work_referral_events(work_id,kst_day desc,source_channel);
create unique index if not exists work_referral_events_dedup_idx
 on authoring.work_referral_events(work_id,reader_user_id,source_channel,kst_day)
 where reader_user_id is not null;

alter table authoring.work_referral_events enable row level security;
revoke all on authoring.work_referral_events from public,anon,authenticated,service_role;

drop trigger if exists work_referral_events_immutable on authoring.work_referral_events;
create trigger work_referral_events_immutable
 before update or delete on authoring.work_referral_events
 for each row execute function authoring.workflow_immutable();

-- ============================================================================
-- Part B: Internal helpers (strict search_path, zero direct table access)
-- ============================================================================
create or replace function authoring.stage44_owns_work(p_user uuid,p_work_id bigint)
returns jsonb language plpgsql stable set search_path='' as $$
declare v_author_id bigint; v_author_status text; v_work_author bigint;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null
   and is_anonymous is not true and (banned_until is null or banned_until<=now()))
  or exists(select 1 from public.readers where auth_user_id=p_user and status::text is distinct from 'ACTIVE')
  or exists(select 1 from public.authors a where a.auth_user_id=p_user and a.status::text is distinct from 'APPROVED')
  or exists(select 1 from public.admin_users m where m.auth_user_id=p_user and m.is_active is distinct from true) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 select a.id,a.status::text into v_author_id,v_author_status from public.authors a where a.auth_user_id=p_user;
 if not found or v_author_status is distinct from 'APPROVED' then
  return jsonb_build_object('error','AUTHOR_REQUIRED','status',403);
 end if;
 if p_work_id is not null then
  if p_work_id<=0 then
   return jsonb_build_object('error','INVALID_ID','status',400);
  end if;
  select w.author_id into v_work_author from public.works w where w.id=p_work_id;
  if not found or v_work_author is distinct from v_author_id then
   return jsonb_build_object('error','WORK_NOT_FOUND','status',404);
  end if;
 end if;
 return jsonb_build_object('ok',true,'authorId',v_author_id);
end $$;
revoke all on function authoring.stage44_owns_work(uuid,bigint) from public,anon,authenticated,service_role;

create or replace function authoring.stage44_work_conversions(p_work_id bigint,p_since timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 v_has_entitlements boolean := to_regclass('authoring.episode_entitlements') is not null;
 v_has_bundles boolean := to_regclass('authoring.bundle_orders') is not null;
 v_has_crypto boolean := to_regclass('authoring.crypto_point_ledger') is not null;
 v_rental_cnt bigint := 0;
 v_rental_pts bigint := 0;
 v_own_cnt bigint := 0;
 v_own_pts bigint := 0;
 v_upg_cnt bigint := 0;
 v_upg_pts bigint := 0;
 v_wuf_cnt bigint := 0;
 v_bundle_cnt bigint := 0;
 v_bundle_eps bigint := 0;
 v_bundle_pts bigint := 0;
 v_paying_readers bigint := 0;
 v_crypto_buyers bigint := 0;
begin
 if v_has_entitlements then
  execute $q$
   select
    coalesce(count(*) filter (where grant_type='RENTAL_72H' and source_type='SINGLE'),0),
    coalesce(sum(points_paid) filter (where grant_type='RENTAL_72H' and source_type='SINGLE'),0),
    coalesce(count(*) filter (where grant_type='OWN' and source_type='SINGLE'),0),
    coalesce(sum(points_paid) filter (where grant_type='OWN' and source_type='SINGLE'),0),
    coalesce(count(*) filter (where grant_type='OWN' and source_type='UPGRADE_OWN'),0),
    coalesce(sum(points_paid) filter (where grant_type='OWN' and source_type='UPGRADE_OWN'),0),
    coalesce(count(*) filter (where grant_type='WUF_72H'),0)
   from authoring.episode_entitlements
   where work_id=$1 and revoked_at is null and granted_at>=$2
  $q$
  into v_rental_cnt,v_rental_pts,v_own_cnt,v_own_pts,v_upg_cnt,v_upg_pts,v_wuf_cnt
  using p_work_id,p_since;
 end if;

 if v_has_bundles then
  execute $q$
   select
    coalesce(count(*),0),
    coalesce(sum(cardinality(episode_ids)),0),
    coalesce(sum(paid_points),0)
   from authoring.bundle_orders
   where work_id=$1 and created_at>=$2
  $q$
  into v_bundle_cnt,v_bundle_eps,v_bundle_pts
  using p_work_id,p_since;
 end if;

 if v_has_entitlements then
  execute $q$
   select count(distinct auth_user_id)
   from authoring.episode_entitlements
   where work_id=$1 and revoked_at is null and granted_at>=$2 and points_paid>0
  $q$
  into v_paying_readers
  using p_work_id,p_since;

  if v_has_crypto then
   execute $q$
    select count(distinct ee.auth_user_id)
    from authoring.episode_entitlements ee
    where ee.work_id=$1 and ee.revoked_at is null and ee.granted_at>=$2 and ee.points_paid>0
     and exists(
      select 1 from authoring.crypto_point_ledger cpl
      where cpl.auth_user_id=ee.auth_user_id and cpl.entry_type='CRYPTO_DEPOSIT_CREDIT'
     )
   $q$
   into v_crypto_buyers
   using p_work_id,p_since;
  end if;
 end if;

 return jsonb_build_object(
  'entitlementsEnabled',v_has_entitlements,
  'rental72hCount',v_rental_cnt,
  'rental72hPoints',v_rental_pts,
  'ownSingleCount',v_own_cnt,
  'ownSinglePoints',v_own_pts,
  'upgradeOwnCount',v_upg_cnt,
  'upgradeOwnPoints',v_upg_pts,
  'bundleOrderCount',v_bundle_cnt,
  'bundleEpisodesCount',v_bundle_eps,
  'bundlePaidPoints',v_bundle_pts,
  'wufClaimCount',v_wuf_cnt,
  'totalPointsRevenue',(v_rental_pts + v_own_pts + v_upg_pts + v_bundle_pts),
  'payingReaders',v_paying_readers,
  'cryptoFundedBuyers',v_crypto_buyers
 );
end $$;
revoke all on function authoring.stage44_work_conversions(bigint,timestamptz) from public,anon,authenticated,service_role;

-- ============================================================================
-- Part C: Public RPC 1 - stage44_record_referral
-- ============================================================================
create or replace function public.stage44_record_referral(p_user uuid,p_work_id bigint,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_channel text;
 v_detail text;
 v_author_uid uuid;
begin
 if p_work_id is null or p_work_id<=0 then
  return jsonb_build_object('error','INVALID_ID','status',400);
 end if;
 if p_data is null or jsonb_typeof(p_data) is distinct from 'object'
  or (p_data-array['sourceChannel','sourceDetail'])<>'{}'::jsonb then
  return jsonb_build_object('error','INVALID_REFERRAL','status',400);
 end if;
 v_channel:=upper(btrim(coalesce(p_data->>'sourceChannel','')));
 if v_channel not in ('HOME','DISCOVER','RANKING','NEW_BOOSTER','SEARCH','SHARE','NOTIFICATION','EXTERNAL','DIRECT') then
  return jsonb_build_object('error','INVALID_REFERRAL','status',400);
 end if;
 v_detail:=btrim(coalesce(p_data->>'sourceDetail',''));
 if char_length(v_detail) > 80 or position('<' in v_detail) > 0 or position('>' in v_detail) > 0 or v_detail ~ '[[:cntrl:]]' then
  return jsonb_build_object('error','INVALID_REFERRAL','status',400);
 end if;

 if not authoring.stage8_visible(p_work_id) then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404);
 end if;

 if p_user is not null then
  select a.auth_user_id into v_author_uid
  from public.works w join public.authors a on a.id=w.author_id
  where w.id=p_work_id;
  if v_author_uid = p_user then
   return jsonb_build_object('recorded',false,'reason','SELF_AUTHOR','channel',v_channel);
  end if;
  if not exists(select 1 from auth.users where id=p_user) then
   return jsonb_build_object('error','AUTH_REQUIRED','status',401);
  end if;
  insert into authoring.work_referral_events(work_id,reader_user_id,source_channel,source_detail)
  values(p_work_id,p_user,v_channel,v_detail)
  on conflict do nothing;
 else
  insert into authoring.work_referral_events(work_id,reader_user_id,source_channel,source_detail)
  values(p_work_id,null,v_channel,v_detail);
 end if;

 return jsonb_build_object('recorded',true,'channel',v_channel);
end $$;
revoke all on function public.stage44_record_referral(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.stage44_record_referral(uuid,bigint,jsonb) to service_role;

-- ============================================================================
-- Part D: Public RPC 2 - stage44_creator_analytics
-- ============================================================================
create or replace function public.stage44_creator_analytics(p_user uuid,p_work_id bigint,p_query jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_gate jsonb;
 v_author_id bigint;
 v_period_days integer := 30;
 v_ep_limit integer := 50;
 v_since timestamptz;
 v_unique_readers bigint := 0;
 v_favorites bigint := 0;
 v_subscribers bigint := 0;
 v_comments bigint := 0;
 v_funnel jsonb;
 v_conversions jsonb;
 v_paying_readers bigint := 0;
 v_paid_conv_pct numeric;
 v_ref_total bigint := 0;
 v_referrals jsonb;
 v_work_title text;
begin
 if p_work_id is null or p_work_id<=0 then
  return jsonb_build_object('error','INVALID_ID','status',400);
 end if;
 v_gate:=authoring.stage44_owns_work(p_user,p_work_id);
 if v_gate ? 'error' then return v_gate; end if;
 v_author_id:=(v_gate->>'authorId')::bigint;

 if p_query is null or jsonb_typeof(p_query) is distinct from 'object'
  or (p_query-array['periodDays','episodeLimit'])<>'{}'::jsonb then
  return jsonb_build_object('error','INVALID_ANALYTICS_QUERY','status',400);
 end if;

 if p_query ? 'periodDays' then
  if coalesce(p_query->>'periodDays','') !~ '^(7|14|30|90)$' then
   return jsonb_build_object('error','INVALID_ANALYTICS_QUERY','status',400);
  end if;
  v_period_days:=(p_query->>'periodDays')::integer;
 end if;

 if p_query ? 'episodeLimit' then
  if coalesce(p_query->>'episodeLimit','') !~ '^[1-9][0-9]{0,2}$'
   or (p_query->>'episodeLimit')::integer not between 1 and 100 then
   return jsonb_build_object('error','INVALID_ANALYTICS_QUERY','status',400);
  end if;
  v_ep_limit:=(p_query->>'episodeLimit')::integer;
 end if;

 v_since:=now()-make_interval(days=>v_period_days);
 select w.title into v_work_title from public.works w where w.id=p_work_id;

 select count(distinct ev.user_id) into v_unique_readers
 from authoring.reader_events_v2 ev
 where ev.work_id=p_work_id and ev.created_at>=v_since and ev.user_id is distinct from p_user;

 select count(*) into v_favorites
 from authoring.reader_favorites rf
 where rf.work_id=p_work_id and rf.created_at>=v_since;

 select count(*) into v_subscribers
 from authoring.reader_subscriptions rs
 where rs.author_id=v_author_id and rs.created_at>=v_since;

 select count(*) into v_comments
 from public.comments c
 where c.work_id=p_work_id and c.created_at>=v_since
  and not c.is_deleted and not c.is_blocked and not c.is_hidden_by_author;

 with pub_eps as (
  select e.id,e.episode_number,e.title,
   lead(e.id) over (order by e.episode_number asc) as next_ep_id
  from public.episodes e
  where e.work_id=p_work_id and e.status::text='PUBLISHED'
  order by e.episode_number asc
  limit v_ep_limit
 ),
 ep_metrics as (
  select
   ep.id,ep.episode_number,ep.title,ep.next_ep_id,
   (select count(distinct ev.user_id)
    from authoring.reader_events_v2 ev
    where ev.work_id=p_work_id and ev.episode_id=ep.id
     and ev.created_at>=v_since and ev.user_id is distinct from p_user) as open_cnt,
   (select count(distinct ev.user_id)
    from authoring.reader_events_v2 ev
    where ev.work_id=p_work_id and ev.episode_id=ep.id
     and ev.event_type='COMPLETE'
     and ev.created_at>=v_since and ev.user_id is distinct from p_user) as comp_cnt,
   case when ep.next_ep_id is null then null else (
    select count(distinct ev1.user_id)
    from authoring.reader_events_v2 ev1
    where ev1.work_id=p_work_id and ev1.episode_id=ep.id
     and ev1.created_at>=v_since and ev1.user_id is distinct from p_user
     and exists(
      select 1 from authoring.reader_events_v2 ev2
      where ev2.work_id=p_work_id and ev2.episode_id=ep.next_ep_id
       and ev2.user_id=ev1.user_id and ev2.created_at>=v_since
     )
   ) end as cont_cnt
  from pub_eps ep
 )
 select coalesce(jsonb_agg(
  jsonb_build_object(
   'episodeId',m.id::text,
   'episodeNumber',m.episode_number,
   'title',m.title,
   'suppressed',(m.open_cnt < 5),
   'openReaders',case when m.open_cnt >= 5 then m.open_cnt else null end,
   'completeReaders',case when m.open_cnt >= 5 then m.comp_cnt else null end,
   'completionRatePct',case when m.open_cnt >= 5 then least(100.0,round((m.comp_cnt::numeric * 100.0)/m.open_cnt,1)) else null end,
   'nextEpisodeRetentionPct',case when m.open_cnt >= 5 and m.next_ep_id is not null
    then least(100.0,round((coalesce(m.cont_cnt,0)::numeric * 100.0)/m.open_cnt,1)) else null end,
   'dropOffPct',case when m.open_cnt >= 5 and m.next_ep_id is not null
    then round(100.0 - least(100.0,round((coalesce(m.cont_cnt,0)::numeric * 100.0)/m.open_cnt,1)),1) else null end
  ) order by m.episode_number asc
 ),'[]'::jsonb)
 into v_funnel
 from ep_metrics m;

 v_conversions:=authoring.stage44_work_conversions(p_work_id,v_since);
 v_paying_readers:=coalesce((v_conversions->>'payingReaders')::bigint,0);
 if v_unique_readers >= 5 then
  v_paid_conv_pct:=least(100.0,round((v_paying_readers::numeric * 100.0)/v_unique_readers,1));
  v_conversions:=v_conversions||jsonb_build_object('paidConversionRatePct',v_paid_conv_pct);
 else
  v_conversions:=v_conversions||jsonb_build_object('paidConversionRatePct',null);
 end if;

 select count(*) into v_ref_total
 from authoring.work_referral_events re
 where re.work_id=p_work_id and re.created_at>=v_since;

 select coalesce(jsonb_agg(
  jsonb_build_object(
   'channel',x.source_channel,
   'visits',x.cnt,
   'sharePct',case when v_ref_total > 0 then round((x.cnt::numeric * 100.0)/v_ref_total,1) else 0 end
  ) order by x.cnt desc,x.source_channel asc
 ),'[]'::jsonb)
 into v_referrals
 from (
  select re.source_channel,count(*) cnt
  from authoring.work_referral_events re
  where re.work_id=p_work_id and re.created_at>=v_since
  group by re.source_channel
 ) x;

 return jsonb_build_object(
  'workId',p_work_id::text,
  'workTitle',v_work_title,
  'periodDays',v_period_days,
  'minSample',5,
  'summary',jsonb_build_object(
   'state',case when v_unique_readers=0 then 'EMPTY' when v_unique_readers<5 then 'INSUFFICIENT' else 'READY' end,
   'privacySuppressed',(v_unique_readers > 0 and v_unique_readers < 5),
   'uniqueReaders',case when v_unique_readers=0 or v_unique_readers>=5 then v_unique_readers else null end,
   'favoritesCount',v_favorites,
   'subscribersCount',v_subscribers,
   'commentsCount',v_comments
  ),
  'funnel',v_funnel,
  'conversions',v_conversions,
  'referrals',jsonb_build_object('totalVisits',v_ref_total,'channels',v_referrals)
 );
end $$;
revoke all on function public.stage44_creator_analytics(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.stage44_creator_analytics(uuid,bigint,jsonb) to service_role;

-- ============================================================================
-- Part E: Public RPC 3 - stage44_creator_overview
-- ============================================================================
create or replace function public.stage44_creator_overview(p_user uuid,p_query jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_gate jsonb;
 v_author_id bigint;
 v_period_days integer := 30;
 v_since timestamptz;
 v_works jsonb := '[]'::jsonb;
 v_total_works integer := 0;
 v_total_rev bigint := 0;
 v_total_wuf bigint := 0;
 v_total_bundles bigint := 0;
 v_top_channel text;
 w_row record;
 v_conv jsonb;
 v_readers bigint;
 v_favs bigint;
begin
 v_gate:=authoring.stage44_owns_work(p_user,null);
 if v_gate ? 'error' then return v_gate; end if;
 v_author_id:=(v_gate->>'authorId')::bigint;

 if p_query is null or jsonb_typeof(p_query) is distinct from 'object'
  or (p_query-array['periodDays'])<>'{}'::jsonb then
  return jsonb_build_object('error','INVALID_ANALYTICS_QUERY','status',400);
 end if;
 if p_query ? 'periodDays' then
  if coalesce(p_query->>'periodDays','') !~ '^(7|14|30|90)$' then
   return jsonb_build_object('error','INVALID_ANALYTICS_QUERY','status',400);
  end if;
  v_period_days:=(p_query->>'periodDays')::integer;
 end if;

 v_since:=now()-make_interval(days=>v_period_days);

 for w_row in
  select w.id,w.title
  from public.works w
  where w.author_id=v_author_id
  order by w.id desc
  limit 20
 loop
  v_total_works:=v_total_works + 1;
  select count(distinct ev.user_id) into v_readers
  from authoring.reader_events_v2 ev
  where ev.work_id=w_row.id and ev.created_at>=v_since and ev.user_id is distinct from p_user;

  select count(*) into v_favs
  from authoring.reader_favorites rf
  where rf.work_id=w_row.id and rf.created_at>=v_since;

  v_conv:=authoring.stage44_work_conversions(w_row.id,v_since);
  v_total_rev:=v_total_rev + coalesce((v_conv->>'totalPointsRevenue')::bigint,0);
  v_total_wuf:=v_total_wuf + coalesce((v_conv->>'wufClaimCount')::bigint,0);
  v_total_bundles:=v_total_bundles + coalesce((v_conv->>'bundleOrderCount')::bigint,0);

  v_works:=v_works || jsonb_build_array(jsonb_build_object(
   'workId',w_row.id::text,
   'title',w_row.title,
   'uniqueReaders',case when v_readers=0 or v_readers>=5 then v_readers else null end,
   'privacySuppressed',(v_readers > 0 and v_readers < 5),
   'favoritesCount',v_favs,
   'totalPointsRevenue',coalesce((v_conv->>'totalPointsRevenue')::bigint,0),
   'wufClaimCount',coalesce((v_conv->>'wufClaimCount')::bigint,0),
   'bundleOrderCount',coalesce((v_conv->>'bundleOrderCount')::bigint,0)
  ));
 end loop;

 select re.source_channel into v_top_channel
 from authoring.work_referral_events re
 join public.works w on w.id=re.work_id
 where w.author_id=v_author_id and re.created_at>=v_since
 group by re.source_channel
 order by count(*) desc,re.source_channel asc
 limit 1;

 return jsonb_build_object(
  'periodDays',v_period_days,
  'minSample',5,
  'totalWorks',v_total_works,
  'totalPointsRevenue',v_total_rev,
  'totalWufClaims',v_total_wuf,
  'totalBundleOrders',v_total_bundles,
  'topChannel',v_top_channel,
  'works',v_works
 );
end $$;
revoke all on function public.stage44_creator_overview(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.stage44_creator_overview(uuid,jsonb) to service_role;

insert into authoring.migrations(version) values('authoring-038') on conflict(version) do nothing;
notify pgrst,'reload schema';
commit;
