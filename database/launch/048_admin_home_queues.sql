begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-047') then
  raise exception 'Reviewed launch-047 prerequisite required';
 end if;
end $$;

create or replace function authoring.admin_queue_actor(p_admin uuid)
returns public.admin_users language sql stable set search_path='' as $$
 select authoring.stage46_find_admin(p_admin)
 from auth.users u
 where u.id=p_admin and u.email_confirmed_at is not null
 and nullif(to_jsonb(u)->>'deleted_at','') is null
$$;
revoke all on function authoring.admin_queue_actor(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.admin_queue_support_allowed(a public.admin_users)
returns boolean language sql stable set search_path='' as $$
 select authoring.stage46_has_perm(a,'CASE_READ')
 and (select count(*) from public.admin_users where auth_user_id=a.auth_user_id and is_active)=1
 and not exists(select 1 from public.authors where auth_user_id=a.auth_user_id and status::text is distinct from 'APPROVED')
 and not exists(select 1 from public.readers where auth_user_id=a.auth_user_id and status::text is distinct from 'ACTIVE')
$$;
revoke all on function authoring.admin_queue_support_allowed(public.admin_users) from public,anon,authenticated,service_role;

create or replace function public.admin_home_queues(p_admin uuid,p_publication boolean,p_deposits boolean,p_payouts boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users:=authoring.admin_queue_actor(p_admin);
 queues jsonb:='{}';
begin
 if not (authoring.stage46_has_perm(a,'OPERATIONS_READ') or authoring.stage46_has_perm(a,'DASHBOARD')) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;

 if p_publication and authoring.stage46_has_perm(a,'CONTENT_REVIEW') then
  queues:=queues||jsonb_build_object('publicationChanges',(
   select count(*) from authoring.publication_changes c join public.works w on w.id=c.work_id
   where not exists(select 1 from authoring.publication_change_decisions d where d.change_id=c.id)
  ));
 end if;
 if authoring.admin_queue_support_allowed(a) then
  queues:=queues||jsonb_build_object('support',(
   select count(*) from authoring.support_cases where status in ('OPEN','IN_REVIEW')
  ));
 end if;
 if p_deposits and authoring.stage46_has_perm(a,'SUPER_ADMIN') then
  queues:=queues||jsonb_build_object('deposits',
   (select count(*) from authoring.crypto_observations where status='REVIEW')
   +(select count(*) from authoring.crypto_unmatched_deposits where status='PENDING_REVIEW')
  );
 end if;
 if p_payouts and authoring.stage46_has_perm(a,'SUPER_ADMIN') then
  queues:=queues||jsonb_build_object('payouts',(
   select count(*) from authoring.settlement_statements where status='PAYOUT_REQUESTED' and payout_method='CRYPTO_WALLET'
  ));
 end if;
 return jsonb_build_object('queues',queues);
end $$;
revoke all on function public.admin_home_queues(uuid,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.admin_home_queues(uuid,boolean,boolean,boolean) to service_role;

create or replace function public.admin_support_action_queue(p_admin uuid,p_offset integer,p_category text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users:=authoring.admin_queue_actor(p_admin);
 page jsonb;
 page_size constant integer:=20;
begin
 if not authoring.admin_queue_support_allowed(a) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_offset is null or p_offset not between 0 and 999999
  or (p_category is not null and p_category not in ('QUESTION','BUG','IDEA','COPYRIGHT','WITHDRAWAL')) then
  return jsonb_build_object('error','INVALID_SUPPORT_REQUEST','status',400);
 end if;
 select coalesce(jsonb_agg(c.item order by c.updated_at desc,c.id),'[]'::jsonb)
 into page from (
  select authoring.support_summary(s) item,s.updated_at,s.id from authoring.support_cases s
  where status in ('OPEN','IN_REVIEW') and (p_category is null or category=p_category)
  order by updated_at desc,id offset p_offset limit page_size+1
 ) c;
 if jsonb_array_length(page)>page_size then
  return jsonb_build_object('items',page-page_size,'nextOffset',p_offset+page_size);
 end if;
 return jsonb_build_object('items',page,'nextOffset',null);
end $$;
revoke all on function public.admin_support_action_queue(uuid,integer,text) from public,anon,authenticated;
grant execute on function public.admin_support_action_queue(uuid,integer,text) to service_role;

insert into authoring.migrations(version) values('launch-048') on conflict do nothing;
notify pgrst,'reload schema';
commit;
