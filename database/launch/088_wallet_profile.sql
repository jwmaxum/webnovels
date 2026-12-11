begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-029') then raise exception 'Reviewed launch-029 required'; end if;
end $$;

-- Presentation preference only. Does not move funds, revoke sign-in rights or change a payout/order.
alter table authoring.member_wallets add column if not exists profile_selected_at timestamptz;
create or replace function authoring.wallet_json(w authoring.member_wallets)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object(
  'id',w.id,'chain',w.chain,'addressNormalized',w.address_normalized,'addressDisplay',w.address_display,
  'walletLabel',w.wallet_label,'providerHint',w.provider_hint,'verifiedAt',w.verified_at,
  'lastLoginAt',w.last_login_at,'createdAt',w.created_at,'profileSelectedAt',w.profile_selected_at
 )
$$;
revoke all on function authoring.wallet_json(authoring.member_wallets) from public,anon,authenticated,service_role;

create or replace function public.select_member_profile_wallet(p_user uuid,p_wallet uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected authoring.member_wallets;
begin
 if not coalesce(authoring.wallet_active_user(p_user),false) then return '{"status":403,"error":"ACCOUNT_INACTIVE"}';end if;
 perform pg_advisory_xact_lock(hashtextextended('profile-wallet:'||p_user::text,0));
 select * into selected from authoring.member_wallets where auth_user_id=p_user and id=p_wallet
  and revoked_at is null and verified_at is not null for update;
 if not found then return '{"status":404,"error":"WALLET_NOT_FOUND"}';end if;
 update authoring.member_wallets set profile_selected_at=null where auth_user_id=p_user and profile_selected_at is not null and id<>p_wallet;
 update authoring.member_wallets set profile_selected_at=clock_timestamp() where id=p_wallet and auth_user_id=p_user;
 return jsonb_build_object('walletId',p_wallet);
end $$;
revoke all on function public.select_member_profile_wallet(uuid,uuid) from public,anon,authenticated;
grant execute on function public.select_member_profile_wallet(uuid,uuid) to service_role;
insert into authoring.migrations(version) values('launch-088') on conflict do nothing;
notify pgrst,'reload schema';
commit;
