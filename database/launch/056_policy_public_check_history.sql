begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-055') then
  raise exception 'Reviewed launch-055 prerequisite required';
 end if;
 if to_regprocedure('authoring.stage46_admin_policies_reviewed(uuid,text,jsonb)') is null then
  alter function public.stage46_admin_policies(uuid,text,jsonb) rename to stage46_admin_policies_reviewed;
  alter function public.stage46_admin_policies_reviewed(uuid,text,jsonb) set schema authoring;
 end if;
end $$;

create or replace function authoring.snapshot_policy_publication() returns trigger
language plpgsql set search_path='' as $$
declare
 policy authoring.platform_policies;
begin
 select * into strict policy from authoring.platform_policies where id=new.entity_id and status='PUBLISHED';
 new.snapshot:=new.snapshot||jsonb_build_object('publicPath','/policies/'||lower(policy.policy_type)||'/',
  'effectiveAt',coalesce(policy.effective_at,policy.published_at));
 return new;
end $$;
revoke all on function authoring.snapshot_policy_publication() from public,anon,authenticated,service_role;
drop trigger if exists snapshot_policy_publication on authoring.platform_cms_audit;
create trigger snapshot_policy_publication before insert on authoring.platform_cms_audit for each row
 when(new.entity_type='POLICY' and new.action='PUBLISH') execute function authoring.snapshot_policy_publication();

-- Return the event inserted in this transaction, independently of the previous audit list limit.
create or replace function public.stage46_admin_policies(p_admin uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 result jsonb;
 publication uuid;
begin
 result:=authoring.stage46_admin_policies_reviewed(p_admin,p_action,p_data);
 if lower(p_action)='publish' and result->'policy'->>'status'='PUBLISHED' then
  select id into publication from authoring.platform_cms_audit
   where entity_type='POLICY' and action='PUBLISH' and entity_id=(result->'policy'->>'id')::uuid
   and actor_user_id=p_admin and created_at=now() and snapshot?'effectiveAt'
   order by id limit 1;
  result:=result||jsonb_build_object('publicationId',publication);
 end if;
 return result;
end $$;
revoke all on function authoring.stage46_admin_policies_reviewed(uuid,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.stage46_admin_policies(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage46_admin_policies(uuid,text,jsonb) to service_role;

create table if not exists authoring.policy_public_checks (
 id uuid primary key default gen_random_uuid(),
 publication_id uuid not null references authoring.platform_cms_audit(id),
 checker_id uuid not null references auth.users(id),
 request_id uuid not null,
 checked_at timestamptz not null default clock_timestamp(),
 public_path text not null check(public_path in ('/policies/terms/','/policies/privacy/','/policies/refund/','/policies/settlement/','/policies/youth/')),
 expected_version text not null check(expected_version ~ '^[A-Za-z0-9._-]{1,32}$'),
 expected_effective_at timestamptz not null check(isfinite(expected_effective_at)),
 http_status integer check(http_status between 100 and 599),
 canonical_matches boolean,
 observed_version text check(observed_version ~ '^[A-Za-z0-9._-]{1,32}$'),
 observed_effective_at timestamptz check(isfinite(observed_effective_at)),
 result text not null check(result in ('MATCHED','MISMATCH','UNAVAILABLE')),
 check((http_status is not distinct from 200 and canonical_matches is not null)
  or (http_status is distinct from 200 and canonical_matches is null and observed_version is null and observed_effective_at is null)),
 unique(checker_id,request_id)
);
create index if not exists policy_public_checks_publication_idx on authoring.policy_public_checks(publication_id,checked_at desc,id desc);
alter table authoring.policy_public_checks enable row level security;
revoke all on table authoring.policy_public_checks from public,anon,authenticated,service_role;
drop trigger if exists policy_public_checks_immutable on authoring.policy_public_checks;
create trigger policy_public_checks_immutable before update or delete on authoring.policy_public_checks
 for each row execute function authoring.workflow_immutable();

create or replace function public.admin_record_policy_public_check(
 p_admin uuid,p_publication uuid,p_request uuid,p_http_status integer,p_canonical_matches boolean,
 p_observed_version text,p_observed_effective_at timestamptz
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 release jsonb;
 check_row authoring.policy_public_checks;
 pathname text;
 expected_at timestamptz;
 verdict text;
begin
 if not authoring.stage46_has_perm(authoring.admin_queue_actor(p_admin),'SUPER_ADMIN') then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_publication is null or p_request is null or p_http_status not between 100 and 599
  or (p_observed_version is not null and p_observed_version !~ '^[A-Za-z0-9._-]{1,32}$')
  or (p_observed_effective_at is not null and not isfinite(p_observed_effective_at))
  or (p_http_status is not distinct from 200 and p_canonical_matches is null)
  or (p_http_status is distinct from 200 and (p_canonical_matches is not null or p_observed_version is not null or p_observed_effective_at is not null)) then
  return jsonb_build_object('error','INVALID_POLICY_CHECK','status',400);
 end if;

 -- Compare with the immutable publishing snapshot, even if another version is now public.
 select snapshot into release from authoring.platform_cms_audit
 where id=p_publication and entity_type='POLICY' and action='PUBLISH' and snapshot?'publicPath' and snapshot?'effectiveAt';
 if not found then return jsonb_build_object('error','POLICY_PUBLICATION_NOT_FOUND','status',404); end if;
 pathname:=release->>'publicPath';
 expected_at:=(release->>'effectiveAt')::timestamptz;
 verdict:=case when p_http_status is distinct from 200 then 'UNAVAILABLE'
  when p_canonical_matches and p_observed_version=release->>'versionLabel' and p_observed_effective_at=expected_at then 'MATCHED'
  else 'MISMATCH' end;

 insert into authoring.policy_public_checks(publication_id,checker_id,request_id,public_path,expected_version,expected_effective_at,
  http_status,canonical_matches,observed_version,observed_effective_at,result)
 values(p_publication,p_admin,p_request,pathname,release->>'versionLabel',expected_at,
  p_http_status,p_canonical_matches,p_observed_version,p_observed_effective_at,verdict)
 on conflict(checker_id,request_id) do nothing returning * into check_row;
 if not found then
  select * into check_row from authoring.policy_public_checks where checker_id=p_admin and request_id=p_request;
  if (check_row.publication_id,check_row.http_status,check_row.canonical_matches,check_row.observed_version,check_row.observed_effective_at)
   is distinct from (p_publication,p_http_status,p_canonical_matches,p_observed_version,p_observed_effective_at) then
   return jsonb_build_object('error','POLICY_CHECK_REQUEST_CONFLICT','status',409);
  end if;
 end if;
 return jsonb_build_object('id',check_row.id,'publicationId',check_row.publication_id,'checkedAt',check_row.checked_at,'result',check_row.result);
end $$;
revoke all on function public.admin_record_policy_public_check(uuid,uuid,uuid,integer,boolean,text,timestamptz) from public,anon,authenticated;
grant execute on function public.admin_record_policy_public_check(uuid,uuid,uuid,integer,boolean,text,timestamptz) to service_role;

create or replace function public.admin_policy_public_check_history(p_admin uuid,p_result text,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users:=authoring.admin_queue_actor(p_admin);
 items jsonb;
 has_next boolean;
begin
 if not (authoring.stage46_has_perm(a,'OPERATIONS_READ') or authoring.stage46_has_perm(a,'CONTENT_METADATA_READ')
  or authoring.stage46_has_perm(a,'CURATION_WRITE')) then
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
   where e.entity_type='POLICY' and e.action='PUBLISH' and (p_result='ALL' or p_result=coalesce(c.result,'NOT_CHECKED'))
   order by at desc,key desc offset p_offset limit 21
  ) page
 ) numbered;
 return jsonb_build_object('items',items,'nextOffset',case when has_next and p_offset+20<=100000 then p_offset+20 end);
end $$;
revoke all on function public.admin_policy_public_check_history(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.admin_policy_public_check_history(uuid,text,integer) to service_role;

insert into authoring.migrations(version) values('launch-056') on conflict do nothing;
notify pgrst,'reload schema';
commit;
