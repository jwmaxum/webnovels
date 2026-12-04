begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-070') then raise exception 'Reviewed launch-070 required';end if;
end $$;

create or replace function public.reader_collection(p_user uuid,p_work bigint,p_before bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_user is null and p_work is null then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_user is not null and not authoring.wallet_active_user(p_user) then
  return '{"error":"ACCOUNT_INACTIVE","status":403}';
 end if;
 with candidates as (
  select w.id,w.title,w.content_type,(coalesce(w.is_completed,false) or w.status::text='COMPLETED') finished
  from public.works w
  where ((p_work is not null and w.id=p_work) or (p_work is null and (p_before is null or w.id<p_before)
   and exists(select 1 from authoring.episode_entitlements g where g.auth_user_id=p_user and g.work_id=w.id
     and g.grant_type='OWN' and g.revoked_at is null)))
   and authoring.stage8_visible(w.id)
   and (not authoring.stage41_is_adult_work(w.rating::text,to_jsonb(w.genre)) or authoring.stage41_adult_ok(p_user))
 ), items as (
  select w.*,e.episode_number n,authoring.stage41_active_grant(p_user,e.id)->>'grantType' kind
  from candidates w join public.episodes e on e.work_id=w.id
  join authoring.publication_heads h on h.episode_id=e.id
  where e.episode_number>2 and authoring.stage8_visible(w.id,e.id)
 ), grouped as (
  select id,title,content_type,finished,count(*) paid,count(*) filter(where kind='OWN') owned,
   min(n) filter(where kind='OWN') first_owned,min(n) filter(where kind is null) first_missing,
   case when p_work is not null then jsonb_object_agg(n::text,kind) filter(where kind is not null) end grants
  from items group by id,title,content_type,finished
  having p_work is not null or bool_or(kind='OWN')
  order by id desc limit 21
 ), page as (select * from grouped order by id desc limit 20)
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object(
   'id',id::text,'title',title,'type',content_type,'paid',paid,'owned',owned,'firstOwned',first_owned,'firstMissing',first_missing,
   'complete',finished and paid>0 and owned=paid,'grants',coalesce(grants,'{}'::jsonb)
  ) order by id desc),'[]'::jsonb),
  'next',case when (select count(*) from grouped)>20 then min(id)::text end,
  'policy',authoring.stage41_policy(p_work)) into result from page;
 return result;
end $$;
revoke all on function public.reader_collection(uuid,bigint,bigint) from public,anon,authenticated,service_role;
grant execute on function public.reader_collection(uuid,bigint,bigint) to service_role;

-- One visibility check for private receipts, purchased works and release notices.
create or replace function authoring.library_visible(u uuid,w bigint,e bigint)
returns boolean language sql stable set search_path='' as $$
 select exists(select from public.works x where x.id=w and authoring.stage8_visible(w,e)
  and (not authoring.stage41_is_adult_work(x.rating::text,to_jsonb(x.genre)) or authoring.stage41_adult_ok(u)))
$$;
revoke all on function authoring.library_visible(uuid,bigint,bigint) from public,anon,authenticated,service_role;

create or replace function public.reader_shelf(p_user uuid,p_filter text,p_before bigint)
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
   and (p_before is null or g.work_id<p_before)
   and authoring.stage41_active_grant(p_user,g.episode_id)->>'grantType'='OWN'
 ), candidates as (
  select work_id from owned
  union
  select work_id from authoring.reader_progress where user_id=p_user and p_filter in ('reading','finished')
   and (p_before is null or work_id<p_before)
 ), visible as materialized (
  select e.work_id,e.episode_number n,o.episode_id is not null bought,p.progress,
   case when e.episode_number>2 and o.episode_id is null then authoring.stage41_active_grant(p_user,e.id) is null else false end missing
  from candidates c join public.episodes e on e.work_id=c.work_id
  join authoring.publication_heads h on h.episode_id=e.id
  left join owned o on o.work_id=e.work_id and o.episode_id=e.id
  left join authoring.reader_progress p on p.user_id=p_user and p.episode_id=e.id and p.work_id=e.work_id
  where authoring.library_visible(p_user,e.work_id,e.id)
 ), stats as (
  select work_id,count(*) total,count(*) filter(where n>2) paid,count(*) filter(where bought) owned,
   min(n) filter(where bought) first_owned,min(n) filter(where missing) first_missing,count(*) filter(where missing) missing,
   count(progress)>0 started,count(*) filter(where progress>=90) finished_count
  from visible group by work_id
 ), books as (
  select c.work_id id,case when s.total>0 then w.title end title,coalesce(s.total,0) total,
   coalesce(s.paid,0) paid,coalesce(s.owned,0) owned,s.first_owned,s.first_missing,coalesce(s.missing,0) missing,
   coalesce(o.n,0)-coalesce(s.owned,0) restricted,coalesce(s.finished_count,0) finished_count,
   coalesce(s.started,false) started,
   coalesce((w.is_completed or w.status::text='COMPLETED') and s.paid>0 and s.owned=s.paid and o.n=s.owned,false) complete,
   coalesce((w.is_completed or w.status::text='COMPLETED') and s.total=s.finished_count and coalesce(o.n,0)=s.owned,false) finished
  from candidates c left join public.works w on w.id=c.work_id left join stats s on s.work_id=c.work_id
  left join (select work_id,count(*) n from owned group by work_id) o on o.work_id=c.work_id
 ), filtered as (
  select * from books where case p_filter when 'complete' then complete when 'partial' then owned>0 and not complete
   when 'reading' then started and not finished when 'finished' then finished when 'restricted' then restricted>0
   else owned+restricted>0 end order by id desc limit 21
 ), page as (select * from filtered order by id desc limit 20)
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,'paid',paid,
  'owned',owned,'firstOwned',first_owned,'firstMissing',first_missing,'missing',missing,'restricted',restricted,
  'complete',complete,'finished',finished,'read',finished_count,'total',total) order by id desc),'[]'),
  'next',case when (select count(*) from filtered)>20 then min(id)::text end) into result from page;
 return result;
end $$;
revoke all on function public.reader_shelf(uuid,text,bigint) from public,anon,authenticated,service_role;
grant execute on function public.reader_shelf(uuid,text,bigint) to service_role;

create or replace function public.reader_point_history(p_user uuid,p_purchases boolean,p_before uuid)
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
revoke all on function public.reader_point_history(uuid,boolean,uuid) from public,anon,authenticated,service_role;
grant execute on function public.reader_point_history(uuid,boolean,uuid) to service_role;

-- Only new publication heads generate events. Revisions update an existing head.
create table if not exists authoring.collection_releases(
 episode_id bigint primary key references public.episodes(id) on delete cascade,
 work_id bigint not null references public.works(id) on delete cascade,
 released_at timestamptz not null
);
create index if not exists collection_releases_work on authoring.collection_releases(work_id,released_at);
alter table authoring.collection_releases enable row level security;
revoke all on authoring.collection_releases from public,anon,authenticated,service_role;
create or replace function authoring.record_collection_release() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into authoring.collection_releases(episode_id,work_id,released_at)
 select e.id,e.work_id,new.published_at from public.episodes e where e.id=new.episode_id
 on conflict(episode_id) do nothing;
 return new;
end $$;
revoke all on function authoring.record_collection_release() from public,anon,authenticated,service_role;
drop trigger if exists collection_release on authoring.publication_heads;
create trigger collection_release after insert on authoring.publication_heads
 for each row execute function authoring.record_collection_release();

alter table authoring.reader_notifications add column if not exists collection_release boolean not null default false;
create unique index if not exists collection_notice_once on authoring.reader_notifications(auth_user_id,episode_id) where collection_release;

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
 where r.released_at<=now() and not exists(select from authoring.reader_notifications n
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
 v_items jsonb;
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
  if (p_data-array['limit','unreadOnly'])<>'{}'::jsonb then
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
  perform authoring.sync_collection_notices(p_user);
  select coalesce(jsonb_agg(authoring.stage43_notification_json(n) order by n.created_at desc,n.id desc),'[]'::jsonb)
  into v_items
  from (
   select * from authoring.reader_notifications rn
   where rn.auth_user_id=p_user and (not rn.collection_release or authoring.library_visible(p_user,rn.work_id,rn.episode_id)) and rn.kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and (not v_unread_only or not rn.is_read)
   order by rn.created_at desc,rn.id desc
   limit v_limit
  ) n;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and (not collection_release or authoring.library_visible(p_user,work_id,episode_id)) and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
  return jsonb_build_object('notifications',v_items,'unreadCount',v_unread);
 end if;

 if p_action='mark-read' then
  if (p_data-array['id'])<>'{}'::jsonb
   or coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  v_id:=(p_data->>'id')::uuid;
  update authoring.reader_notifications
  set is_read=true,read_at=coalesce(read_at,now())
  where id=v_id and auth_user_id=p_user and (not collection_release or authoring.library_visible(p_user,work_id,episode_id)) and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM')
  returning * into v_row;
  if not found then
   return jsonb_build_object('error','NOTIFICATION_NOT_FOUND','status',404);
  end if;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and (not collection_release or authoring.library_visible(p_user,work_id,episode_id)) and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
  return jsonb_build_object('read',true,'id',v_row.id::text,'unreadCount',v_unread);
 end if;

 if p_action='mark-all-read' then
  if p_data<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  perform authoring.sync_collection_notices(p_user);
  update authoring.reader_notifications
  set is_read=true,read_at=coalesce(read_at,now())
  where auth_user_id=p_user and (not collection_release or authoring.library_visible(p_user,work_id,episode_id)) and kind in ('NEW_EPISODE','COMMENT_REPLY','SYSTEM') and not is_read;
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

create or replace function authoring.stage41_quote_internal(p_user uuid,p_work_id bigint,p_episode_id bigint,p_episode_number integer default null)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 v_work_id bigint; v_work_title text; v_work_type text; v_work_rating text; v_work_genre jsonb; v_author_id bigint;
 v_ep_id bigint; v_ep_num integer; v_ep_title text; v_ep_free boolean; v_ep_policy text; v_version_id uuid;
 v_pol jsonb; v_free_count integer; v_own_price integer; v_rental_price integer; v_rental_hours integer;
 v_is_adult boolean; v_is_free boolean; v_is_author boolean:=false;
 v_grant jsonb; v_rental_credit integer:=0; v_own_final integer;
 v_bal integer:=0; v_auth_ok boolean:=false;
 v_bundles jsonb:='[]'::jsonb;
 v_kind text; v_limit integer;
 v_ep_ids bigint[]; v_numbers integer[]; v_excl_ids bigint[]; v_total_in_window integer;
 v_final_pts integer;
begin
 select e.id,e.work_id,e.episode_number,coalesce(v.title,e.title),e.is_free,e.access_policy,h.version_id,
  w.title,w.content_type::text,w.rating::text,to_jsonb(w.genre),w.author_id
 into v_ep_id,v_work_id,v_ep_num,v_ep_title,v_ep_free,v_ep_policy,v_version_id,
  v_work_title,v_work_type,v_work_rating,v_work_genre,v_author_id
 from public.episodes e
 join public.works w on w.id=e.work_id
 join authoring.publication_heads h on h.episode_id=e.id
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
 where ((p_episode_id is not null and e.id=p_episode_id and (p_work_id is null or e.work_id=p_work_id))
   or (p_episode_id is null and p_work_id is not null and p_episode_number is not null and e.work_id=p_work_id and e.episode_number=p_episode_number))
  and authoring.stage8_visible(w.id,e.id);
 if not found then
  return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404);
 end if;

 v_is_adult:=authoring.stage41_is_adult_work(v_work_rating,v_work_genre);
 if v_is_adult and not authoring.stage41_adult_ok(p_user) then
  return jsonb_build_object('error','ADULT_VERIFICATION_REQUIRED','status',403);
 end if;

 v_pol:=authoring.stage41_policy(v_work_id);
 v_free_count:=(v_pol->>'freeEpisodeCount')::integer;
 v_own_price:=(v_pol->>'ownPricePoints')::integer;
 v_rental_price:=(v_pol->>'rentalPricePoints')::integer;
 v_rental_hours:=(v_pol->>'rentalDurationHours')::integer;

 if p_user is not null and authoring.wallet_active_user(p_user) then
  v_auth_ok:=true;
  select coalesce(l.balance_after,0) into v_bal from authoring.crypto_point_ledger l
  where l.auth_user_id=p_user order by l.created_at desc,l.id desc limit 1;
  v_bal:=coalesce(v_bal,0);
  v_is_author:=exists(select 1 from public.authors a where a.id=v_author_id and a.auth_user_id=p_user and a.status::text='APPROVED');
 end if;

 v_is_free:=authoring.stage41_episode_is_free(v_ep_free,v_ep_policy,v_ep_num,v_free_count);
 v_grant:=case when v_auth_ok then authoring.stage41_active_grant(p_user,v_ep_id) else null end;


 v_own_final:=case when v_is_free or v_grant is not null or v_is_author then 0 else v_own_price end;
 if not v_is_author then
 for v_kind,v_limit in select * from (values ('BUNDLE_5',5),('BUNDLE_10',10),('BUNDLE_ALL',1000000)) k loop
   with paid_pool as (
    select e2.id,e2.episode_number,
     (authoring.stage41_active_grant(case when v_auth_ok then p_user else null end,e2.id)) as gr
    from public.episodes e2
    join authoring.publication_heads h2 on h2.episode_id=e2.id
    where e2.work_id=v_work_id and authoring.stage8_visible(v_work_id,e2.id)
     and not authoring.stage41_episode_is_free(e2.is_free,e2.access_policy::text,e2.episode_number,v_free_count)
     and (v_kind='BUNDLE_ALL' or e2.episode_number>=v_ep_num)
    order by e2.episode_number asc,e2.id asc
    limit v_limit
   ),

   available as (select id,episode_number,gr is not null as excluded from paid_pool)
   select count(*),coalesce(array_agg(id order by episode_number,id) filter(where not excluded),'{}'),
    coalesce(array_agg(id order by episode_number,id) filter(where excluded),'{}')
   ,coalesce(array_agg(episode_number order by episode_number,id) filter(where not excluded),'{}')
   into v_total_in_window,v_ep_ids,v_excl_ids,v_numbers from available;
   v_final_pts:=cardinality(v_ep_ids)*v_own_price;
   v_bundles:=v_bundles||jsonb_build_array(jsonb_build_object(
    'kind',v_kind,'grantType','OWN','discountBps',0,'discountPercent',0,
    'windowCount',v_total_in_window,'episodeCount',cardinality(v_ep_ids),'excludedCount',cardinality(v_excl_ids),
    'episodeNumbers',to_jsonb(v_numbers),'selection',md5(v_ep_ids::text),'episodeIds',to_jsonb(v_ep_ids),'excludedEpisodeIds',to_jsonb(v_excl_ids),
    'listPoints',v_final_pts,'rentalCreditPoints',0,'discountPoints',0,'finalPoints',v_final_pts));
 end loop;
 end if;
 return jsonb_build_object(
  'workId',v_work_id::text,
  'workTitle',v_work_title,
  'contentType',v_work_type,
  'episodeId',v_ep_id::text,
  'episodeNumber',v_ep_num,
  'episodeTitle',v_ep_title,
  'versionId',v_version_id,
  'authRequired',not v_auth_ok,
  'balance',v_bal,
  'freeEpisode',v_is_free,
  'authorOwned',v_is_author,
  'accessGranted',v_auth_ok and (v_is_free or v_is_author or v_grant is not null),
  'activeGrant',v_grant,
  'policy',v_pol,
  'rental',jsonb_build_object(
   'eligible',false,
   'pricePoints',case when v_is_free then 0 else v_rental_price end,
   'durationHours',v_rental_hours
  ),
  'own',jsonb_build_object(
   'eligible',v_own_final>0,
   'pricePoints',case when v_is_free then 0 else v_own_price end,
   'upgradeFromRental',v_rental_credit>0,
   'upgradeDiscountPoints',v_rental_credit,
   'finalPoints',v_own_final
  ),
  'bundles',v_bundles
 );
end $$;

create or replace function public.stage41_unlock_episode(p_user uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_work_id bigint; v_ep_id bigint; v_mode text; v_bkind text; v_bgrant text; v_idem uuid;
 v_fp text; v_cached authoring.entitlement_idempotency;
 v_quote jsonb; v_bal integer; v_next_bal integer; v_expected integer;
 v_price integer; v_source text; v_expires timestamptz;
 v_ent_id uuid; v_bundle_id uuid; v_bundle jsonb; v_ep_ids bigint[]; v_excl_ids bigint[];
 v_list_pts integer; v_disc_pts integer; v_final_pts integer; v_per_ep integer; v_target_ep bigint;
 v_result jsonb;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.wallet_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if jsonb_typeof(p_data) is distinct from 'object'
  or (p_data-array['workId','episodeId','mode','bundleKind','bundleGrantType','expectedPoints','expectedUnitPoints','selection','idempotencyKey'])<>'{}'::jsonb
  or coalesce(p_data->>'episodeId','') !~ '^[1-9][0-9]{0,17}$'
  or (p_data?'workId' and coalesce(p_data->>'workId','') !~ '^[1-9][0-9]{0,17}$')
  or coalesce(p_data->>'mode','') not in ('RENTAL_72H','OWN','BUNDLE')
  or coalesce(p_data->>'idempotencyKey','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;

 v_ep_id:=(p_data->>'episodeId')::bigint;
 v_work_id:=case when p_data?'workId' then (p_data->>'workId')::bigint else null end;
 v_mode:=p_data->>'mode';
 v_bkind:=p_data->>'bundleKind';
 v_bgrant:=p_data->>'bundleGrantType';
 v_idem:=(p_data->>'idempotencyKey')::uuid;
 if p_data?'expectedPoints' then
  if jsonb_typeof(p_data->'expectedPoints') <> 'number' or (p_data->>'expectedPoints') !~ '^[0-9]{1,10}$' then
   return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
  end if;
  if (p_data->>'expectedPoints')::bigint > 2147483647 then
   return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
  end if;
  v_expected:=(p_data->>'expectedPoints')::integer;
 end if;

 if v_mode='BUNDLE' then
  if coalesce(v_bkind,'') not in ('BUNDLE_5','BUNDLE_10','BUNDLE_ALL')
   or coalesce(v_bgrant,'') not in ('RENTAL_72H','OWN') then
   return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
  end if;
 elsif p_data?'bundleKind' or p_data?'bundleGrantType' then
  return jsonb_build_object('error','INVALID_ENTITLEMENT_REQUEST','status',400);
 end if;

 perform pg_advisory_xact_lock(hashtextextended('crypto-ledger:'||p_user::text,0));

 v_fp:=encode(sha256(convert_to(
  coalesce(v_work_id::text,'')||':'||v_ep_id::text||':'||v_mode||':'||coalesce(v_bkind,'')||':'||coalesce(v_bgrant,'')
   ||coalesce(':'||v_expected::text,'')||coalesce(':'||(p_data->>'expectedUnitPoints'),'')||coalesce(':'||(p_data->>'selection'),''),
  'UTF8'
 )),'hex');

 select * into v_cached from authoring.entitlement_idempotency
 where auth_user_id=p_user and idempotency_key=v_idem;
 if found then
  if v_cached.request_fingerprint<>v_fp then
   return jsonb_build_object('error','IDEMPOTENCY_CONFLICT','status',409);
  end if;
  return v_cached.response||jsonb_build_object('replayed',true);
 end if;

 if v_expected is null or v_mode='RENTAL_72H' or (v_mode='BUNDLE' and v_bgrant<>'OWN') then
  return '{"error":"INVALID_ENTITLEMENT_REQUEST","status":400}';
 end if;
 perform pg_advisory_xact_lock_shared(69001,1);
 v_quote:=authoring.stage41_quote_internal(p_user,v_work_id,v_ep_id);
 if v_quote?'error' then
  return v_quote;
 end if;
 v_work_id:=(v_quote->>'workId')::bigint;
 v_bal:=coalesce((v_quote->>'balance')::integer,0);

 if (v_quote->>'freeEpisode')::boolean or (v_quote->>'authorOwned')::boolean then
  return jsonb_build_object('error','ALREADY_ACCESSIBLE','status',409,'quote',v_quote);
 end if;

 if v_mode='BUNDLE' then
  if (p_data->'expectedUnitPoints') is distinct from (v_quote#>'{policy,ownPricePoints}') then
   return jsonb_build_object('error','PRICE_CHANGED','status',409,'quote',v_quote);
  end if;
  select b into v_bundle from jsonb_array_elements(v_quote->'bundles') b
   where b->>'kind'=v_bkind and b->>'grantType'=v_bgrant limit 1;
  if v_bundle is null or coalesce((v_bundle->>'episodeCount')::integer,0)=0 then
   return jsonb_build_object('error','BUNDLE_NO_ELIGIBLE_EPISODES','status',409,'quote',v_quote);
  end if;
  -- A replacement episode can leave the same total. Require the exact ordered selection.
  if (p_data->>'selection') is distinct from (v_bundle->>'selection') then
   return jsonb_build_object('error','PRICE_CHANGED','status',409,'quote',v_quote);
  end if;
  v_price:=(v_bundle->>'finalPoints')::integer;
 else
  if v_quote->'activeGrant'->>'grantType' is not null then
   return jsonb_build_object('error','ALREADY_OWNED','status',409,'quote',v_quote);
  end if;
  v_price:=(v_quote->'own'->>'finalPoints')::integer;
 end if;
 if v_expected is not null and v_expected<>v_price then
  return jsonb_build_object('error','PRICE_CHANGED','status',409,'quote',v_quote);
 end if;
 if v_bal<v_price then
  return jsonb_build_object('error','INSUFFICIENT_POINTS','status',402,'requiredPoints',v_price,'balance',v_bal);
 end if;

 if v_mode='OWN' then
  v_source:='SINGLE';
  insert into authoring.episode_entitlements(
   auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at,idempotency_key
  ) values(
   p_user,v_work_id,v_ep_id,'OWN',v_source,v_price,now(),null,v_idem
  ) returning id into v_ent_id;
  v_next_bal:=v_bal-v_price;
  insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail)
  values(p_user,'EPISODE_SPEND',-v_price,v_next_bal,'EPISODE_ENTITLEMENT',v_ent_id,
   jsonb_build_object('workId',v_work_id::text,'episodeId',v_ep_id::text,'mode','OWN','sourceType',v_source,'upgradeDiscountPoints',(v_quote->'own'->>'upgradeDiscountPoints')::integer));
  perform authoring.crypto_sync_reader_points(p_user,v_next_bal);
  v_result:=jsonb_build_object(
   'unlocked',true,'replayed',false,'mode','OWN','sourceType',v_source,'pointsSpent',v_price,'balance',v_next_bal,
   'entitlement',authoring.stage41_active_grant(p_user,v_ep_id)
  );

 else -- BUNDLE
  v_final_pts:=v_price;
  select array_agg(x::bigint) into v_ep_ids from jsonb_array_elements_text(v_bundle->'episodeIds') x;
  select coalesce(array_agg(x::bigint),'{}'::bigint[]) into v_excl_ids from jsonb_array_elements_text(v_bundle->'excludedEpisodeIds') x;
  v_list_pts:=(v_bundle->>'listPoints')::integer;
  v_disc_pts:=v_list_pts-v_final_pts;

  insert into authoring.bundle_orders(
   auth_user_id,work_id,bundle_kind,grant_type,episode_ids,excluded_episode_ids,
   list_points,discount_points,paid_points,idempotency_key
  ) values(
   p_user,v_work_id,v_bkind,v_bgrant,v_ep_ids,coalesce(v_excl_ids,'{}'::bigint[]),
   v_list_pts,v_disc_pts,v_final_pts,v_idem
  ) returning id into v_bundle_id;

  v_expires:=null;
  v_per_ep:=floor(v_final_pts::numeric/cardinality(v_ep_ids))::integer;
  foreach v_target_ep in array v_ep_ids loop
   insert into authoring.episode_entitlements(
    auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at,bundle_order_id,idempotency_key
   ) values(
    p_user,v_work_id,v_target_ep,v_bgrant,'BUNDLE',v_per_ep,now(),v_expires,v_bundle_id,v_idem
   );
  end loop;

  v_next_bal:=v_bal-v_final_pts;
  insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail)
  values(p_user,'EPISODE_SPEND',-v_final_pts,v_next_bal,'BUNDLE_ORDER',v_bundle_id,
   jsonb_build_object('workId',v_work_id::text,'bundleKind',v_bkind,'grantType',v_bgrant,'episodeCount',cardinality(v_ep_ids),'excludedCount',coalesce(cardinality(v_excl_ids),0)));
  perform authoring.crypto_sync_reader_points(p_user,v_next_bal);

  v_result:=jsonb_build_object(
   'unlocked',true,'replayed',false,'mode','BUNDLE','bundleKind',v_bkind,'bundleGrantType',v_bgrant,
   'bundleOrderId',v_bundle_id,'unlockedEpisodeCount',cardinality(v_ep_ids),'excludedCount',coalesce(cardinality(v_excl_ids),0),
   'pointsSpent',v_final_pts,'balance',v_next_bal,
   'entitlement',authoring.stage41_active_grant(p_user,v_ep_id)
  );
 end if;

 insert into authoring.entitlement_idempotency(auth_user_id,idempotency_key,request_fingerprint,response)
 values(p_user,v_idem,v_fp,v_result);
 return v_result;
end $$;

revoke all on function authoring.stage41_quote_internal(uuid,bigint,bigint,integer) from public,anon,authenticated,service_role;
revoke all on function public.stage41_unlock_episode(uuid,jsonb),public.stage43_reader_notifications(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stage41_unlock_episode(uuid,jsonb),public.stage43_reader_notifications(uuid,text,jsonb) to service_role;
insert into authoring.migrations(version) values('launch-071') on conflict do nothing;
notify pgrst,'reload schema';
commit;
