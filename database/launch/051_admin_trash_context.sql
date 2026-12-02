begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-050')
  or not exists(select 1 from authoring.migrations where version='launch-039')
  or not exists(select 1 from authoring.migrations where version='launch-048') then
  raise exception 'Reviewed launch-039, launch-048 and launch-050 prerequisites required';
 end if;
end $$;

create index if not exists episode_entitlements_work_paid_idx on authoring.episode_entitlements(work_id,granted_at desc,id)
 where points_paid>0 and source_type in ('SINGLE','UPGRADE_OWN');
create index if not exists bundle_orders_work_idx on authoring.bundle_orders(work_id,created_at desc,id);
create index if not exists support_cases_work_idx on authoring.support_cases(work_id,updated_at desc,id)
 where work_id is not null;

create or replace function public.admin_trashed_work_context(p_admin uuid,p_work bigint,p_section text,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users:=authoring.admin_queue_actor(p_admin);
 deleted_at timestamptz;
 result jsonb;
 page jsonb;
 total bigint;
 points bigint;
begin
 if not (authoring.stage46_has_perm(a,'CONTENT_METADATA_READ') or authoring.stage46_has_perm(a,'WORK_MGMT')
  or authoring.admin_can_trash_work(a)) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_work is null or p_work<1 or p_offset is null or p_offset not between 0 and 100000
  or p_section is null or p_section not in ('ALL','AUDIT','PURCHASES','SUPPORT')
  or (p_section='ALL' and p_offset<>0) then
  return jsonb_build_object('error','INVALID_QUERY','status',400);
 end if;
 select s.trashed_at into deleted_at from authoring.work_state s where s.work_id=p_work;
 if deleted_at is null then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 result:=jsonb_build_object('workId',p_work::text,'trashedAt',deleted_at);

 if p_section in ('ALL','AUDIT') and (authoring.stage46_has_perm(a,'AUDIT_READ') or authoring.stage46_has_perm(a,'SECURITY_MGMT')) then
  with history as materialized (
   select e.id,e.created_at,'ADMIN' as source,ad.nickname as operator,e.reason
   from authoring.workflow_events e left join public.admin_users ad on ad.auth_user_id=e.actor_user_id
   where e.target='WORK:'||p_work and e.work_id=p_work and e.action='WORK_TRASH'
   union all
   select c.id,d.created_at,'APPROVED_REQUEST',ad.nickname,d.reason
   from authoring.publication_changes c join authoring.publication_change_decisions d on d.change_id=c.id
   left join public.admin_users ad on ad.auth_user_id=d.admin_user_id
   where c.work_id=p_work and c.kind='work' and c.arguments->>'action'='trash' and d.decision='APPROVE'
  )
  select (select count(*) from history),coalesce((
   select jsonb_agg(jsonb_build_object('id',h.id,'at',h.created_at,'source',h.source,'operator',h.operator,'reason',h.reason)
    order by h.created_at desc,h.id)
   from (select * from history order by created_at desc,id offset p_offset limit 20) h
  ),'[]'::jsonb) into total,page;
  result:=result||jsonb_build_object('audit',jsonb_build_object('items',page,'total',total,'offset',p_offset,
   'nextOffset',case when total>p_offset+20 and p_offset<100000 then p_offset+20 end));
 end if;

 if p_section in ('ALL','PURCHASES') and authoring.stage46_has_perm(a,'SUPER_ADMIN') then
  with debits as materialized (
   select e.id,l.created_at,e.grant_type,'EPISODE' as kind,p.episode_number,
    -l.delta_points as paid,1 as rights,
    case when e.revoked_at is not null then 'REVOKED' when e.expires_at<=now() then 'EXPIRED' else 'ACTIVE' end as state
   from authoring.episode_entitlements e join authoring.crypto_point_ledger l
    on l.entry_type='EPISODE_SPEND' and l.ref_type='EPISODE_ENTITLEMENT' and l.ref_id=e.id and l.auth_user_id=e.auth_user_id
   join public.episodes p on p.id=e.episode_id
   where e.work_id=p_work and e.points_paid>0 and e.source_type in ('SINGLE','UPGRADE_OWN') and l.delta_points<0
   union all
   select b.id,l.created_at,b.grant_type,b.bundle_kind,null,-l.delta_points,cardinality(b.episode_ids),
    case when e.total=0 then 'UNKNOWN'
     when e.active=e.total then 'ACTIVE'
     when e.revoked=e.total then 'REVOKED'
     when e.expired=e.total then 'EXPIRED'
     else 'MIXED' end
   from authoring.bundle_orders b join authoring.crypto_point_ledger l
    on l.entry_type='EPISODE_SPEND' and l.ref_type='BUNDLE_ORDER' and l.ref_id=b.id and l.auth_user_id=b.auth_user_id
   cross join lateral (
    select count(*) total,count(*) filter(where x.revoked_at is not null) revoked,
     count(*) filter(where x.revoked_at is null and x.expires_at<=now()) expired,
     count(*) filter(where x.revoked_at is null and (x.expires_at is null or x.expires_at>now())) active
    from authoring.episode_entitlements x where x.bundle_order_id=b.id and x.auth_user_id=b.auth_user_id and x.work_id=b.work_id
   ) e
   where b.work_id=p_work and l.delta_points<0
  )
  select (select count(*) from debits),(select coalesce(sum(paid),0)::bigint from debits),coalesce((
   select jsonb_agg(jsonb_build_object('id',d.id,'at',d.created_at,'method',d.grant_type,'kind',d.kind,
    'episodeNumber',d.episode_number,'points',d.paid::text,'rights',d.rights,'state',d.state) order by d.created_at desc,d.id)
   from (select * from debits order by created_at desc,id offset p_offset limit 20) d
  ),'[]'::jsonb) into total,points,page;
  result:=result||jsonb_build_object('purchases',jsonb_build_object('items',page,'total',total,'points',points::text,'offset',p_offset,
   'nextOffset',case when total>p_offset+20 and p_offset<100000 then p_offset+20 end));
 end if;

 if p_section in ('ALL','SUPPORT') and authoring.admin_queue_support_allowed(a) then
  select (select count(*) from authoring.support_cases where work_id=p_work),coalesce((
   select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'status',c.status,'at',c.updated_at) order by c.updated_at desc,c.id)
   from (select id,title,status,updated_at from authoring.support_cases where work_id=p_work
    order by updated_at desc,id offset p_offset limit 20) c
  ),'[]'::jsonb) into total,page;
  result:=result||jsonb_build_object('support',jsonb_build_object('items',page,'total',total,'offset',p_offset,
   'nextOffset',case when total>p_offset+20 and p_offset<100000 then p_offset+20 end));
 end if;

 if p_section<>'ALL' and not (result ? lower(p_section)) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 return result;
end $$;

revoke all on function public.admin_trashed_work_context(uuid,bigint,text,integer) from public,anon,authenticated;
grant execute on function public.admin_trashed_work_context(uuid,bigint,text,integer) to service_role;
insert into authoring.migrations(version) values('launch-051') on conflict do nothing;
notify pgrst,'reload schema';
commit;
