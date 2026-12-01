begin;
create or replace function authoring.delayed_wallet_networks() returns setof text
language sql stable security definer set search_path='' as $$
 select stream from authoring.crypto_watch_cursors where updated_at < now()-interval '8 minutes'
 or coalesce((position->>'ms')::numeric,(position->>'blockTimeMs')::numeric) <
 extract(epoch from now()-case when stream='ETH' then interval '40 minutes' else interval '15 minutes' end)*1000
$$;
revoke all on function authoring.delayed_wallet_networks() from public,anon,authenticated,service_role;

do $$ begin
 if to_regprocedure('authoring.crypto_create_order_before_health(uuid,jsonb)') is null then
  alter function public.crypto_create_order(uuid,jsonb) set schema authoring;
  alter function authoring.crypto_create_order(uuid,jsonb) rename to crypto_create_order_before_health;
 end if;
 if to_regprocedure('authoring.crypto_summary_before_health(uuid)') is null then
  alter function public.crypto_member_summary(uuid) set schema authoring;
  alter function authoring.crypto_member_summary(uuid) rename to crypto_summary_before_health;
 end if;
end $$;
revoke all on function authoring.crypto_create_order_before_health(uuid,jsonb),authoring.crypto_summary_before_health(uuid)
 from public,anon,authenticated,service_role;
create or replace function public.crypto_create_order(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if p_data->>'network' in (select authoring.delayed_wallet_networks()) then
  return jsonb_build_object('error','DEPOSIT_TRACKER_DELAYED','status',503);
 end if;
 return authoring.crypto_create_order_before_health(p_user,p_data);
end $$;
create or replace function public.crypto_member_summary(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select result || case when result ? 'error' then '{}'::jsonb else
 jsonb_build_object('watchDelayedNetworks',array(select authoring.delayed_wallet_networks())) end
 from (select authoring.crypto_summary_before_health(p_user) result) member
$$;
revoke all on function public.crypto_create_order(uuid,jsonb), public.crypto_member_summary(uuid) from public,anon,authenticated;
grant execute on function public.crypto_create_order(uuid,jsonb), public.crypto_member_summary(uuid) to service_role;
insert into authoring.migrations(version) values('launch-037') on conflict do nothing;
notify pgrst,'reload schema';
commit;
