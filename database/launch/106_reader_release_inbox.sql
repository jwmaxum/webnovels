-- The reader inbox is a projection of real publication events only.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or not exists(select from authoring.migrations where version='launch-073') then
   raise exception 'Reviewed launch-073 required';
 end if;
end $$;

-- Preserve when reading began across progress updates. For preexisting rows the
-- earliest known instant is the saved last_read_at, not the migration date.
alter table authoring.reader_progress add column if not exists first_read_at timestamptz;
create or replace function authoring.keep_read_start() returns trigger
language plpgsql set search_path='' as $$
begin
 new.first_read_at:=case when tg_op='INSERT' then new.last_read_at
   else coalesce(old.first_read_at,old.last_read_at) end;
 return new;
end $$;
revoke all on function authoring.keep_read_start() from public,anon,authenticated,service_role;
drop trigger if exists keep_read_start on authoring.reader_progress;
create trigger keep_read_start before insert or update on authoring.reader_progress
 for each row execute function authoring.keep_read_start();

alter table authoring.reader_notifications drop constraint if exists reader_notifications_kind_check;
alter table authoring.reader_notifications add constraint reader_notifications_kind_check
 check(kind in ('NEW_WORK','NEW_EPISODE','COMMENT_REPLY','WUF_READY','SYSTEM'));

-- No secondary notifications for an existing purchase becoming visible again.
-- Continue tracking restrictions for support and preserve previous events.
create or replace function authoring.refresh_blocked(w bigint,ep bigint) returns void
language plpgsql security definer set search_path='' as $$
begin
 insert into authoring.reader_blocked_purchases(user_id,episode_id,work_id)
 select g.auth_user_id,g.episode_id,w from authoring.episode_entitlements g
 where g.work_id=w and (ep is null or g.episode_id=ep) and g.grant_type='OWN' and g.revoked_at is null
 and not authoring.library_visible(g.auth_user_id,w,g.episode_id)
 and authoring.stage41_active_grant(g.auth_user_id,g.episode_id)->>'grantType'='OWN'
 on conflict do nothing;
 delete from authoring.reader_blocked_purchases b where b.work_id=w and (ep is null or b.episode_id=ep)
  and authoring.library_visible(b.user_id,w,b.episode_id);
end $$;
revoke all on function authoring.refresh_blocked(bigint,bigint) from public,anon,authenticated,service_role;

create or replace function authoring.reading_since(u uuid)
returns table(work_id bigint,since timestamptz) language sql stable set search_path='' as $$
 select p.work_id,min(coalesce(p.first_read_at,p.last_read_at))
 from authoring.reader_progress p
 where p.user_id=u and authoring.stage49_can_read(u,p.work_id,p.episode_id)
 group by p.work_id
$$;
revoke all on function authoring.reading_since(uuid) from public,anon,authenticated,service_role;

-- One row per user and real release. The publication-head trigger records only
-- first publications, including scheduled releases, never edits or restores.
create or replace function authoring.reader_releases(u uuid)
returns table(work_id bigint,episode_id bigint,released_at timestamptz,kind text)
language sql stable set search_path='' as $$
 with launches as (
  select w.id wid,r.episode_id eid,r.released_at stamp
  from authoring.reader_subscriptions s
  join public.works w on w.author_id=s.author_id
  cross join lateral (
   select cr.episode_id,cr.released_at from authoring.collection_releases cr
   where cr.work_id=w.id order by cr.released_at,cr.episode_id limit 1
  ) r
  where s.user_id=u and r.released_at>s.created_at
  -- A work already published before release recording began is never a new launch.
  and not exists(select from public.episodes e join authoring.publication_heads h on h.episode_id=e.id
    where e.work_id=w.id and e.id<>r.episode_id and h.published_at<r.released_at)
 ), releases as (
  select wid,eid,stamp,'NEW_WORK'::text category from launches
  union all
  select r.work_id,r.episode_id,r.released_at,'NEW_EPISODE'
  from authoring.reading_since(u) p join authoring.collection_releases r
   on r.work_id=p.work_id and r.released_at>p.since
  left join authoring.reader_alert_settings a on a.user_id=u and a.work_id=r.work_id
  where (a.user_id is null or (a.enabled and r.released_at>a.changed_at))
   and not exists(select from launches l where l.eid=r.episode_id)
 )
 select wid,eid,stamp,category from releases
 where stamp<=now() and authoring.library_visible(u,wid,eid)
$$;
revoke all on function authoring.reader_releases(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.sync_collection_notices(u uuid) returns void
language sql set search_path='' as $$
 insert into authoring.reader_notifications as n(auth_user_id,kind,work_id,episode_id,title,body,link_path,created_at,collection_release)
 select u,r.kind,r.work_id,r.episode_id,left(w.title,140),
  case when r.kind='NEW_WORK' then left(coalesce(a.pen_name,''),500)
   else left('#'||e.episode_number||' · '||coalesce(e.title,''),500) end,
  case when r.kind='NEW_WORK' then '/works/'||r.work_id else '/read/'||r.work_id||'/'||e.episode_number end,
  r.released_at,true
 from authoring.reader_releases(u) r join public.episodes e on e.id=r.episode_id and e.work_id=r.work_id
 join public.works w on w.id=r.work_id join public.authors a on a.id=w.author_id
 where not exists(select from authoring.reader_notifications prev where prev.auth_user_id=u
   and prev.collection_release and prev.episode_id=r.episode_id and prev.kind=r.kind)
 on conflict(auth_user_id,episode_id) where collection_release do update
 set kind=excluded.kind,body=excluded.body,link_path=excluded.link_path,title=excluded.title
 where n.kind<>excluded.kind
$$;
revoke all on function authoring.sync_collection_notices(uuid) from public,anon,authenticated,service_role;

create or replace function public.stage43_reader_notifications(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_limit integer:=20;
 v_unread_only boolean:=false;
 v_id uuid;
 eligible uuid[];
 v_row authoring.reader_notifications;
 v_items jsonb; anchor authoring.reader_notifications;
 v_unread integer:=0;
 v_updated integer:=0;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage43_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if coalesce(p_action,'') not in ('list','mark-read','mark-all-read')
  or p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
 end if;

 if p_action in ('list','mark-all-read') then perform authoring.sync_collection_notices(p_user); end if;
 -- Scope pagination, the badge, and all mutations to the same currently visible releases.
 select coalesce(array_agg(n.id),'{}'::uuid[]) into eligible
 from authoring.reader_notifications n join authoring.reader_releases(p_user) r
  on r.episode_id=n.episode_id and r.work_id=n.work_id and r.kind=n.kind
 where n.auth_user_id=p_user and n.collection_release and not n.restored;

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
   if coalesce(p_data->>'before','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return '{"error":"INVALID_CURSOR","status":400}';end if;
   select * into anchor from authoring.reader_notifications where auth_user_id=p_user and id=any(eligible) and id=(p_data->>'before')::uuid;
   if not found then return '{"error":"INVALID_CURSOR","status":400}';end if;
  end if;
  select coalesce(jsonb_agg(authoring.stage43_notification_json(n) order by n.created_at desc,n.id desc),'[]'::jsonb)
  into v_items
  from (
   select * from authoring.reader_notifications rn
   where rn.auth_user_id=p_user and rn.id=any(eligible) and (not v_unread_only or not rn.is_read)
    and (anchor.id is null or (rn.created_at,rn.id)<(anchor.created_at,anchor.id))
   order by rn.created_at desc,rn.id desc
   limit v_limit+1
  ) n;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and id=any(eligible) and not is_read;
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
  where id=v_id and auth_user_id=p_user and id=any(eligible)
  returning * into v_row;
  if not found then
   return jsonb_build_object('error','NOTIFICATION_NOT_FOUND','status',404);
  end if;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and id=any(eligible) and not is_read;
  return jsonb_build_object('read',true,'id',v_row.id::text,'unreadCount',v_unread);
 end if;

 if p_action='mark-all-read' then
  if p_data<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  update authoring.reader_notifications
  set is_read=true,read_at=coalesce(read_at,now())
  where auth_user_id=p_user and id=any(eligible) and not is_read;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('updated',v_updated,'unreadCount',0);
 end if;
end $$;
revoke all on function public.stage43_reader_notifications(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stage43_reader_notifications(uuid,text,jsonb) to service_role;

create or replace function public.reader_alert_setting(p_user uuid,p_work bigint,p_enabled boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_enabled is null or not exists(select from authoring.reading_since(p_user) f where f.work_id=p_work)
 then return '{"error":"NOT_FOLLOWED","status":403}';end if;
 perform authoring.sync_collection_notices(p_user);
 insert into authoring.reader_alert_settings as s(user_id,work_id,enabled) values(p_user,p_work,p_enabled)
 on conflict(user_id,work_id) do update set enabled=excluded.enabled,changed_at=now() where s.enabled<>excluded.enabled;
 return jsonb_build_object('enabled',p_enabled);
end $$;
revoke all on function public.reader_alert_setting(uuid,bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_alert_setting(uuid,bigint,boolean) to service_role;

-- Include readers of free episodes in per-work preferences. Preserve shelf
-- filters and the search and folder extensions installed by later releases.
do $patch$
declare src text:=pg_get_functiondef('public.subscription_shelf(uuid,text,bigint,text,text,text)'::regprocedure);
begin
 if strpos(src,'-- reading-alerts-v1')=0 then
  if strpos(src,$a$p_filter in ('reading','finished')$a$)=0 or strpos(src,$b$when 'alerts' then total+restricted>0$b$)=0 then
   raise exception 'Unexpected subscription shelf definition';
  end if;
  src:=replace(src,$a$p_filter in ('reading','finished')$a$,$a$p_filter in ('reading','finished','alerts') -- reading-alerts-v1$a$);
  execute replace(src,$b$when 'alerts' then total+restricted>0$b$,$b$when 'alerts' then resume is not null$b$);
 end if;
end $patch$;

insert into authoring.migrations(version) values ('launch-106') on conflict do nothing;
notify pgrst,'reload schema';
commit;
