begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-065') then raise exception 'Reviewed launch-065 required';end if;
end $$;

-- Only called from the permission-checked work detail. Allocate monthly rounding
-- across ALL the author's works before selecting this one, as in launch-065.
create or replace function authoring.work_revenue(wid bigint) returns jsonb
language sql stable set search_path='' set timezone='Asia/Seoul' as $$
 with owner as (select author_id from public.works where id=wid),
 sales as (
  select e.work_id,to_char(e.granted_at,'YYYY-MM') ym,e.points_paid points,0 bundles
  from authoring.episode_entitlements e join public.works w on w.id=e.work_id join owner using(author_id)
  where e.revoked_at is null and e.source_type in ('SINGLE','UPGRADE_OWN') and e.points_paid>0
  union all
  select b.work_id,to_char(b.created_at,'YYYY-MM'),b.paid_points,b.paid_points
  from authoring.bundle_orders b join public.works w on w.id=b.work_id join owner using(author_id)
 ), totals as (
  select work_id,ym,sum(points) gross,sum(bundles) bundles from sales group by work_id,ym
 ), split as (
  select t.*,s.status,s.requested_at,s.approved_at,s.paid_at,s.payout_currency,
   case when s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then s.author_share_bps else 7500 end rate
  from totals t cross join owner o left join authoring.settlement_statements s on s.author_id=o.author_id and s.period_ym=t.ym
 ), parts as (
  select *,floor(gross*rate/10000) base,mod(gross*rate,10000) fraction from split
 ), allocated as (
  select *,base+case when row_number() over(partition by ym order by fraction desc,work_id)
   <=floor(sum(fraction) over(partition by ym)/10000) then 1 else 0 end earned from parts
 )
 select coalesce(jsonb_agg(jsonb_build_object('month',ym,'points',gross::text,'bundles',bundles::text,
  'earned',earned::text,'rate',rate,'status',status,'requestedAt',requested_at,'approvedAt',approved_at,
  'paidAt',paid_at,'currency',payout_currency) order by ym desc),'[]') from allocated where work_id=wid
$$;
revoke all on function authoring.work_revenue(bigint) from public,anon,authenticated,service_role;

create or replace function authoring.work_insights(a public.admin_users,wid bigint,include_detail boolean) returns jsonb
language plpgsql stable set search_path='' as $$
declare result jsonb:='{}'; finance boolean:=authoring.stage46_has_perm(a,'SUPER_ADMIN');
begin
 if authoring.workflow_can(a,'CONTENT_REVIEW') then
  result:=jsonb_build_object('reviewCounts',(select jsonb_build_object('pending',count(*) filter(where d.change_id is null),'done',count(d.change_id))
   from authoring.publication_changes c left join authoring.publication_change_decisions d on d.change_id=c.id where c.work_id=wid));
 end if;
 if not include_detail then return result;end if;
 result:=result||jsonb_build_object('episodes',(select coalesce(jsonb_agg(jsonb_build_object(
  'number',e.episode_number,'title',e.title,'status',e.status,'publishedAt',h.published_at,'views',coalesce(e.view_count,0)::text,
  'points',case when finance then (select coalesce(sum(p.points_paid),0)::text from authoring.episode_entitlements p
   where p.episode_id=e.id and p.work_id=wid and p.revoked_at is null and p.source_type in ('SINGLE','UPGRADE_OWN')) end
 ) order by e.episode_number desc,e.id desc),'[]') from public.episodes e left join authoring.publication_heads h on h.episode_id=e.id where e.work_id=wid));
 if finance then result:=result||jsonb_build_object('months',authoring.work_revenue(wid));end if;
 if authoring.stage46_has_perm(a,'AUDIT_READ') or authoring.stage46_has_perm(a,'SECURITY_MGMT') then
  result:=result||jsonb_build_object('events',(select coalesce(jsonb_agg(jsonb_build_object('at',ts,'action',kind,'reason',note) order by ts desc,kind),'[]') from (
   select first_recorded_at ts,'FIRST_PUBLIC' kind,'' note from authoring.publication_history where work_id=wid
   union all select created_at,case when action='moderate' then coalesce(detail->>'decision',action) else action end,reason from authoring.workflow_events where work_id=wid
   union all select created_at,'COPYRIGHT_HIDE','신고 접수에 따른 노출 제한' from authoring.copyright_reports where work_id=wid
   union all select d.created_at,d.decision||'/'||coalesce(c.arguments->>'action',c.kind),d.reason
    from authoring.publication_changes c join authoring.publication_change_decisions d on d.change_id=c.id where c.work_id=wid
   union all select h.published_at,'EPISODE',e.episode_number||'화 · '||e.title from public.episodes e join authoring.publication_heads h on h.episode_id=e.id where e.work_id=wid
  ) log));
 end if;
 return result;
end $$;
revoke all on function authoring.work_insights(public.admin_users,bigint,boolean) from public,anon,authenticated,service_role;

create or replace function public.admin_review_queue(p_user uuid,p_work bigint,p_done boolean,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a public.admin_users:=authoring.admin_queue_actor(p_user); result jsonb;
begin
 if a.role::text not in ('SUPER_ADMIN','ADMIN','SUB_ADMIN') or authoring.workflow_can(a,'CONTENT_REVIEW') is not true then return '{"error":"ADMIN_REQUIRED","status":403}';end if;
 if p_done is null or p_offset is null or p_offset<0 or p_work<1 then return '{"error":"INVALID_FIELD","status":400}';end if;
 with requests as (
  select c.id,c.work_id,c.kind,c.arguments->>'action' op,c.created_at,w.title,d.decision,d.reason,d.created_at decided
  from authoring.publication_changes c join public.works w on w.id=c.work_id
  left join authoring.publication_change_decisions d on d.change_id=c.id where p_work is null or c.work_id=p_work
 ), page as (
  select * from requests where (decision is not null)=p_done order by decided desc,created_at,id offset p_offset limit 25
 )
 select jsonb_build_object('pending',count(*) filter(where decision is null),'done',count(decision),
  'changes',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'workId',work_id::text,'title',title,'kind',kind,'action',op,
   'createdAt',created_at,'decision',decision,'reason',reason,'decidedAt',decided) order by decided desc,created_at,id),'[]') from page))
 into result from requests;
 return result;
end $$;
revoke all on function public.admin_review_queue(uuid,bigint,boolean,integer) from public,anon,authenticated;
grant execute on function public.admin_review_queue(uuid,bigint,boolean,integer) to service_role;

create or replace function public.admin_work_browse(
 p_admin uuid,p_query text,p_offset integer,p_status text,p_work bigint
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.admin_users;
 needle text:=lower(btrim(p_query));
 items jsonb;
begin
 select x.* into a from public.admin_users x join auth.users u on u.id=x.auth_user_id
 where u.id=p_admin and x.is_active and u.email_confirmed_at is not null
 and nullif(to_jsonb(u)->>'deleted_at','') is null
 and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now());
 if not found or not (authoring.workflow_can(a,'CONTENT_METADATA_READ') or authoring.workflow_can(a,'WORK_MGMT')
  or authoring.admin_can_trash_work(a)) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_query is null or length(p_query)>100 or p_offset is null or not(p_offset between 0 and 100000)
 or p_status is null or p_status not in ('ALL','PUBLIC','RESTRICTED','TRASH') or (p_work is not null and p_work<1) then
  return jsonb_build_object('error','INVALID_QUERY','status',400);
 end if;

 select coalesce(jsonb_agg(result.item order by result.id desc),'[]') into items from (
  select w.id,jsonb_build_object('id',w.id::text,'title',w.title,'author',au.pen_name,'status',w.status,
   'state',computed.state,'trashedAt',s.trashed_at,'version',s.version::text,
   'moderation',s.moderation_state,'contentType',w.content_type,
   'canTrash',authoring.admin_can_trash_work(a) and s.trashed_at is null
    and authoring.admin_work_was_published(w,s))
   || authoring.work_insights(a,w.id,p_work is not null)
   || case when p_work is null then '{}'::jsonb else
    jsonb_build_object('description',w.description,'episodeCount',
     (select count(*) from public.episodes e where e.work_id=w.id))
   end as item
  from public.works w
  join authoring.work_state s on s.work_id=w.id
  left join public.authors au on au.id=w.author_id
  cross join lateral (values(case when s.trashed_at is not null then 'TRASH'
   when s.moderation_state='RESTRICTED' then 'RESTRICTED'
   when s.visibility='PUBLIC' and w.status::text in ('PUBLISHED','ONGOING','PAUSED','COMPLETED') then 'PUBLIC'
   else 'PRIVATE' end)) computed(state)
  where case when p_work is not null then w.id=p_work
   else (p_status='ALL' or computed.state=p_status)
    and (needle='' or w.id::text=needle or strpos(lower(w.title),needle)>0 or strpos(lower(au.pen_name),needle)>0)
   end
  order by w.id desc limit (case when p_work is not null then 1 else 31 end)
  offset (case when p_work is not null then 0 else p_offset end)
 ) result;

 if p_work is not null then
  if jsonb_array_length(items)=0 then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
  return jsonb_build_object('work',items->0);
 end if;
 return jsonb_build_object('works',case when jsonb_array_length(items)>30 then items-30 else items end,
  'nextOffset',case when jsonb_array_length(items)>30 and p_offset<=99970 then p_offset+30 else null end);
end $$;
revoke all on function public.admin_work_browse(uuid,text,integer,text,bigint) from public,anon,authenticated;
grant execute on function public.admin_work_browse(uuid,text,integer,text,bigint) to service_role;
insert into authoring.migrations(version) values('launch-066') on conflict do nothing;
notify pgrst,'reload schema';
commit;
