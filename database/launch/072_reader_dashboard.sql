begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-071') then raise exception 'Reviewed launch-071 required';end if;
end $$;

create table if not exists authoring.reader_alert_settings(
 user_id uuid references auth.users(id) on delete cascade,
 work_id bigint references public.works(id) on delete cascade,
 enabled boolean not null, changed_at timestamptz not null default now(), primary key(user_id,work_id)
);
create table if not exists authoring.reader_blocked_purchases(
 user_id uuid references auth.users(id) on delete cascade,
 episode_id bigint references public.episodes(id) on delete cascade,
 work_id bigint not null references public.works(id) on delete cascade,
 primary key(user_id,episode_id)
);
create index if not exists blocked_by_work on authoring.reader_blocked_purchases(work_id);
alter table authoring.reader_alert_settings enable row level security;
alter table authoring.reader_blocked_purchases enable row level security;
revoke all on authoring.reader_alert_settings,authoring.reader_blocked_purchases from public,anon,authenticated,service_role;
alter table authoring.reader_notifications add column if not exists restored boolean not null default false;

create or replace function public.reader_alert_setting(p_user uuid,p_work bigint,p_enabled boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_enabled is null or not exists(select from authoring.episode_entitlements g where g.auth_user_id=p_user and g.work_id=p_work
  and g.grant_type='OWN' and g.revoked_at is null and authoring.stage41_active_grant(p_user,g.episode_id)->>'grantType'='OWN')
 then return '{"error":"NOT_OWNED","status":403}';end if;
 perform authoring.sync_collection_notices(p_user);
 insert into authoring.reader_alert_settings as s(user_id,work_id,enabled) values(p_user,p_work,p_enabled)
 on conflict(user_id,work_id) do update set enabled=excluded.enabled,changed_at=now() where s.enabled<>excluded.enabled;
 return jsonb_build_object('enabled',p_enabled);
end $$;
revoke all on function public.reader_alert_setting(uuid,bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_alert_setting(uuid,bigint,boolean) to service_role;

-- Record only purchased episodes. Consume each restriction once and group a whole
-- work reopening into one notice. Deferred triggers observe the final publication.
create or replace function authoring.refresh_blocked(w bigint,ep bigint) returns void
language plpgsql security definer set search_path='' as $$
begin
 insert into authoring.reader_blocked_purchases(user_id,episode_id,work_id)
 select g.auth_user_id,g.episode_id,w from authoring.episode_entitlements g
 where g.work_id=w and (ep is null or g.episode_id=ep) and g.grant_type='OWN' and g.revoked_at is null
 and not authoring.library_visible(g.auth_user_id,w,g.episode_id)
 and authoring.stage41_active_grant(g.auth_user_id,g.episode_id)->>'grantType'='OWN'
 on conflict do nothing;
 with reopened as (
  delete from authoring.reader_blocked_purchases b where b.work_id=w and (ep is null or b.episode_id=ep)
   and authoring.library_visible(b.user_id,w,b.episode_id) returning b.*
 ), first_open as (
  select distinct on (b.user_id) b.user_id,e.id,e.episode_number from reopened b
  join public.episodes e on e.id=b.episode_id and e.work_id=w
  left join authoring.reader_alert_settings s on s.user_id=b.user_id and s.work_id=w
  where coalesce(s.enabled,true) and authoring.stage41_active_grant(b.user_id,e.id)->>'grantType'='OWN'
  order by b.user_id,e.episode_number
 )
 insert into authoring.reader_notifications(auth_user_id,kind,work_id,episode_id,title,body,link_path,restored)
 select f.user_id,'SYSTEM',w,f.id,left(x.title,140),'#'||f.episode_number,'/read/'||w||'/'||f.episode_number,true
 from first_open f join public.works x on x.id=w;
end $$;
create or replace function authoring.track_library_visibility() returns trigger
language plpgsql security definer set search_path='' as $$
declare k bigint; eid bigint;
begin
 case tg_table_name
 when 'works' then k:=new.id;
 when 'work_state' then k:=new.work_id;
 when 'episodes' then k:=new.work_id;eid:=new.id;
 when 'publication_heads' then
  eid:=case when tg_op='DELETE' then old.episode_id else new.episode_id end;
  select work_id into k from public.episodes where id=eid;
 end case;
 perform authoring.refresh_blocked(k,eid);
 return null;
end $$;
revoke all on function authoring.refresh_blocked(bigint,bigint),authoring.track_library_visibility() from public,anon,authenticated,service_role;
drop trigger if exists library_visibility on authoring.work_state;
create constraint trigger library_visibility after update of visibility,trashed_at,moderation_state on authoring.work_state
 deferrable initially deferred for each row execute function authoring.track_library_visibility();
drop trigger if exists library_visibility on public.works;
create constraint trigger library_visibility after update of status,rating,genre,content_type on public.works
 deferrable initially deferred for each row execute function authoring.track_library_visibility();
drop trigger if exists library_visibility on public.episodes;
create constraint trigger library_visibility after update of status,scheduled_at,access_policy,is_free on public.episodes
 deferrable initially deferred for each row execute function authoring.track_library_visibility();
drop trigger if exists library_visibility on authoring.publication_heads;
create constraint trigger library_visibility after insert or update or delete on authoring.publication_heads
 deferrable initially deferred for each row execute function authoring.track_library_visibility();
do $$ declare k bigint;begin
 for k in select distinct work_id from authoring.episode_entitlements where grant_type='OWN' and revoked_at is null loop
  perform authoring.refresh_blocked(k,null);
 end loop;
end $$;
create or replace function public.dashboard_shelf(p_user uuid,p_filter text,p_before bigint,p_search text,p_sort text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if coalesce(p_filter,'') not in ('all','complete','partial','reading','finished','restricted') then
  return '{"error":"INVALID_FILTER","status":400}';
 end if;
 with owned as materialized (
  select distinct g.work_id,g.episode_id from authoring.episode_entitlements g
  where g.auth_user_id=p_user and g.grant_type='OWN' and g.revoked_at is null
   and authoring.stage41_active_grant(p_user,g.episode_id)->>'grantType'='OWN'
 ), candidates as (
  select work_id from owned
  union
  select work_id from authoring.reader_progress where user_id=p_user and p_filter in ('reading','finished')
 ), visible as materialized (
  select e.work_id,e.episode_number n,o.episode_id is not null bought,p.progress,
   case when e.episode_number>2 and o.episode_id is null then authoring.stage41_active_grant(p_user,e.id) is null else false end missing
  from candidates c join public.episodes e on e.work_id=c.work_id
  join authoring.publication_heads h on h.episode_id=e.id
  left join owned o on o.work_id=e.work_id and o.episode_id=e.id
  left join authoring.reader_progress p on p.user_id=p_user and p.episode_id=e.id and p.work_id=e.work_id
  where authoring.library_visible(p_user,e.work_id,e.id)
 ), stats as (
  select work_id,max(n) latest,count(*) total,count(*) filter(where n>2) paid,count(*) filter(where bought) owned,
   min(n) filter(where bought) first_owned,min(n) filter(where missing) first_missing,count(*) filter(where missing) missing,
   count(progress)>0 started,count(*) filter(where progress>=90) finished_count
  from visible group by work_id
 ), books as (
  select c.work_id id,s.latest,coalesce(pref.enabled,true) alerts,case when s.total>0 then a.pen_name end pen,case when s.total>0 then w.title end title,coalesce(s.total,0) total,
   coalesce(s.paid,0) paid,coalesce(s.owned,0) owned,s.first_owned,s.first_missing,coalesce(s.missing,0) missing,
   coalesce(o.n,0)-coalesce(s.owned,0) restricted,coalesce(s.finished_count,0) finished_count,
   coalesce(s.started,false) started,
   coalesce((w.is_completed or w.status::text='COMPLETED') and s.paid>0 and s.owned=s.paid and o.n=s.owned,false) complete,
   coalesce((w.is_completed or w.status::text='COMPLETED') and s.total=s.finished_count and coalesce(o.n,0)=s.owned,false) finished
  from candidates c left join public.works w on w.id=c.work_id left join stats s on s.work_id=c.work_id
  left join public.authors a on a.id=w.author_id left join authoring.reader_alert_settings pref on pref.user_id=p_user and pref.work_id=c.work_id
  left join (select work_id,count(*) n from owned group by work_id) o on o.work_id=c.work_id
 ), filtered as (
  select *,row_number() over(order by case when p_sort='title' then lower(title) end,
   case when p_sort='owned' then owned end desc,id desc) pos from books
  where (coalesce(p_search,'')='' or strpos(lower(title),lower(p_search))>0 or strpos(lower(pen),lower(p_search))>0) and case p_filter when 'complete' then complete when 'partial' then owned>0 and not complete
   when 'reading' then started and not finished when 'finished' then finished when 'restricted' then restricted>0
   else owned+restricted>0 end
 ), batch as (select * from filtered where p_before is null or pos>(select pos from filtered where id=p_before) order by pos limit 21),
 page as (select * from batch order by pos limit 20)
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,'author',pen,'alerts',alerts,'latest',latest,'paid',paid,
  'owned',owned,'firstOwned',first_owned,'firstMissing',first_missing,'missing',missing,'restricted',restricted,
  'complete',complete,'finished',finished,'read',finished_count,'total',total) order by pos),'[]'),
  'next',case when (select count(*) from batch)>20 then (select id::text from page order by pos desc limit 1) end) into result from page;
 return result;
end $$;
revoke all on function public.dashboard_shelf(uuid,text,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function public.dashboard_shelf(uuid,text,bigint,text,text) to service_role;

create or replace function public.dashboard_history(p_user uuid,p_purchases boolean,p_before uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;stamp timestamptz;
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_before is not null then
  select created_at into stamp from authoring.crypto_point_ledger where auth_user_id=p_user and id=p_before;
  if not found then return '{"error":"INVALID_CURSOR","status":400}';end if;
 end if;
 with entries as (
  select l.* from authoring.crypto_point_ledger l where l.auth_user_id=p_user
   and (p_from is null or l.created_at >= (p_from::timestamp at time zone 'Asia/Seoul'))
   and (p_to is null or l.created_at < ((p_to+1)::timestamp at time zone 'Asia/Seoul'))
   and (not p_purchases or l.entry_type='EPISODE_SPEND') and (p_before is null or (l.created_at,l.id)<(stamp,p_before))
  order by l.created_at desc,l.id desc limit 21
 ), page as (select * from entries order by created_at desc,id desc limit 20),
 receipts as (
  select l.*,coalesce(g.work_id,b.work_id) wid,coalesce(array_length(b.episode_ids,1),1) qty,
   case when authoring.library_visible(p_user,g.work_id,g.episode_id) then e.episode_number end episode
  from page l left join authoring.episode_entitlements g on l.ref_type='EPISODE_ENTITLEMENT' and g.id=l.ref_id and g.auth_user_id=p_user
  left join public.episodes e on e.id=g.episode_id
  left join authoring.bundle_orders b on l.ref_type='BUNDLE_ORDER' and b.id=l.ref_id and b.auth_user_id=p_user
 )
 select jsonb_build_object('balance',coalesce((select balance_after from authoring.crypto_point_ledger where auth_user_id=p_user order by created_at desc,id desc limit 1),0),
  'entries',coalesce(jsonb_agg(jsonb_build_object('id',r.id,'at',r.created_at,'kind',r.entry_type,'delta',r.delta_points,
   'balance',r.balance_after,'workId',r.wid::text,'title',w.title,'episode',r.episode,'quantity',r.qty) order by r.created_at desc,r.id desc),'[]'),
  'next',case when (select count(*) from entries)>20 then (select id from page order by created_at,id limit 1) end)
 into result from receipts r left join public.works w on w.id=r.wid and authoring.library_visible(p_user,r.wid,null);
 return result;
end $$;
revoke all on function public.dashboard_history(uuid,boolean,uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function public.dashboard_history(uuid,boolean,uuid,date,date) to service_role;

create or replace function authoring.sync_collection_notices(u uuid) returns void
language sql set search_path='' as $$
 with owners as (
  select g.work_id,min(g.granted_at) since from authoring.episode_entitlements g
  where g.auth_user_id=u and g.grant_type='OWN' and g.revoked_at is null
   and authoring.stage41_active_grant(u,g.episode_id)->>'grantType'='OWN'
  group by g.work_id
 )
 insert into authoring.reader_notifications(auth_user_id,kind,work_id,episode_id,title,body,link_path,created_at,collection_release)
 select u,'NEW_EPISODE',r.work_id,r.episode_id,left(w.title,140),left('#'||e.episode_number||' · '||coalesce(e.title,''),500),
  '/read/'||r.work_id||'/'||e.episode_number,r.released_at,true
 from owners o join authoring.collection_releases r on r.work_id=o.work_id and r.released_at>o.since
 join public.episodes e on e.id=r.episode_id join public.works w on w.id=r.work_id
 left join authoring.reader_alert_settings s on s.user_id=u and s.work_id=r.work_id
 where (s.user_id is null or (s.enabled and r.released_at>s.changed_at)) and r.released_at<=now() and not exists(select from authoring.reader_notifications n
   where n.auth_user_id=u and n.episode_id=r.episode_id and n.kind='NEW_EPISODE')
  and authoring.library_visible(u,r.work_id,r.episode_id)
 on conflict do nothing
$$;
revoke all on function authoring.sync_collection_notices(uuid) from public,anon,authenticated,service_role;
create or replace function public.stage43_reader_notifications(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_limit integer:=20;
 v_unread_only boolean:=false;
 v_id uuid;
 v_target uuid;
 v_kind text;
 v_work_id bigint;
 v_episode_id bigint;
 v_title text;
 v_body text;
 v_link text;
 v_row authoring.reader_notifications;
 v_items jsonb; anchor authoring.reader_notifications;
 v_unread integer:=0;
 v_updated integer:=0;
 v_is_admin boolean:=false;
 v_is_author boolean:=false;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage43_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if coalesce(p_action,'') not in ('list','mark-read','mark-all-read','enqueue')
  or p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;

 if p_action='list' then
  if (p_data-array['limit','unreadOnly','before'])<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  if p_data ? 'limit' then
   if jsonb_typeof(p_data->'limit')<>'number' or coalesce(p_data->>'limit','') !~ '^[1-9][0-9]?$'
    or (p_data->>'limit')::integer>50 then
    return jsonb_build_object('error','INVALID_LIMIT','status',400);
   end if;
   v_limit:=(p_data->>'limit')::integer;
  end if;
  if p_data ? 'unreadOnly' then
   if jsonb_typeof(p_data->'unreadOnly')<>'boolean' then
    return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
   end if;
   v_unread_only:=(p_data->'unreadOnly'='true'::jsonb);
  end if;
  if p_data ? 'before' then
   select * into anchor from authoring.reader_notifications where auth_user_id=p_user and id=(p_data->>'before')::uuid;
   if not found then return '{"error":"INVALID_CURSOR","status":400}';end if;
  end if;
  perform authoring.sync_collection_notices(p_user);
  select coalesce(jsonb_agg(authoring.stage43_notification_json(n)||jsonb_build_object('restored',n.restored) order by n.created_at desc,n.id desc),'[]'::jsonb)
  into v_items
  from (
   select * from authoring.reader_notifications rn
   where rn.auth_user_id=p_user and (not (rn.collection_release or rn.restored) or authoring.library_visible(p_user,rn.work_id,rn.episode_id)) and rn.kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and (not v_unread_only or not rn.is_read)
    and (anchor.id is null or (rn.created_at,rn.id)<(anchor.created_at,anchor.id))
   order by rn.created_at desc,rn.id desc
   limit v_limit+1
  ) n;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and (not (collection_release or restored) or authoring.library_visible(p_user,work_id,episode_id)) and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
  return jsonb_build_object('notifications',v_items-v_limit,'next',case when jsonb_array_length(v_items)>v_limit then v_items->(v_limit-1)->>'id' end,'unreadCount',v_unread);
 end if;

 if p_action='mark-read' then
  if (p_data-array['id'])<>'{}'::jsonb
   or coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  v_id:=(p_data->>'id')::uuid;
  update authoring.reader_notifications
  set is_read=true,read_at=coalesce(read_at,now())
  where id=v_id and auth_user_id=p_user and (not (collection_release or restored) or authoring.library_visible(p_user,work_id,episode_id)) and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM')
  returning * into v_row;
  if not found then
   return jsonb_build_object('error','NOTIFICATION_NOT_FOUND','status',404);
  end if;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and (not (collection_release or restored) or authoring.library_visible(p_user,work_id,episode_id)) and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
  return jsonb_build_object('read',true,'id',v_row.id::text,'unreadCount',v_unread);
 end if;

 if p_action='mark-all-read' then
  if p_data<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  perform authoring.sync_collection_notices(p_user);
  update authoring.reader_notifications
  set is_read=true,read_at=coalesce(read_at,now())
  where auth_user_id=p_user and (not (collection_release or restored) or authoring.library_visible(p_user,work_id,episode_id)) and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('updated',v_updated,'unreadCount',0);
 end if;

 -- p_action = 'enqueue'
 if (p_data-array['targetUserId','kind','workId','episodeId','title','body','linkPath'])<>'{}'::jsonb then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;
 if p_data ? 'targetUserId' and nullif(p_data->>'targetUserId','') is not null then
  if coalesce(p_data->>'targetUserId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  v_target:=(p_data->>'targetUserId')::uuid;
 else
  v_target:=p_user;
 end if;
 v_kind:=p_data->>'kind';
 if coalesce(v_kind,'') not in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;
 if p_data ? 'workId' and nullif(p_data->>'workId','') is not null then
  if coalesce(p_data->>'workId','') !~ '^[1-9][0-9]{0,18}$' then
   return jsonb_build_object('error','INVALID_ID','status',400);
  end if;
  v_work_id:=(p_data->>'workId')::bigint;
 end if;
 if p_data ? 'episodeId' and nullif(p_data->>'episodeId','') is not null then
  if coalesce(p_data->>'episodeId','') !~ '^[1-9][0-9]{0,18}$' then
   return jsonb_build_object('error','INVALID_ID','status',400);
  end if;
  v_episode_id:=(p_data->>'episodeId')::bigint;
 end if;
 v_title:=btrim(coalesce(p_data->>'title',''));
 v_body:=coalesce(p_data->>'body','');
 v_link:=coalesce(nullif(p_data->>'linkPath',''),'/');
 if char_length(v_title) not between 1 and 140
  or char_length(v_body) > 500
  or v_link !~ '^/[A-Za-z0-9/_?=&%-]{0,200}$'
  or left(v_link,2) = '//' then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;

 if v_target is distinct from p_user then
  select exists(select 1 from public.admin_users m where m.auth_user_id=p_user and m.is_active=true) into v_is_admin;
  if not v_is_admin then
   select exists(
    select 1 from public.works w
    join public.authors a on a.id=w.author_id
    join authoring.reader_subscriptions rs on rs.author_id=w.author_id and rs.user_id=v_target
    where w.id=v_work_id and a.auth_user_id=p_user and a.status::text='APPROVED'
   ) into v_is_author;
   if not (v_is_author and v_work_id is not null and v_kind in ('NEW_EPISODE','SYSTEM')) then
    return jsonb_build_object('error','FORBIDDEN','status',403);
   end if;
  end if;
 end if;

 if not exists(select 1 from auth.users where id=v_target) then
  return jsonb_build_object('error','USER_NOT_FOUND','status',404);
 end if;

 insert into authoring.reader_notifications(auth_user_id,kind,work_id,episode_id,title,body,link_path)
 values(v_target,v_kind,v_work_id,v_episode_id,v_title,v_body,v_link)
 returning * into v_row;

 return jsonb_build_object('notification',authoring.stage43_notification_json(v_row));
end $$;
revoke all on function public.stage43_reader_notifications(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stage43_reader_notifications(uuid,text,jsonb) to service_role;
create or replace function public.dashboard_suggestions(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with seen as (
  select work_id from authoring.reader_progress where user_id=p_user
  union select work_id from authoring.episode_entitlements where auth_user_id=p_user and revoked_at is null
 ), interests as (
  select tag,count(*) weight from seen join public.works w on w.id=work_id cross join lateral unnest(w.genre) tag
  where authoring.library_visible(p_user,w.id,null) group by tag
 ), picks as (
  select w.id,w.title,min(i.tag) genre,sum(i.weight) score from public.works w join interests i on i.tag=any(w.genre)
  where authoring.wallet_active_user(p_user) and not exists(select from seen where work_id=w.id)
   and authoring.library_visible(p_user,w.id,null)
  group by w.id,w.title order by score desc,w.id desc limit 4
 )
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,'genre',genre) order by score desc,id desc),'[]')) from picks
$$;
revoke all on function public.dashboard_suggestions(uuid) from public,anon,authenticated,service_role;
grant execute on function public.dashboard_suggestions(uuid) to service_role;
insert into authoring.migrations(version) values('launch-072') on conflict do nothing;
notify pgrst,'reload schema';
commit;
