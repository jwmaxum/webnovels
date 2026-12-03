begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-053') then
  raise exception 'Reviewed launch-053 prerequisite required';
 end if;
end $$;

create or replace function authoring.cms_policy_review(p_admin uuid,p_draft authoring.platform_policies)
returns jsonb language plpgsql stable set search_path='' set timezone='UTC' as $$
declare
 baseline jsonb;
 draft jsonb;
begin
 select item into baseline from jsonb_array_elements(public.stage46_public_notices_and_policies('policies',20)->'items') item
  where item->>'policyType'=p_draft.policy_type;
 draft:=jsonb_build_object('id',p_draft.id,'policyType',p_draft.policy_type,'versionLabel',p_draft.version_label,
  'title',p_draft.title,'body',p_draft.body,'effectiveAt',p_draft.effective_at,'updatedAt',p_draft.updated_at);
 return jsonb_build_object('draft',draft,'current',baseline,'canPublish',coalesce(p_draft.effective_at<=now(),true),
  'reviewToken',encode(sha256(convert_to(jsonb_build_array(p_admin,baseline,draft)::text,'UTF8')),'hex'));
end $$;
revoke all on function authoring.cms_policy_review(uuid,authoring.platform_policies) from public,anon,authenticated,service_role;

create or replace function public.stage46_admin_policies(p_admin uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 action_name text:=lower(coalesce(p_action,''));
 policy authoring.platform_policies;
 review jsonb;
begin
 if action_name in ('create','update','preview','publish','archive') then
  if p_admin is null then return jsonb_build_object('error','AUTH_REQUIRED','status',401); end if;
  if not authoring.stage46_has_perm(authoring.stage46_find_admin(p_admin),'SUPER_ADMIN') then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
  -- Preview and publish use the same lock as the other policy writes.
  perform pg_advisory_xact_lock(hashtextextended('webnovels:policy-publication',0));
  if action_name<>'create' then
   if coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    return jsonb_build_object('error','INVALID_POLICY','status',400);
   end if;
   select * into policy from authoring.platform_policies where id=(p_data->>'id')::uuid;
   if not found then return jsonb_build_object('error','POLICY_NOT_FOUND','status',404); end if;
   if action_name in ('update','preview','publish') and policy.status<>'DRAFT' then
    return jsonb_build_object('error','POLICY_VERSION_LOCKED','status',409);
   end if;
   if action_name in ('preview','publish') then
    review:=authoring.cms_policy_review(p_admin,policy);
    if action_name='preview' then return review; end if;
    if (review->>'canPublish')::boolean is not true then
     return jsonb_build_object('error','POLICY_EFFECTIVE_IN_FUTURE','status',409);
    end if;
    if p_data->>'reviewToken' is distinct from review->>'reviewToken' then
     return jsonb_build_object('error','POLICY_REVIEW_CHANGED','status',409);
    end if;
   end if;
   if action_name='archive' and policy.status='PUBLISHED' and policy.policy_type in ('TERMS','PRIVACY','REFUND','SETTLEMENT') then
    return jsonb_build_object('error','POLICY_REPLACEMENT_REQUIRED','status',409);
   end if;
  end if;
 end if;
 return authoring.stage46_admin_policies(p_admin,p_action,p_data);
end $$;
revoke all on function public.stage46_admin_policies(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage46_admin_policies(uuid,text,jsonb) to service_role;

create or replace function public.crypto_create_order(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if p_data->>'assetCode' in ('USDC_SOLANA','USDT_SOLANA')
  or ((p_data->>'network'='SOLANA' or p_data->>'chain'='SOLANA') and p_data->>'currency' in ('USDC','USDT')) then
  return jsonb_build_object('error','CRYPTO_ASSET_DISABLED','status',409);
 end if;
 if p_data->>'currency'='ETH' or p_data->>'assetCode'='ETH_ETH' then
  if (p_data->>'currency',p_data->>'assetCode',p_data->>'network',p_data->>'chain',p_data->>'decimals') is distinct from ('ETH','ETH_ETH','ETH','EVM','18') then
   return jsonb_build_object('error','INVALID_CRYPTO_ORDER','status',400);
  end if;
  if not authoring.eth_native_watch_ready() then
   return jsonb_build_object('error','DEPOSIT_TRACKER_DELAYED','status',503);
  end if;
 end if;
 if p_data->>'network' in (select authoring.delayed_wallet_networks()) then
  return jsonb_build_object('error','DEPOSIT_TRACKER_DELAYED','status',503);
 end if;
 return authoring.crypto_create_order_before_health(p_user,p_data);
end $$;
revoke all on function public.crypto_create_order(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crypto_create_order(uuid,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-054') on conflict do nothing;
notify pgrst,'reload schema';
commit;
