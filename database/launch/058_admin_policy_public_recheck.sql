begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-057') then
  raise exception 'Reviewed launch-057 prerequisite required';
 end if;
end $$;

create or replace function authoring.current_policy_recheck_targets()
returns table(publication_id uuid,policy_type text,version_label text,public_path text,effective_at timestamptz)
language sql stable set search_path='' as $$
 -- Select the same current rows as the public policy directory and the operating-home queue.
 with current_policies as (
  select distinct on (p.policy_type) p.id,p.policy_type,p.version_label,p.effective_at,p.published_at
  from authoring.platform_policies p
  where p.status='PUBLISHED' and p.published_at<=now() and coalesce(p.effective_at,p.published_at)<=now()
  order by p.policy_type,p.published_at desc,p.created_at desc,p.id
 )
 select e.id,p.policy_type,p.version_label,'/policies/'||lower(p.policy_type)||'/',coalesce(p.effective_at,p.published_at)
 from current_policies p
 join lateral (
  select id from authoring.platform_cms_audit where entity_id=p.id and entity_type='POLICY' and action='PUBLISH'
  order by created_at desc,id desc limit 1
 ) e on true;
$$;
revoke all on function authoring.current_policy_recheck_targets() from public,anon,authenticated,service_role;

create or replace function public.admin_policy_recheck_targets(p_admin uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not authoring.stage46_has_perm(authoring.admin_queue_actor(p_admin),'SUPER_ADMIN') then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 return jsonb_build_object('items',coalesce((
  select jsonb_agg(jsonb_build_object('publicationId',publication_id,'policyType',policy_type,
   'versionLabel',version_label,'effectiveAt',effective_at) order by policy_type)
  from authoring.current_policy_recheck_targets()
 ),'[]'));
end $$;
revoke all on function public.admin_policy_recheck_targets(uuid) from public,anon,authenticated;
grant execute on function public.admin_policy_recheck_targets(uuid) to service_role;

create or replace function public.admin_record_policy_public_check(
 p_admin uuid,p_publication uuid,p_request uuid,p_http_status integer,p_canonical_matches boolean,
 p_observed_version text,p_observed_effective_at timestamptz,p_current_only boolean
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 check_row authoring.policy_public_checks;
 pathname text;
 expected_at timestamptz;
 expected_version text;
 verdict text;
begin
 if not authoring.stage46_has_perm(authoring.admin_queue_actor(p_admin),'SUPER_ADMIN') then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_publication is null or p_request is null or p_current_only is null or p_http_status not between 100 and 599
  or (p_observed_version is not null and p_observed_version !~ '^[A-Za-z0-9._-]{1,32}$')
  or (p_observed_effective_at is not null and not isfinite(p_observed_effective_at))
  or (p_http_status is not distinct from 200 and p_canonical_matches is null)
  or (p_http_status is distinct from 200 and (p_canonical_matches is not null or p_observed_version is not null or p_observed_effective_at is not null)) then
  return jsonb_build_object('error','INVALID_POLICY_CHECK','status',400);
 end if;

 if p_current_only then
  -- Match the publication/archive lock. The browser fetch is completed before this transaction starts.
  perform pg_advisory_xact_lock(hashtextextended('webnovels:policy-publication',0));
 end if;
 select * into check_row from authoring.policy_public_checks where checker_id=p_admin and request_id=p_request;
 if not found then
  if p_current_only then
   -- For legacy releases the current published row provides the expected date for this new observation.
   select public_path,effective_at,version_label into pathname,expected_at,expected_version
   from authoring.current_policy_recheck_targets() where publication_id=p_publication;
   if not found then return jsonb_build_object('error','POLICY_PUBLICATION_NOT_CURRENT','status',409); end if;
  else
   -- Publication receipts continue to refer to the immutable snapshot of their own transaction.
   select snapshot->>'publicPath',(snapshot->>'effectiveAt')::timestamptz,snapshot->>'versionLabel'
    into pathname,expected_at,expected_version from authoring.platform_cms_audit
   where id=p_publication and entity_type='POLICY' and action='PUBLISH' and snapshot?'publicPath' and snapshot?'effectiveAt';
   if not found then return jsonb_build_object('error','POLICY_PUBLICATION_NOT_FOUND','status',404); end if;
  end if;
  verdict:=case when p_http_status is distinct from 200 then 'UNAVAILABLE'
   when p_canonical_matches and p_observed_version=expected_version and p_observed_effective_at=expected_at then 'MATCHED'
   else 'MISMATCH' end;
  insert into authoring.policy_public_checks(publication_id,checker_id,request_id,public_path,expected_version,expected_effective_at,
   http_status,canonical_matches,observed_version,observed_effective_at,result)
  values(p_publication,p_admin,p_request,pathname,expected_version,expected_at,p_http_status,p_canonical_matches,p_observed_version,p_observed_effective_at,verdict)
  on conflict(checker_id,request_id) do nothing returning * into check_row;
  if not found then
   select * into strict check_row from authoring.policy_public_checks where checker_id=p_admin and request_id=p_request;
  end if;
 end if;

 if (check_row.publication_id,check_row.http_status,check_row.canonical_matches,check_row.observed_version,check_row.observed_effective_at)
  is distinct from (p_publication,p_http_status,p_canonical_matches,p_observed_version,p_observed_effective_at) then
  return jsonb_build_object('error','POLICY_CHECK_REQUEST_CONFLICT','status',409);
 end if;
 return jsonb_build_object('id',check_row.id,'publicationId',check_row.publication_id,'checkedAt',check_row.checked_at,'result',check_row.result);
end $$;
revoke all on function public.admin_record_policy_public_check(uuid,uuid,uuid,integer,boolean,text,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.admin_record_policy_public_check(uuid,uuid,uuid,integer,boolean,text,timestamptz,boolean) to service_role;

create or replace function public.admin_record_policy_public_check(
 p_admin uuid,p_publication uuid,p_request uuid,p_http_status integer,p_canonical_matches boolean,
 p_observed_version text,p_observed_effective_at timestamptz
) returns jsonb language sql volatile security definer set search_path='' as $$
 select public.admin_record_policy_public_check(p_admin,p_publication,p_request,p_http_status,p_canonical_matches,
  p_observed_version,p_observed_effective_at,false);
$$;
revoke all on function public.admin_record_policy_public_check(uuid,uuid,uuid,integer,boolean,text,timestamptz) from public,anon,authenticated;
grant execute on function public.admin_record_policy_public_check(uuid,uuid,uuid,integer,boolean,text,timestamptz) to service_role;

insert into authoring.migrations(version) values('launch-058') on conflict do nothing;
notify pgrst,'reload schema';
commit;
