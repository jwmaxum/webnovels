begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-056') then
  raise exception 'Reviewed launch-056 prerequisite required';
 end if;
end $$;

create index if not exists platform_cms_audit_policy_publication_idx
 on authoring.platform_cms_audit(entity_id,created_at desc,id desc) where entity_type='POLICY' and action='PUBLISH';

create or replace function authoring.can_read_policy_checks(a public.admin_users)
returns boolean language sql stable set search_path='' as $$
 select authoring.stage46_has_perm(a,'OPERATIONS_READ') or authoring.stage46_has_perm(a,'CONTENT_METADATA_READ')
  or authoring.stage46_has_perm(a,'CURATION_WRITE');
$$;
revoke all on function authoring.can_read_policy_checks(public.admin_users) from public,anon,authenticated,service_role;

create or replace function public.admin_policy_verification_queue(p_admin uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users:=authoring.admin_queue_actor(p_admin);
 items jsonb;
begin
 if not (authoring.can_read_policy_checks(a) and
  (authoring.stage46_has_perm(a,'OPERATIONS_READ') or authoring.stage46_has_perm(a,'DASHBOARD'))) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;

 -- Use the same dates and precedence as the public policy directory.
 with current_policies as (
  select distinct on (policy_type) id,policy_type,version_label from authoring.platform_policies
  where status='PUBLISHED' and published_at<=now() and coalesce(effective_at,published_at)<=now()
  order by policy_type,published_at desc,created_at desc,id
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'policyType',p.policy_type,'versionLabel',p.version_label,'publicationId',e.id,
  'unconfirmed',case when check_result.result is null then 1 else 0 end,
  'unresolvedMismatch',case when check_result.result='MISMATCH' then 1 else 0 end
 ) order by p.policy_type),'[]') into items
 from current_policies p
 join lateral (
  select id from authoring.platform_cms_audit where entity_id=p.id and entity_type='POLICY' and action='PUBLISH'
  order by created_at desc,id desc limit 1
 ) e on true
 left join lateral (
  -- An unavailable URL cannot resolve a previously observed mismatch.
  select result from authoring.policy_public_checks where publication_id=e.id and result in ('MATCHED','MISMATCH')
  order by checked_at desc,id desc limit 1
 ) check_result on true;

 return jsonb_build_object('items',items);
end $$;
revoke all on function public.admin_policy_verification_queue(uuid) from public,anon,authenticated;
grant execute on function public.admin_policy_verification_queue(uuid) to service_role;

create or replace function public.admin_policy_public_check_history(p_admin uuid,p_result text,p_offset integer,p_publication uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users:=authoring.admin_queue_actor(p_admin);
 items jsonb;
 has_next boolean;
begin
 if not authoring.can_read_policy_checks(a) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_result is null or p_result not in ('ALL','MISMATCH','UNAVAILABLE','MATCHED','NOT_CHECKED')
  or p_offset is null or p_offset not between 0 and 100000 then
  return jsonb_build_object('error','INVALID_POLICY_CHECK','status',400);
 end if;
 select coalesce(jsonb_agg(item order by at desc,key desc) filter(where n<=20),'[]'),count(*)>20 into items,has_next from (
  select page.*,row_number() over(order by at desc,key desc) as n from (
   select coalesce(c.checked_at,e.created_at) at,coalesce(c.id,e.id) key,jsonb_build_object(
    'publicationId',e.id,'policyType',e.snapshot->>'policyType','expectedVersion',coalesce(c.expected_version,e.snapshot->>'versionLabel'),
    'publishedAt',e.created_at,'checkedAt',c.checked_at,'publicPath',coalesce(c.public_path,e.snapshot->>'publicPath'),
    'expectedEffectiveAt',coalesce(to_jsonb(c.expected_effective_at),e.snapshot->'effectiveAt'),
    'result',coalesce(c.result,'NOT_CHECKED'),'httpStatus',c.http_status,'canonicalMatches',c.canonical_matches,
    'observedVersion',c.observed_version,'observedEffectiveAt',c.observed_effective_at) item
   from authoring.platform_cms_audit e left join authoring.policy_public_checks c on c.publication_id=e.id
   where e.entity_type='POLICY' and e.action='PUBLISH' and (p_publication is null or e.id=p_publication)
    and (p_result='ALL' or p_result=coalesce(c.result,'NOT_CHECKED'))
   order by at desc,key desc offset p_offset limit 21
  ) page
 ) numbered;
 return jsonb_build_object('items',items,'nextOffset',case when has_next and p_offset+20<=100000 then p_offset+20 end);
end $$;
revoke all on function public.admin_policy_public_check_history(uuid,text,integer,uuid) from public,anon,authenticated;
grant execute on function public.admin_policy_public_check_history(uuid,text,integer,uuid) to service_role;

create or replace function public.admin_policy_public_check_history(p_admin uuid,p_result text,p_offset integer)
returns jsonb language sql stable security definer set search_path='' as $$
 select public.admin_policy_public_check_history(p_admin,p_result,p_offset,null::uuid);
$$;
revoke all on function public.admin_policy_public_check_history(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.admin_policy_public_check_history(uuid,text,integer) to service_role;

insert into authoring.migrations(version) values('launch-057') on conflict do nothing;
notify pgrst,'reload schema';
commit;
