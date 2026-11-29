-- Stage 46 (launch-033): Unified Admin CMS, Notices/Policies CMS,
-- Global Identifier Jump Lookup, and Crypto/Settlement Finance Overview.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regclass('authoring.migrations') is null
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed authoring prerequisites required for launch-033';
 end if;
end $$;

-- ============================================================================
-- Part A: Private notices, policies, and append-only CMS audit tables
-- ============================================================================
create table if not exists authoring.platform_notices(
 id uuid primary key default gen_random_uuid(),
 category text not null check(category in ('GENERAL','MAINTENANCE','EVENT','POLICY')),
 title text not null check(char_length(btrim(title)) between 2 and 120),
 body text not null check(char_length(btrim(body)) between 2 and 20000),
 is_pinned boolean not null default false,
 status text not null default 'DRAFT' check(status in ('DRAFT','PUBLISHED','ARCHIVED')),
 published_at timestamptz,
 created_by uuid not null references auth.users(id),
 updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists platform_notices_status_pinned_idx
 on authoring.platform_notices(status,is_pinned desc,published_at desc,created_at desc);

create table if not exists authoring.platform_policies(
 id uuid primary key default gen_random_uuid(),
 policy_type text not null check(policy_type in ('TERMS','PRIVACY','REFUND','SETTLEMENT','YOUTH')),
 version_label text not null check(version_label ~ '^[A-Za-z0-9._-]{1,32}$'),
 title text not null check(char_length(btrim(title)) between 2 and 120),
 body text not null check(char_length(btrim(body)) between 10 and 100000),
 effective_at timestamptz,
 status text not null default 'DRAFT' check(status in ('DRAFT','PUBLISHED','ARCHIVED')),
 published_at timestamptz,
 created_by uuid not null references auth.users(id),
 updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(policy_type,version_label)
);
create index if not exists platform_policies_type_status_idx
 on authoring.platform_policies(policy_type,status,published_at desc,created_at desc);

create table if not exists authoring.platform_cms_audit(
 id uuid primary key default gen_random_uuid(),
 actor_user_id uuid not null references auth.users(id),
 entity_type text not null check(entity_type in ('NOTICE','POLICY')),
 entity_id uuid not null,
 action text not null check(action in ('CREATE','UPDATE','PUBLISH','ARCHIVE')),
 reason text not null check(char_length(btrim(reason)) between 3 and 500),
 snapshot jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create index if not exists platform_cms_audit_entity_idx
 on authoring.platform_cms_audit(entity_type,created_at desc);

drop trigger if exists platform_cms_audit_immutable on authoring.platform_cms_audit;
create trigger platform_cms_audit_immutable
 before update or delete on authoring.platform_cms_audit
 for each row execute function authoring.workflow_immutable();

alter table authoring.platform_notices enable row level security;
alter table authoring.platform_policies enable row level security;
alter table authoring.platform_cms_audit enable row level security;

revoke all on table authoring.platform_notices from public,anon,authenticated,service_role;
revoke all on table authoring.platform_policies from public,anon,authenticated,service_role;
revoke all on table authoring.platform_cms_audit from public,anon,authenticated,service_role;

-- ============================================================================
-- Part B: Private helper functions (authoring schema, zero public grant)
-- ============================================================================
create or replace function authoring.stage46_find_admin(p_admin uuid)
returns public.admin_users language plpgsql stable set search_path='' as $$
declare
 v_row public.admin_users;
begin
 if p_admin is null then
  return null;
 end if;
 select m.* into v_row
  from public.admin_users m
  join auth.users u on u.id=m.auth_user_id
  where m.auth_user_id=p_admin
   and m.is_active is true
   and coalesce(u.is_anonymous,false)=false
   and (u.banned_until is null or u.banned_until<=now());
 return v_row;
end $$;
revoke all on function authoring.stage46_find_admin(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.stage46_has_perm(p_row public.admin_users, p_perm text)
returns boolean language plpgsql immutable set search_path='' as $$
begin
 if p_row.id is null or p_row.is_active is distinct from true then
  return false;
 end if;
 if p_row.role='SUPER_ADMIN' then
  return true;
 end if;
 if p_perm is null or p_perm='' then
  return true;
 end if;
 if p_perm='SUPER_ADMIN' then
  return false;
 end if;
 return coalesce(p_row.permissions,'[]'::jsonb) ? p_perm;
end $$;
revoke all on function authoring.stage46_has_perm(public.admin_users,text) from public,anon,authenticated,service_role;

create or replace function authoring.stage46_valid_text(
 p_val text, p_min integer, p_max integer, p_multiline boolean default false
) returns boolean language plpgsql immutable set search_path='' as $$
declare
 v_trimmed text;
 v_clean text;
begin
 if p_val is null then
  return false;
 end if;
 v_trimmed:=btrim(p_val);
 if char_length(v_trimmed) not between p_min and p_max then
  return false;
 end if;
 if position('<' in p_val)>0 or position('>' in p_val)>0 then
  return false;
 end if;
 v_clean:=case when p_multiline then regexp_replace(p_val,E'[\\r\\n\\t]','','g') else p_val end;
 if v_clean ~ '[[:cntrl:]]' then
  return false;
 end if;
 return true;
end $$;
revoke all on function authoring.stage46_valid_text(text,integer,integer,boolean) from public,anon,authenticated,service_role;

-- ============================================================================
-- Part C: Public SECURITY DEFINER RPCs (service_role only)
-- ============================================================================
create or replace function public.stage46_admin_jump(p_admin uuid, p_query text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_admin public.admin_users;
 v_raw text;
 v_prefix text:=null;
 v_term text;
 v_like text;
 v_is_num boolean:=false;
 v_is_uuid boolean:=false;
 v_num bigint;
 v_matches jsonb:='[]'::jsonb;
 v_extra jsonb;
begin
 if p_admin is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 v_admin:=authoring.stage46_find_admin(p_admin);
 if v_admin.id is null then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;

 v_raw:=btrim(coalesce(p_query,''));
 if not authoring.stage46_valid_text(v_raw,1,160,false) then
  return jsonb_build_object('error','INVALID_JUMP_QUERY','status',400);
 end if;

 if v_raw ~* '^(work|ep|episode|user|reader|author|tx|order|stmt|statement|wallet):(.+)$' then
  v_prefix:=lower(split_part(v_raw,':',1));
  v_term:=btrim(substr(v_raw,position(':' in v_raw)+1));
  if char_length(v_term)<1 then
   return jsonb_build_object('error','INVALID_JUMP_QUERY','status',400);
  end if;
 else
  v_term:=v_raw;
 end if;

 v_is_num:=v_term ~ '^[1-9][0-9]{0,18}$';
 if v_is_num then
  begin
   v_num:=v_term::bigint;
  exception when others then
   v_is_num:=false;
  end;
 end if;
 v_is_uuid:=v_term ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
 v_like:='%' || replace(replace(replace(lower(v_term),'\','\\'),'%','\%'),'_','\_') || '%';

 -- 1. Works
 if (v_prefix is null or v_prefix='work') and (
  authoring.stage46_has_perm(v_admin,'CONTENT_METADATA_READ')
  or authoring.stage46_has_perm(v_admin,'WORK_MGMT')
  or authoring.stage46_has_perm(v_admin,'CURATION_WRITE')
 ) then
  select coalesce(jsonb_agg(item),'[]'::jsonb) into v_extra from (
   select jsonb_build_object(
    'kind','WORK',
    'id',w.id::text,
    'label',coalesce(w.title,'작품 #'||w.id::text),
    'detail',coalesce(wa.pen_name,'작가 #'||w.author_id::text)||' · '||coalesce(w.status,'DRAFT'),
    'href','/admin/content?tab=works&workId='||w.id::text
   ) as item
   from public.works w
   left join public.authors wa on wa.id=w.author_id
   where (v_is_num and w.id=v_num)
    or lower(coalesce(w.title,'')) like v_like escape '\'
    or lower(coalesce(wa.pen_name,'')) like v_like escape '\'
   order by (case when v_is_num and w.id=v_num then 0 else 1 end), w.id desc
   limit 5
  ) q;
  v_matches:=v_matches || v_extra;
 end if;

 -- 2. Episodes
 if (v_prefix is null or v_prefix in ('ep','episode')) and (
  authoring.stage46_has_perm(v_admin,'CONTENT_METADATA_READ')
  or authoring.stage46_has_perm(v_admin,'EPISODE_MGMT')
 ) then
  select coalesce(jsonb_agg(item),'[]'::jsonb) into v_extra from (
   select jsonb_build_object(
    'kind','EPISODE',
    'id',e.id::text,
    'label','['||e.episode_number::text||'화] '||coalesce(e.title,'무제'),
    'detail','작품 #'||e.work_id::text||' · '||coalesce(e.status,'DRAFT'),
    'href','/admin/content?tab=episodes&episodeId='||e.id::text
   ) as item
   from public.episodes e
   where (v_is_num and e.id=v_num)
    or lower(coalesce(e.title,'')) like v_like escape '\'
   order by (case when v_is_num and e.id=v_num then 0 else 1 end), e.id desc
   limit 5
  ) q;
  v_matches:=v_matches || v_extra;
 end if;

 -- 3. Readers
 if (v_prefix is null or v_prefix in ('user','reader')) and (
  authoring.stage46_has_perm(v_admin,'ACCOUNTS_READ')
  or authoring.stage46_has_perm(v_admin,'USER_MGMT')
 ) then
  select coalesce(jsonb_agg(item),'[]'::jsonb) into v_extra from (
   select jsonb_build_object(
    'kind','READER',
    'id',r.id::text,
    'label',coalesce(r.nickname,r.username,'독자'),
    'detail','독자 · '||coalesce(r.status,'ACTIVE'),
    'href','/admin/members?kind=reader&accountId='||r.id::text
   ) as item
   from public.readers r
   left join auth.users u on u.id=r.auth_user_id
   where (v_is_uuid and (r.id::text=lower(v_term) or r.auth_user_id=v_term::uuid))
    or lower(coalesce(r.nickname,'')) like v_like escape '\'
    or lower(coalesce(r.username,'')) like v_like escape '\'
    or lower(coalesce(u.email,''))=lower(v_term)
   order by r.created_at desc nulls last
   limit 5
  ) q;
  v_matches:=v_matches || v_extra;
 end if;

 -- 4. Authors
 if (v_prefix is null or v_prefix in ('user','author')) and (
  authoring.stage46_has_perm(v_admin,'ACCOUNTS_READ')
  or authoring.stage46_has_perm(v_admin,'CREATOR_MGMT')
 ) then
  select coalesce(jsonb_agg(item),'[]'::jsonb) into v_extra from (
   select jsonb_build_object(
    'kind','AUTHOR',
    'id',a.id::text,
    'label',coalesce(a.pen_name,'작가 #'||a.id::text),
    'detail','작가 #'||a.id::text||' · '||coalesce(a.status,'PENDING'),
    'href','/admin/members?kind=author&accountId='||a.id::text
   ) as item
   from public.authors a
   left join auth.users u on u.id=a.auth_user_id
   where (v_is_num and a.id=v_num)
    or (v_is_uuid and a.auth_user_id=v_term::uuid)
    or lower(coalesce(a.pen_name,'')) like v_like escape '\'
    or lower(coalesce(u.email,''))=lower(v_term)
   order by a.id desc
   limit 5
  ) q;
  v_matches:=v_matches || v_extra;
 end if;

 -- 5. Crypto Deposit Orders, Verified Deposits, Unmatched Deposits, Member Wallets (SUPER_ADMIN only)
 if v_admin.role='SUPER_ADMIN' then
  if (v_prefix is null or v_prefix='order') and to_regclass('authoring.crypto_deposit_orders') is not null then
   execute $sql$
    select coalesce(jsonb_agg(item),'[]'::jsonb) from (
     select jsonb_build_object(
      'kind','CRYPTO_ORDER',
      'id',o.id::text,
      'label',o.currency||' '||o.expected_amount_decimal||' ('||o.network||')',
      'detail','주문 · '||o.status||' · ₩'||o.krw_amount::text,
      'href','/admin/finance?tab=payments'
     ) as item
     from authoring.crypto_deposit_orders o
     where ($1 and (o.id=lower($3)::uuid or o.auth_user_id=lower($3)::uuid))
      or upper(o.asset_code)=upper($3)
      or upper(o.currency)=upper($3)
     order by o.created_at desc
     limit 5
    ) q
   $sql$ into v_extra using v_is_uuid, v_like, v_term;
   v_matches:=v_matches || coalesce(v_extra,'[]'::jsonb);
  end if;

  if (v_prefix is null or v_prefix in ('tx','order')) and to_regclass('authoring.crypto_deposits') is not null then
   execute $sql$
    select coalesce(jsonb_agg(item),'[]'::jsonb) from (
     select jsonb_build_object(
      'kind','CRYPTO_DEPOSIT',
      'id',d.id::text,
      'label',d.currency||' +'||d.credited_points::text||'P ('||d.network||')',
      'detail','tx '||left(d.tx_hash,22)||' · from '||left(d.from_address,18),
      'href','/admin/finance?tab=payments'
     ) as item
     from authoring.crypto_deposits d
     where ($1 and (d.order_id=lower($3)::uuid or d.auth_user_id=lower($3)::uuid))
      or lower(d.tx_hash) like $2 escape '\'
      or lower(d.from_address) like $2 escape '\'
     order by d.created_at desc
     limit 5
    ) q
   $sql$ into v_extra using v_is_uuid, v_like, v_term;
   v_matches:=v_matches || coalesce(v_extra,'[]'::jsonb);
  end if;

  if (v_prefix is null or v_prefix in ('tx','order')) and to_regclass('authoring.crypto_unmatched_deposits') is not null then
   execute $sql$
    select coalesce(jsonb_agg(item),'[]'::jsonb) from (
     select jsonb_build_object(
      'kind','UNMATCHED_DEPOSIT',
      'id',u.id::text,
      'label','미매칭 입금 · '||u.currency||' ('||u.status||')',
      'detail','tx '||left(u.tx_hash,22)||' · '||u.reason,
      'href','/admin/finance?tab=reconciliation'
     ) as item
     from authoring.crypto_unmatched_deposits u
     where ($1 and (u.id=lower($3)::uuid or u.order_id=lower($3)::uuid))
      or lower(u.tx_hash) like $2 escape '\'
      or lower(u.from_address) like $2 escape '\'
     order by u.created_at desc
     limit 5
    ) q
   $sql$ into v_extra using v_is_uuid, v_like, v_term;
   v_matches:=v_matches || coalesce(v_extra,'[]'::jsonb);
  end if;

  if (v_prefix is null or v_prefix in ('wallet','user')) and to_regclass('authoring.member_wallets') is not null then
   execute $sql$
    select coalesce(jsonb_agg(item),'[]'::jsonb) from (
     select jsonb_build_object(
      'kind','MEMBER_WALLET',
      'id',w.id::text,
      'label',w.chain||' 지갑 · '||w.address_display,
      'detail',case when w.revoked_at is null then '연결 활성' else '연결 해제' end,
      'href','/admin/finance?tab=payments'
     ) as item
     from authoring.member_wallets w
     where ($1 and (w.id=lower($3)::uuid or w.auth_user_id=lower($3)::uuid))
      or lower(w.address_normalized) like $2 escape '\'
      or lower(w.address_display) like $2 escape '\'
     order by w.created_at desc
     limit 5
    ) q
   $sql$ into v_extra using v_is_uuid, v_like, v_term;
   v_matches:=v_matches || coalesce(v_extra,'[]'::jsonb);
  end if;
 end if;

 -- 6. Settlement Statements (SETTLEMENTS_READ / AUTHOR_SETTLEMENT / SUPER_ADMIN)
 if (v_prefix is null or v_prefix in ('stmt','statement','tx','author'))
  and (authoring.stage46_has_perm(v_admin,'SETTLEMENTS_READ') or authoring.stage46_has_perm(v_admin,'AUTHOR_SETTLEMENT'))
  and to_regclass('authoring.settlement_statements') is not null then
  execute $sql$
   select coalesce(jsonb_agg(item),'[]'::jsonb) from (
    select jsonb_build_object(
     'kind','SETTLEMENT_STATEMENT',
     'id',s.id::text,
     'label','정산명세서 '||s.period_ym||' · 작가 #'||s.author_id::text,
     'detail',s.status||' · '||s.payout_currency||' · ₩'||s.net_payable_krw::text,
     'href','/admin/finance?tab=payouts'
    ) as item
    from authoring.settlement_statements s
    where ($1 and s.id=lower($4)::uuid)
     or ($2 and s.author_id=$5)
     or s.period_ym=$4
     or lower(coalesce(s.payout_ref,'')) like $3 escape '\'
     or lower(coalesce(s.payout_wallet_address,'')) like $3 escape '\'
    order by s.created_at desc
    limit 5
   ) q
  $sql$ into v_extra using v_is_uuid, v_is_num, v_like, v_term, v_num;
  v_matches:=v_matches || coalesce(v_extra,'[]'::jsonb);
 end if;

 select coalesce(jsonb_agg(elem),'[]'::jsonb) into v_matches
  from (select elem from jsonb_array_elements(v_matches) elem limit 20) capped;

 return jsonb_build_object('query',v_raw,'matches',v_matches);
end $$;
revoke all on function public.stage46_admin_jump(uuid,text) from public,anon,authenticated;
grant execute on function public.stage46_admin_jump(uuid,text) to service_role;

create or replace function public.stage46_admin_notices(
 p_admin uuid, p_action text, p_data jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_admin public.admin_users;
 v_action text:=lower(coalesce(p_action,''));
 v_id uuid;
 v_row authoring.platform_notices;
 v_cat text;
 v_title text;
 v_body text;
 v_pinned boolean;
 v_reason text;
 v_list jsonb;
 v_audit jsonb;
begin
 if p_admin is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 v_admin:=authoring.stage46_find_admin(p_admin);
 if v_admin.id is null then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if v_action not in ('list','create','update','publish','archive') then
  return jsonb_build_object('error','INVALID_NOTICE','status',400);
 end if;
 if v_action='list' then
  if not (authoring.stage46_has_perm(v_admin,'OPERATIONS_READ')
   or authoring.stage46_has_perm(v_admin,'CONTENT_METADATA_READ')
   or authoring.stage46_has_perm(v_admin,'CURATION_WRITE')
   or authoring.stage46_has_perm(v_admin,'WORK_MGMT')) then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
 else
  if not authoring.stage46_has_perm(v_admin,'CURATION_WRITE') then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
  if p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
   return jsonb_build_object('error','INVALID_NOTICE','status',400);
  end if;
  v_reason:=btrim(coalesce(p_data->>'reason',''));
  if not authoring.stage46_valid_text(v_reason,3,500,false) then
   return jsonb_build_object('error','INVALID_NOTICE','status',400);
  end if;
 end if;

 if v_action in ('create','update') then
  v_cat:=coalesce(p_data->>'category','GENERAL');
  v_title:=p_data->>'title';
  v_body:=p_data->>'body';
  v_pinned:=coalesce((p_data->>'isPinned')::boolean,false);
  if v_cat not in ('GENERAL','MAINTENANCE','EVENT','POLICY')
   or not authoring.stage46_valid_text(v_title,2,120,false)
   or not authoring.stage46_valid_text(v_body,2,20000,true) then
   return jsonb_build_object('error','INVALID_NOTICE','status',400);
  end if;
 end if;

 if v_action='create' then
  insert into authoring.platform_notices(category,title,body,is_pinned,status,created_by,updated_by)
   values(v_cat,btrim(v_title),btrim(v_body),v_pinned,'DRAFT',p_admin,p_admin)
   returning * into v_row;
  insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
   values(p_admin,'NOTICE',v_row.id,'CREATE',v_reason,jsonb_build_object('title',v_row.title,'category',v_row.category,'status',v_row.status));
 elsif v_action in ('update','publish','archive') then
  if coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_NOTICE','status',400);
  end if;
  v_id:=(p_data->>'id')::uuid;
  select * into v_row from authoring.platform_notices where id=v_id for update;
  if v_row.id is null then
   return jsonb_build_object('error','NOTICE_NOT_FOUND','status',404);
  end if;
  if v_action='update' then
   update authoring.platform_notices
    set category=v_cat,title=btrim(v_title),body=btrim(v_body),is_pinned=v_pinned,updated_by=p_admin,updated_at=now()
    where id=v_id returning * into v_row;
   insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
    values(p_admin,'NOTICE',v_row.id,'UPDATE',v_reason,jsonb_build_object('title',v_row.title,'category',v_row.category,'status',v_row.status));
  elsif v_action='publish' then
   update authoring.platform_notices
    set status='PUBLISHED',published_at=coalesce(published_at,now()),updated_by=p_admin,updated_at=now()
    where id=v_id returning * into v_row;
   insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
    values(p_admin,'NOTICE',v_row.id,'PUBLISH',v_reason,jsonb_build_object('title',v_row.title,'status',v_row.status));
  else
   update authoring.platform_notices
    set status='ARCHIVED',updated_by=p_admin,updated_at=now()
    where id=v_id returning * into v_row;
   insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
    values(p_admin,'NOTICE',v_row.id,'ARCHIVE',v_reason,jsonb_build_object('title',v_row.title,'status',v_row.status));
  end if;
 end if;

 select coalesce(jsonb_agg(jsonb_build_object(
  'id',n.id::text,'category',n.category,'title',n.title,'body',n.body,'isPinned',n.is_pinned,
  'status',n.status,'publishedAt',n.published_at,'createdAt',n.created_at,'updatedAt',n.updated_at
 ) order by n.is_pinned desc,n.created_at desc),'[]'::jsonb)
  into v_list from authoring.platform_notices n;

 select coalesce(jsonb_agg(jsonb_build_object(
  'id',a.id::text,'entityId',a.entity_id::text,'action',a.action,'reason',a.reason,'createdAt',a.created_at
 ) order by a.created_at desc),'[]'::jsonb)
  into v_audit from (select * from authoring.platform_cms_audit where entity_type='NOTICE' order by created_at desc limit 20) a;

 return jsonb_build_object(
  'ready',true,
  'saved',(v_action<>'list'),
  'notice',case when v_row.id is not null then jsonb_build_object(
   'id',v_row.id::text,'category',v_row.category,'title',v_row.title,'body',v_row.body,
   'isPinned',v_row.is_pinned,'status',v_row.status,'publishedAt',v_row.published_at
  ) else null end,
  'notices',v_list,
  'audit',v_audit
 );
end $$;
revoke all on function public.stage46_admin_notices(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage46_admin_notices(uuid,text,jsonb) to service_role;

create or replace function public.stage46_admin_policies(
 p_admin uuid, p_action text, p_data jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_admin public.admin_users;
 v_action text:=lower(coalesce(p_action,''));
 v_id uuid;
 v_row authoring.platform_policies;
 v_type text;
 v_ver text;
 v_title text;
 v_body text;
 v_eff timestamptz:=null;
 v_reason text;
 v_list jsonb;
 v_audit jsonb;
begin
 if p_admin is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 v_admin:=authoring.stage46_find_admin(p_admin);
 if v_admin.id is null then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if v_action not in ('list','create','update','publish','archive') then
  return jsonb_build_object('error','INVALID_POLICY','status',400);
 end if;
 if v_action='list' then
  if not (authoring.stage46_has_perm(v_admin,'OPERATIONS_READ')
   or authoring.stage46_has_perm(v_admin,'CONTENT_METADATA_READ')
   or authoring.stage46_has_perm(v_admin,'CURATION_WRITE')) then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
 else
  if not authoring.stage46_has_perm(v_admin,'SUPER_ADMIN') then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
  if p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
   return jsonb_build_object('error','INVALID_POLICY','status',400);
  end if;
  v_reason:=btrim(coalesce(p_data->>'reason',''));
  if not authoring.stage46_valid_text(v_reason,3,500,false) then
   return jsonb_build_object('error','INVALID_POLICY','status',400);
  end if;
 end if;

 if v_action in ('create','update') then
  v_type:=coalesce(p_data->>'policyType','');
  v_ver:=btrim(coalesce(p_data->>'versionLabel',''));
  v_title:=p_data->>'title';
  v_body:=p_data->>'body';
  if v_type not in ('TERMS','PRIVACY','REFUND','SETTLEMENT','YOUTH')
   or v_ver !~ '^[A-Za-z0-9._-]{1,32}$'
   or not authoring.stage46_valid_text(v_title,2,120,false)
   or not authoring.stage46_valid_text(v_body,10,100000,true) then
   return jsonb_build_object('error','INVALID_POLICY','status',400);
  end if;
  if nullif(btrim(coalesce(p_data->>'effectiveAt','')),'') is not null then
   begin
    v_eff:=(p_data->>'effectiveAt')::timestamptz;
   exception when others then
    return jsonb_build_object('error','INVALID_POLICY','status',400);
   end;
  end if;
 end if;

 if v_action='create' then
  if exists(select 1 from authoring.platform_policies where policy_type=v_type and version_label=v_ver) then
   return jsonb_build_object('error','CONFLICT','status',409);
  end if;
  insert into authoring.platform_policies(policy_type,version_label,title,body,effective_at,status,created_by,updated_by)
   values(v_type,v_ver,btrim(v_title),btrim(v_body),v_eff,'DRAFT',p_admin,p_admin)
   returning * into v_row;
  insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
   values(p_admin,'POLICY',v_row.id,'CREATE',v_reason,jsonb_build_object('policyType',v_row.policy_type,'versionLabel',v_row.version_label,'status',v_row.status));
 elsif v_action in ('update','publish','archive') then
  if coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_POLICY','status',400);
  end if;
  v_id:=(p_data->>'id')::uuid;
  select * into v_row from authoring.platform_policies where id=v_id for update;
  if v_row.id is null then
   return jsonb_build_object('error','POLICY_NOT_FOUND','status',404);
  end if;
  if v_action='update' then
   if exists(select 1 from authoring.platform_policies where policy_type=v_type and version_label=v_ver and id<>v_id) then
    return jsonb_build_object('error','CONFLICT','status',409);
   end if;
   update authoring.platform_policies
    set policy_type=v_type,version_label=v_ver,title=btrim(v_title),body=btrim(v_body),
     effective_at=v_eff,updated_by=p_admin,updated_at=now()
    where id=v_id returning * into v_row;
   insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
    values(p_admin,'POLICY',v_row.id,'UPDATE',v_reason,jsonb_build_object('policyType',v_row.policy_type,'versionLabel',v_row.version_label,'status',v_row.status));
  elsif v_action='publish' then
   update authoring.platform_policies
    set status='ARCHIVED',updated_by=p_admin,updated_at=now()
    where policy_type=v_row.policy_type and status='PUBLISHED' and id<>v_id;
   update authoring.platform_policies
    set status='PUBLISHED',published_at=coalesce(published_at,now()),updated_by=p_admin,updated_at=now()
    where id=v_id returning * into v_row;
   insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
    values(p_admin,'POLICY',v_row.id,'PUBLISH',v_reason,jsonb_build_object('policyType',v_row.policy_type,'versionLabel',v_row.version_label,'status',v_row.status));
  else
   update authoring.platform_policies
    set status='ARCHIVED',updated_by=p_admin,updated_at=now()
    where id=v_id returning * into v_row;
   insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
    values(p_admin,'POLICY',v_row.id,'ARCHIVE',v_reason,jsonb_build_object('policyType',v_row.policy_type,'versionLabel',v_row.version_label,'status',v_row.status));
  end if;
 end if;

 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id::text,'policyType',p.policy_type,'versionLabel',p.version_label,'title',p.title,
  'body',p.body,'effectiveAt',p.effective_at,'status',p.status,'publishedAt',p.published_at,
  'createdAt',p.created_at,'updatedAt',p.updated_at
 ) order by p.policy_type asc,p.created_at desc),'[]'::jsonb)
  into v_list from authoring.platform_policies p;

 select coalesce(jsonb_agg(jsonb_build_object(
  'id',a.id::text,'entityId',a.entity_id::text,'action',a.action,'reason',a.reason,'createdAt',a.created_at
 ) order by a.created_at desc),'[]'::jsonb)
  into v_audit from (select * from authoring.platform_cms_audit where entity_type='POLICY' order by created_at desc limit 20) a;

 return jsonb_build_object(
  'ready',true,
  'saved',(v_action<>'list'),
  'policy',case when v_row.id is not null then jsonb_build_object(
   'id',v_row.id::text,'policyType',v_row.policy_type,'versionLabel',v_row.version_label,
   'title',v_row.title,'body',v_row.body,'status',v_row.status,'publishedAt',v_row.published_at
  ) else null end,
  'policies',v_list,
  'audit',v_audit
 );
end $$;
revoke all on function public.stage46_admin_policies(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage46_admin_policies(uuid,text,jsonb) to service_role;

create or replace function public.stage46_public_notices_and_policies(
 p_kind text default 'notices', p_limit integer default 20
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_kind text:=lower(coalesce(p_kind,'notices'));
 v_limit integer:=greatest(1,least(coalesce(p_limit,20),50));
 v_items jsonb;
begin
 if v_kind not in ('notices','policies') then
  return jsonb_build_object('error','INVALID_REQUEST','status',400);
 end if;
 if v_kind='notices' then
  select coalesce(jsonb_agg(item),'[]'::jsonb) into v_items from (
   select jsonb_build_object(
    'id',n.id::text,'category',n.category,'title',n.title,'body',n.body,
    'isPinned',n.is_pinned,'publishedAt',n.published_at
   ) as item
   from authoring.platform_notices n
   where n.status='PUBLISHED'
   order by n.is_pinned desc,n.published_at desc nulls last,n.created_at desc
   limit v_limit
  ) q;
  return jsonb_build_object('kind','notices','items',v_items);
 end if;

 select coalesce(jsonb_agg(item),'[]'::jsonb) into v_items from (
  select distinct on (p.policy_type) jsonb_build_object(
   'id',p.id::text,'policyType',p.policy_type,'versionLabel',p.version_label,
   'title',p.title,'body',p.body,'effectiveAt',p.effective_at,'publishedAt',p.published_at
  ) as item
  from authoring.platform_policies p
  where p.status='PUBLISHED'
  order by p.policy_type asc,p.published_at desc nulls last,p.created_at desc
 ) q;
 return jsonb_build_object('kind','policies','items',v_items);
end $$;
revoke all on function public.stage46_public_notices_and_policies(text,integer) from public,anon,authenticated;
grant execute on function public.stage46_public_notices_and_policies(text,integer) to service_role;

create or replace function public.stage46_admin_crypto_finance_overview(p_admin uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_admin public.admin_users;
 v_orders_summary jsonb:='[]'::jsonb;
 v_recent_orders jsonb:='[]'::jsonb;
 v_unmatched_pending bigint:=0;
 v_unmatched jsonb:='[]'::jsonb;
 v_wallets_summary jsonb:='[]'::jsonb;
 v_settlement_summary jsonb:='[]'::jsonb;
 v_recent_statements jsonb:='[]'::jsonb;
 v_recent_recons jsonb:='[]'::jsonb;
begin
 if p_admin is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 v_admin:=authoring.stage46_find_admin(p_admin);
 if v_admin.id is null or not authoring.stage46_has_perm(v_admin,'SUPER_ADMIN') then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;

 if to_regclass('authoring.crypto_deposit_orders') is not null then
  execute $sql$
   select coalesce(jsonb_agg(jsonb_build_object('status',status,'count',cnt,'krwTotal',krw_total)),'[]'::jsonb)
   from (select status,count(*)::bigint as cnt,coalesce(sum(krw_amount),0)::bigint as krw_total from authoring.crypto_deposit_orders group by status) s
  $sql$ into v_orders_summary;
  execute $sql$
   select coalesce(jsonb_agg(jsonb_build_object(
    'id',o.id::text,'tierCode',o.tier_code,'krwAmount',o.krw_amount,'totalPoints',o.total_points,
    'assetCode',o.asset_code,'currency',o.currency,'chain',o.chain,'network',o.network,
    'expectedAmountDecimal',o.expected_amount_decimal,'status',o.status,'createdAt',o.created_at
   ) order by o.created_at desc),'[]'::jsonb)
   from (select * from authoring.crypto_deposit_orders order by created_at desc limit 20) o
  $sql$ into v_recent_orders;
 end if;

 if to_regclass('authoring.crypto_unmatched_deposits') is not null then
  execute $sql$ select count(*)::bigint from authoring.crypto_unmatched_deposits where status='PENDING_REVIEW' $sql$ into v_unmatched_pending;
  execute $sql$
   select coalesce(jsonb_agg(jsonb_build_object(
    'id',u.id::text,'orderId',u.order_id::text,'chain',u.chain,'network',u.network,'currency',u.currency,
    'txHash',u.tx_hash,'fromAddress',u.from_address,'toAddress',u.to_address,
    'receivedUnits',u.received_units,'reason',u.reason,'status',u.status,'createdAt',u.created_at
   ) order by u.created_at desc),'[]'::jsonb)
   from (select * from authoring.crypto_unmatched_deposits order by created_at desc limit 20) u
  $sql$ into v_unmatched;
 end if;

 if to_regclass('authoring.member_wallets') is not null then
  execute $sql$
   select coalesce(jsonb_agg(jsonb_build_object('chain',chain,'activeCount',cnt)),'[]'::jsonb)
   from (select chain,count(*)::bigint as cnt from authoring.member_wallets where revoked_at is null group by chain) w
  $sql$ into v_wallets_summary;
 end if;

 if to_regclass('authoring.settlement_statements') is not null then
  execute $sql$
   select coalesce(jsonb_agg(jsonb_build_object('status',status,'count',cnt,'netPayableKrw',net_krw)),'[]'::jsonb)
   from (select status,count(*)::bigint as cnt,coalesce(sum(net_payable_krw),0)::bigint as net_krw from authoring.settlement_statements group by status) s
  $sql$ into v_settlement_summary;
  execute $sql$
   select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id::text,'authorId',s.author_id::text,'authorPenName',coalesce(a.pen_name,'작가 #'||s.author_id::text),
    'periodYm',s.period_ym,'payoutMethod',s.payout_method,'payoutCurrency',s.payout_currency,
    'netPayableKrw',s.net_payable_krw,'status',s.status,'payoutRef',s.payout_ref,'createdAt',s.created_at
   ) order by s.created_at desc),'[]'::jsonb)
   from (select * from authoring.settlement_statements order by created_at desc limit 20) s
   left join public.authors a on a.id=s.author_id
  $sql$ into v_recent_statements;
 end if;

 if to_regclass('authoring.settlement_reconciliations') is not null then
  execute $sql$
   select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id::text,'authorId',r.author_id::text,'periodYm',r.period_ym,'sourceLedger',r.source_ledger,
    'expectedPoints',r.expected_points,'recordedPoints',r.recorded_points,'deltaKrw',r.delta_krw,
    'reasonRef',r.reason_ref,'createdAt',r.created_at
   ) order by r.created_at desc),'[]'::jsonb)
   from (select * from authoring.settlement_reconciliations order by created_at desc limit 20) r
  $sql$ into v_recent_recons;
 end if;

 return jsonb_build_object(
  'ready',true,
  'ordersByStatus',v_orders_summary,
  'recentOrders',v_recent_orders,
  'unmatchedPendingCount',v_unmatched_pending,
  'unmatchedDeposits',v_unmatched,
  'linkedWalletsByChain',v_wallets_summary,
  'settlementsByStatus',v_settlement_summary,
  'recentStatements',v_recent_statements,
  'recentReconciliations',v_recent_recons
 );
end $$;
revoke all on function public.stage46_admin_crypto_finance_overview(uuid) from public,anon,authenticated;
grant execute on function public.stage46_admin_crypto_finance_overview(uuid) to service_role;

insert into authoring.migrations(version) values('launch-033') on conflict(version) do nothing;
notify pgrst,'reload schema';
commit;
