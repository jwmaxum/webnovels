begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-052') then
  raise exception 'Reviewed launch-052 prerequisite required';
 end if;
 if to_regprocedure('authoring.stage46_admin_policies(uuid,text,jsonb)') is null then
  alter function public.stage46_admin_policies(uuid,text,jsonb) set schema authoring;
 end if;
end $$;
revoke all on function authoring.stage46_admin_policies(uuid,text,jsonb) from public,anon,authenticated,service_role;

create or replace function public.stage46_admin_policies(p_admin uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 action_name text:=lower(coalesce(p_action,''));
 policy authoring.platform_policies;
begin
 if action_name in ('create','update','publish','archive') then
  if p_admin is null then return jsonb_build_object('error','AUTH_REQUIRED','status',401); end if;
  if not authoring.stage46_has_perm(authoring.stage46_find_admin(p_admin),'SUPER_ADMIN') then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
  end if;
  -- Serialize policy writes so concurrent releases cannot both become the current version.
  perform pg_advisory_xact_lock(hashtextextended('webnovels:policy-publication',0));
  if action_name<>'create' and coalesce(p_data->>'id','') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
   select * into policy from authoring.platform_policies where id=(p_data->>'id')::uuid;
   if found then
    if action_name in ('update','publish') and policy.status<>'DRAFT' then
     return jsonb_build_object('error','POLICY_VERSION_LOCKED','status',409);
    end if;
    if action_name='publish' and policy.effective_at>now() then
     return jsonb_build_object('error','POLICY_EFFECTIVE_IN_FUTURE','status',409);
    end if;
    if action_name='archive' and policy.status='PUBLISHED' and policy.policy_type in ('TERMS','PRIVACY','REFUND','SETTLEMENT') then
     return jsonb_build_object('error','POLICY_REPLACEMENT_REQUIRED','status',409);
    end if;
   end if;
  end if;
 end if;
 return authoring.stage46_admin_policies(p_admin,p_action,p_data);
end $$;
revoke all on function public.stage46_admin_policies(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage46_admin_policies(uuid,text,jsonb) to service_role;

create or replace function public.stage46_public_notices_and_policies(p_kind text default 'notices',p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 kind text:=lower(coalesce(p_kind,'notices'));
 item_limit integer:=greatest(1,least(coalesce(p_limit,20),50));
 items jsonb;
begin
 if kind='notices' then
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id::text,'category',n.category,'title',n.title,'body',n.body,
   'isPinned',n.is_pinned,'publishedAt',n.published_at) order by n.is_pinned desc,n.published_at desc,n.created_at desc,n.id),'[]')
  into items from (
   select * from authoring.platform_notices where status='PUBLISHED' and published_at<=now()
   order by is_pinned desc,published_at desc,created_at desc,id limit item_limit
  ) n;
 elsif kind='policies' then
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id::text,'policyType',p.policy_type,'versionLabel',p.version_label,
   'title',p.title,'body',p.body,'effectiveAt',coalesce(p.effective_at,p.published_at),'publishedAt',p.published_at)
   order by p.policy_type),'[]') into items from (
   select distinct on (policy_type) * from authoring.platform_policies
   where status='PUBLISHED' and published_at<=now() and coalesce(effective_at,published_at)<=now()
   order by policy_type,published_at desc,created_at desc,id
  ) p;
 else
  return jsonb_build_object('error','INVALID_REQUEST','status',400);
 end if;
 return jsonb_build_object('kind',kind,'items',items);
end $$;
revoke all on function public.stage46_public_notices_and_policies(text,integer) from public,anon,authenticated;
grant execute on function public.stage46_public_notices_and_policies(text,integer) to service_role;

create or replace function public.cms_public_notice(p_notice uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('kind','notices','items',coalesce(jsonb_agg(jsonb_build_object(
  'id',n.id::text,'category',n.category,'title',n.title,'body',n.body,'isPinned',n.is_pinned,'publishedAt',n.published_at)),'[]'))
 from authoring.platform_notices n where n.id=p_notice and n.status='PUBLISHED' and n.published_at<=now()
$$;
revoke all on function public.cms_public_notice(uuid) from public,anon,authenticated;
grant execute on function public.cms_public_notice(uuid) to service_role;

insert into authoring.migrations(version) values('launch-053') on conflict do nothing;
notify pgrst,'reload schema';
commit;
