begin;
-- Preserve historical orders, observation ingestion and treasury reporting.
create or replace function public.crypto_create_order(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if p_data->>'network'='BSC' or p_data->>'currency'='BNB'
  or p_data->>'assetCode' in ('BNB_BSC','USDC_BSC','USDT_BSC','USDC_SOLANA','USDT_SOLANA')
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

insert into authoring.migrations(version) values('launch-076') on conflict do nothing;
notify pgrst,'reload schema';
commit;
