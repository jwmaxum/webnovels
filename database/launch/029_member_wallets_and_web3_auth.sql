-- Stage 39 (launch-029): EVM / Tron / Solana verified wallet linking & Web3 wallet login.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regclass('authoring.migrations') is null
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed authoring prerequisites required for launch-029';
 end if;
end $$;

create table if not exists authoring.member_wallets(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null references auth.users(id) on delete cascade,
 chain text not null check(chain in ('EVM','TRON','SOLANA')),
 address_normalized text not null check(length(address_normalized) between 20 and 128),
 address_display text not null check(length(address_display) between 20 and 128),
 wallet_label text not null default '' check(char_length(wallet_label)<=40),
 provider_hint text not null default '' check(char_length(provider_hint)<=40),
 verified_at timestamptz not null default now(),
 last_login_at timestamptz,
 revoked_at timestamptz,
 created_at timestamptz not null default now()
);
create unique index if not exists member_wallets_active_addr_uidx
 on authoring.member_wallets(chain,address_normalized) where revoked_at is null;
create index if not exists member_wallets_user_idx
 on authoring.member_wallets(auth_user_id,revoked_at);

create table if not exists authoring.wallet_auth_challenges(
 id uuid primary key default gen_random_uuid(),
 purpose text not null check(purpose in ('LINK','LOGIN')),
 chain text not null check(chain in ('EVM','TRON','SOLANA')),
 address_normalized text not null check(length(address_normalized) between 20 and 128),
 auth_user_id uuid references auth.users(id) on delete cascade,
 nonce text not null unique check(nonce ~ '^[0-9a-f]{32,64}$'),
 message text not null check(length(message) between 20 and 2000),
 domain text not null check(length(domain) between 1 and 255),
 issued_at timestamptz not null default now(),
 expires_at timestamptz not null,
 consumed_at timestamptz,
 created_at timestamptz not null default now(),
 check((purpose='LINK' and auth_user_id is not null) or (purpose='LOGIN' and auth_user_id is null))
);
create index if not exists wallet_auth_challenges_rate_idx
 on authoring.wallet_auth_challenges(chain,address_normalized,created_at desc);

create table if not exists authoring.wallet_auth_events(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid references auth.users(id) on delete set null,
 wallet_id uuid references authoring.member_wallets(id) on delete set null,
 chain text not null check(chain in ('EVM','TRON','SOLANA')),
 address_normalized text not null check(length(address_normalized) between 20 and 128),
 action text not null check(action in ('CHALLENGE_ISSUED','WALLET_LINKED','WALLET_UNLINKED','WALLET_LOGIN_SUCCEEDED','WALLET_LOGIN_DENIED')),
 detail jsonb not null default '{}',
 created_at timestamptz not null default now()
);

alter table authoring.member_wallets enable row level security;
alter table authoring.wallet_auth_challenges enable row level security;
alter table authoring.wallet_auth_events enable row level security;
revoke all on authoring.member_wallets from public,anon,authenticated,service_role;
revoke all on authoring.wallet_auth_challenges from public,anon,authenticated,service_role;
revoke all on authoring.wallet_auth_events from public,anon,authenticated,service_role;
drop trigger if exists wallet_auth_events_immutable on authoring.wallet_auth_events;
create trigger wallet_auth_events_immutable
 before update or delete on authoring.wallet_auth_events
 for each row execute function authoring.workflow_immutable();

create or replace function authoring.wallet_active_user(p_user uuid)
returns boolean language sql stable set search_path='' as $$
 select p_user is not null
  and exists(select 1 from auth.users u where u.id=p_user and u.email_confirmed_at is not null
   and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now()))
  and not exists(select 1 from public.readers r where r.auth_user_id=p_user and r.status::text is distinct from 'ACTIVE')
  and not exists(select 1 from public.authors a where a.auth_user_id=p_user and a.status::text is distinct from 'APPROVED')
  and not exists(select 1 from public.admin_users m where m.auth_user_id=p_user and m.is_active is distinct from true)
  and (
   exists(select 1 from public.readers r where r.auth_user_id=p_user)
   or exists(select 1 from public.authors a where a.auth_user_id=p_user)
   or exists(select 1 from public.admin_users m where m.auth_user_id=p_user)
  )
$$;
revoke all on function authoring.wallet_active_user(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.wallet_json(w authoring.member_wallets)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object(
  'id',w.id,'chain',w.chain,'addressNormalized',w.address_normalized,'addressDisplay',w.address_display,
  'walletLabel',w.wallet_label,'providerHint',w.provider_hint,'verifiedAt',w.verified_at,
  'lastLoginAt',w.last_login_at,'createdAt',w.created_at
 )
$$;
revoke all on function authoring.wallet_json(authoring.member_wallets) from public,anon,authenticated,service_role;

create or replace function public.member_wallet_challenge(
 p_user uuid,p_purpose text,p_chain text,p_address_normalized text,
 p_domain text,p_nonce text,p_message text,p_ttl_seconds integer default 300
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_recent integer; v_owner uuid; v_active_count integer; v_expires timestamptz;
 ch authoring.wallet_auth_challenges;
begin
 if coalesce(p_purpose,'') not in ('LINK','LOGIN')
  or coalesce(p_chain,'') not in ('EVM','TRON','SOLANA')
  or length(coalesce(p_address_normalized,'')) not between 20 and 128
  or length(coalesce(p_domain,'')) not between 1 and 255
  or coalesce(p_nonce,'') !~ '^[0-9a-f]{32,64}$'
  or length(coalesce(p_message,'')) not between 20 and 2000
  or p_ttl_seconds is null or p_ttl_seconds not between 60 and 900 then
  return jsonb_build_object('error','INVALID_WALLET_CHALLENGE','status',400);
 end if;

 select count(*)::integer into v_recent from authoring.wallet_auth_challenges
 where chain=p_chain and address_normalized=p_address_normalized and created_at>now()-interval '10 minutes';
 if v_recent>=10 then
  return jsonb_build_object('error','RATE_LIMITED','status',429);
 end if;

 if p_purpose='LINK' then
  if not authoring.wallet_active_user(p_user) then
   return jsonb_build_object('error',case when p_user is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
    'status',case when p_user is null then 401 else 403 end);
  end if;
  select auth_user_id into v_owner from authoring.member_wallets
  where chain=p_chain and address_normalized=p_address_normalized and revoked_at is null;
  if v_owner is not null and v_owner<>p_user then
   return jsonb_build_object('error','WALLET_ALREADY_LINKED_OTHER','status',409);
  end if;
  if v_owner is null then
   select count(*)::integer into v_active_count from authoring.member_wallets
   where auth_user_id=p_user and revoked_at is null;
   if v_active_count>=6 then
    return jsonb_build_object('error','WALLET_LIMIT_REACHED','status',409);
   end if;
  end if;
 else
  if p_user is not null then
   return jsonb_build_object('error','INVALID_WALLET_CHALLENGE','status',400);
  end if;
  select auth_user_id into v_owner from authoring.member_wallets
  where chain=p_chain and address_normalized=p_address_normalized and revoked_at is null;
  if v_owner is null then
   return jsonb_build_object('error','WALLET_NOT_LINKED','status',404);
  end if;
  if not authoring.wallet_active_user(v_owner) then
   return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
  end if;
 end if;

 v_expires:=now()+(p_ttl_seconds*interval '1 second');
 insert into authoring.wallet_auth_challenges(purpose,chain,address_normalized,auth_user_id,nonce,message,domain,expires_at)
 values(p_purpose,p_chain,p_address_normalized,case when p_purpose='LINK' then p_user else null end,p_nonce,p_message,p_domain,v_expires)
 returning * into ch;

 insert into authoring.wallet_auth_events(auth_user_id,chain,address_normalized,action,detail)
 values(case when p_purpose='LINK' then p_user else v_owner end,p_chain,p_address_normalized,'CHALLENGE_ISSUED',
  jsonb_build_object('purpose',p_purpose,'challengeId',ch.id));

 return jsonb_build_object(
  'challengeId',ch.id,'purpose',ch.purpose,'chain',ch.chain,'address',ch.address_normalized,
  'nonce',ch.nonce,'message',ch.message,'expiresAt',ch.expires_at
 );
end $$;
revoke all on function public.member_wallet_challenge(uuid,text,text,text,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.member_wallet_challenge(uuid,text,text,text,text,text,text,integer) to service_role;

create or replace function public.member_wallet_read_challenge(p_challenge_id uuid,p_purpose text,p_user uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare ch authoring.wallet_auth_challenges;
begin
 if p_challenge_id is null or coalesce(p_purpose,'') not in ('LINK','LOGIN') then
  return jsonb_build_object('error','WALLET_CHALLENGE_EXPIRED','status',400);
 end if;
 select * into ch from authoring.wallet_auth_challenges where id=p_challenge_id;
 if not found or ch.purpose<>p_purpose or ch.consumed_at is not null or ch.expires_at<=now() then
  return jsonb_build_object('error','WALLET_CHALLENGE_EXPIRED','status',400);
 end if;
 if p_purpose='LINK' and (p_user is null or ch.auth_user_id is distinct from p_user) then
  return jsonb_build_object('error','WALLET_CHALLENGE_EXPIRED','status',400);
 end if;
 return jsonb_build_object(
  'challengeId',ch.id,'purpose',ch.purpose,'chain',ch.chain,
  'addressNormalized',ch.address_normalized,'message',ch.message,'domain',ch.domain,'expiresAt',ch.expires_at
 );
end $$;
revoke all on function public.member_wallet_read_challenge(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.member_wallet_read_challenge(uuid,text,uuid) to service_role;

create or replace function public.member_wallet_consume_link(
 p_user uuid,p_challenge_id uuid,p_chain text,p_address_normalized text,
 p_address_display text,p_label text default '',p_provider text default ''
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 ch authoring.wallet_auth_challenges;
 w authoring.member_wallets;
 v_active_count integer;
 v_label text:=left(trim(coalesce(p_label,'')),40);
 v_provider text:=left(trim(coalesce(p_provider,'')),40);
begin
 if not authoring.wallet_active_user(p_user) then
  return jsonb_build_object('error',case when p_user is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
   'status',case when p_user is null then 401 else 403 end);
 end if;
 select * into ch from authoring.wallet_auth_challenges where id=p_challenge_id for update;
 if not found or ch.purpose<>'LINK' or ch.auth_user_id is distinct from p_user
  or ch.chain<>p_chain or ch.address_normalized<>p_address_normalized
  or ch.consumed_at is not null or ch.expires_at<=now() then
  return jsonb_build_object('error','WALLET_CHALLENGE_EXPIRED','status',400);
 end if;
 update authoring.wallet_auth_challenges set consumed_at=now() where id=ch.id;

 perform pg_advisory_xact_lock(hashtextextended('member-wallets:'||p_chain||':'||p_address_normalized,0));
 select * into w from authoring.member_wallets
 where chain=p_chain and address_normalized=p_address_normalized and revoked_at is null for update;

 if found then
  if w.auth_user_id<>p_user then
   return jsonb_build_object('error','WALLET_ALREADY_LINKED_OTHER','status',409);
  end if;
  update authoring.member_wallets set
   address_display=coalesce(nullif(p_address_display,''),address_display),
   wallet_label=case when v_label<>'' then v_label else wallet_label end,
   provider_hint=case when v_provider<>'' then v_provider else provider_hint end,
   verified_at=now()
  where id=w.id returning * into w;
  insert into authoring.wallet_auth_events(auth_user_id,wallet_id,chain,address_normalized,action,detail)
  values(p_user,w.id,w.chain,w.address_normalized,'WALLET_LINKED',jsonb_build_object('alreadyLinked',true,'challengeId',ch.id));
  return jsonb_build_object('wallet',authoring.wallet_json(w),'alreadyLinked',true);
 end if;

 select count(*)::integer into v_active_count from authoring.member_wallets
 where auth_user_id=p_user and revoked_at is null;
 if v_active_count>=6 then
  return jsonb_build_object('error','WALLET_LIMIT_REACHED','status',409);
 end if;

 insert into authoring.member_wallets(auth_user_id,chain,address_normalized,address_display,wallet_label,provider_hint,verified_at)
 values(p_user,p_chain,p_address_normalized,p_address_display,v_label,v_provider,now())
 returning * into w;

 insert into authoring.wallet_auth_events(auth_user_id,wallet_id,chain,address_normalized,action,detail)
 values(p_user,w.id,w.chain,w.address_normalized,'WALLET_LINKED',jsonb_build_object('alreadyLinked',false,'challengeId',ch.id));

 return jsonb_build_object('wallet',authoring.wallet_json(w),'alreadyLinked',false);
end $$;
revoke all on function public.member_wallet_consume_link(uuid,uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.member_wallet_consume_link(uuid,uuid,text,text,text,text,text) to service_role;

create or replace function public.member_wallet_consume_login(
 p_challenge_id uuid,p_chain text,p_address_normalized text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 ch authoring.wallet_auth_challenges;
 w authoring.member_wallets;
 v_email text;
begin
 select * into ch from authoring.wallet_auth_challenges where id=p_challenge_id for update;
 if not found or ch.purpose<>'LOGIN' or ch.chain<>p_chain or ch.address_normalized<>p_address_normalized
  or ch.consumed_at is not null or ch.expires_at<=now() then
  return jsonb_build_object('error','WALLET_CHALLENGE_EXPIRED','status',400);
 end if;
 update authoring.wallet_auth_challenges set consumed_at=now() where id=ch.id;

 select * into w from authoring.member_wallets
 where chain=p_chain and address_normalized=p_address_normalized and revoked_at is null for update;
 if not found then
  insert into authoring.wallet_auth_events(chain,address_normalized,action,detail)
  values(p_chain,p_address_normalized,'WALLET_LOGIN_DENIED',jsonb_build_object('reason','WALLET_NOT_LINKED','challengeId',ch.id));
  return jsonb_build_object('error','WALLET_NOT_LINKED','status',404);
 end if;

 select u.email into v_email from auth.users u where u.id=w.auth_user_id;
 if not authoring.wallet_active_user(w.auth_user_id) or coalesce(v_email,'')='' then
  insert into authoring.wallet_auth_events(auth_user_id,wallet_id,chain,address_normalized,action,detail)
  values(w.auth_user_id,w.id,w.chain,w.address_normalized,'WALLET_LOGIN_DENIED',jsonb_build_object('reason','ACCOUNT_INACTIVE','challengeId',ch.id));
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;

 update authoring.member_wallets set last_login_at=now() where id=w.id returning * into w;
 insert into authoring.wallet_auth_events(auth_user_id,wallet_id,chain,address_normalized,action,detail)
 values(w.auth_user_id,w.id,w.chain,w.address_normalized,'WALLET_LOGIN_SUCCEEDED',jsonb_build_object('challengeId',ch.id));

 return jsonb_build_object('authUserId',w.auth_user_id,'email',v_email,'wallet',authoring.wallet_json(w));
end $$;
revoke all on function public.member_wallet_consume_login(uuid,text,text) from public,anon,authenticated;
grant execute on function public.member_wallet_consume_login(uuid,text,text) to service_role;

create or replace function public.member_wallets_manage(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare items jsonb; w authoring.member_wallets; v_wid uuid;
begin
 if not authoring.wallet_active_user(p_user) then
  return jsonb_build_object('error',case when p_user is null then 'AUTH_REQUIRED' else 'ACCOUNT_INACTIVE' end,
   'status',case when p_user is null then 401 else 403 end);
 end if;
 if coalesce(p_action,'') not in ('list','unlink') or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_ACTION','status',400);
 end if;
 if p_action='list' then
  if p_data<>'{}'::jsonb then return jsonb_build_object('error','INVALID_REQUEST','status',400); end if;
  select coalesce(jsonb_agg(authoring.wallet_json(mw) order by mw.created_at desc,mw.id),'[]'::jsonb) into items
  from authoring.member_wallets mw where mw.auth_user_id=p_user and mw.revoked_at is null;
  return jsonb_build_object('wallets',items);
 end if;
 if (p_data-array['walletId'])<>'{}'::jsonb
  or coalesce(p_data->>'walletId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  return jsonb_build_object('error','INVALID_WALLET_ID','status',400);
 end if;
 v_wid:=(p_data->>'walletId')::uuid;
 update authoring.member_wallets set revoked_at=now()
 where id=v_wid and auth_user_id=p_user and revoked_at is null returning * into w;
 if not found then
  return jsonb_build_object('error','WALLET_NOT_FOUND','status',404);
 end if;
 insert into authoring.wallet_auth_events(auth_user_id,wallet_id,chain,address_normalized,action,detail)
 values(p_user,w.id,w.chain,w.address_normalized,'WALLET_UNLINKED','{}'::jsonb);
 return jsonb_build_object('unlinked',true,'walletId',w.id);
end $$;
revoke all on function public.member_wallets_manage(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.member_wallets_manage(uuid,text,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-029') on conflict do nothing;
notify pgrst,'reload schema';
commit;
