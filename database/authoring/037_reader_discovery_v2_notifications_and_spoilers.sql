-- Stage 43 (authoring-037): Reader Discovery V2 (exclude tags, weekday schedule, 14-day new booster),
-- in-app reader notifications, and comment spoiler blur metadata.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='authoring-013')
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed authoring-013 prerequisites required for authoring-037';
 end if;
end $$;

-- ============================================================================
-- Part A: Private tables (RLS enabled + all direct privileges revoked)
-- ============================================================================
create table if not exists authoring.reader_notifications(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('NEW_EPISODE','COMMENT_REPLY','WUF_READY','SYSTEM')),
 work_id bigint references public.works(id) on delete set null,
 episode_id bigint references public.episodes(id) on delete set null,
 title text not null check(char_length(btrim(title)) between 1 and 140),
 body text not null default '' check(char_length(body) <= 500),
 link_path text not null default '/' check(link_path ~ '^/[A-Za-z0-9/_?=&%-]{0,200}$' and left(link_path,2) <> '//'),
 is_read boolean not null default false,
 read_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists reader_notifications_user_created_idx
 on authoring.reader_notifications(auth_user_id,is_read,created_at desc);

create table if not exists authoring.comment_spoilers(
 comment_id uuid primary key references public.comments(id) on delete cascade,
 is_spoiler boolean not null default true,
 marked_by uuid not null references auth.users(id) on delete restrict,
 updated_at timestamptz not null default now()
);

alter table authoring.reader_notifications enable row level security;
alter table authoring.comment_spoilers enable row level security;
revoke all on authoring.reader_notifications from public,anon,authenticated,service_role;
revoke all on authoring.comment_spoilers from public,anon,authenticated,service_role;

-- ============================================================================
-- Part B: Internal helpers (strict search_path, no direct table privileges)
-- ============================================================================
create or replace function authoring.stage43_active_user(p_user uuid)
returns boolean language sql stable set search_path='' as $$
 select p_user is not null
  and exists(select 1 from auth.users u where u.id=p_user and u.email_confirmed_at is not null
   and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now()))
  and not exists(select 1 from public.readers r where r.auth_user_id=p_user and r.status::text is distinct from 'ACTIVE')
  and not exists(select 1 from public.authors a where a.auth_user_id=p_user and a.status::text is distinct from 'APPROVED')
  and not exists(select 1 from public.admin_users m where m.auth_user_id=p_user and m.is_active is distinct from true)
  and (
   exists(select 1 from public.readers r where r.auth_user_id=p_user)
   or exists(select 1 from public.authors a where a.auth_user_id=p_user)
   or exists(select 1 from public.admin_users m where m.auth_user_id=p_user)
  )
$$;
revoke all on function authoring.stage43_active_user(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.stage43_adult_allowed(p_user uuid)
returns boolean language plpgsql stable set search_path='' as $$
declare v_ok boolean:=false;
begin
 if p_user is null then return false; end if;
 if to_regprocedure('authoring.is_adult_confirmed(uuid)') is not null then
  execute 'select authoring.is_adult_confirmed($1)' into v_ok using p_user;
  return coalesce(v_ok,false);
 end if;
 return false;
end $$;
revoke all on function authoring.stage43_adult_allowed(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.stage43_work_weekdays(p_work bigint)
returns smallint[] language plpgsql stable set search_path='' as $$
declare v_days smallint[];
begin
 if p_work is null or to_regclass('authoring.work_recurring_schedules') is null then
  return '{}'::smallint[];
 end if;
 execute 'select weekdays from authoring.work_recurring_schedules where work_id=$1 and enabled=true'
  into v_days using p_work;
 return coalesce(v_days,'{}'::smallint[]);
end $$;
revoke all on function authoring.stage43_work_weekdays(bigint) from public,anon,authenticated,service_role;

create or replace function authoring.stage43_work_visible(p_work bigint,p_allow_adult boolean default false)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.works w where w.id=p_work and authoring.stage8_visible(w.id)
  and w.content_type in ('NOVEL','WEBTOON')
  and (
   (w.rating::text in ('ALL','AGE_15')
    and not exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(to_jsonb(w.genre))='array'
     then to_jsonb(w.genre) else jsonb_build_array(w.genre) end) g where g in ('성인','19세 이상')))
   or (p_allow_adult and w.rating::text in ('ALL','AGE_15','AGE_19'))
  ))
$$;
revoke all on function authoring.stage43_work_visible(bigint,boolean) from public,anon,authenticated,service_role;

create or replace function authoring.stage43_notification_json(row_in authoring.reader_notifications)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object(
  'id',row_in.id::text,
  'kind',row_in.kind,
  'workId',case when row_in.work_id is not null then row_in.work_id::text else null end,
  'episodeId',case when row_in.episode_id is not null then row_in.episode_id::text else null end,
  'title',row_in.title,
  'body',row_in.body,
  'linkPath',row_in.link_path,
  'isRead',row_in.is_read,
  'readAt',row_in.read_at,
  'createdAt',row_in.created_at
 )
$$;
revoke all on function authoring.stage43_notification_json(authoring.reader_notifications) from public,anon,authenticated,service_role;

-- ============================================================================
-- Part C: Public RPC 1 - stage43_discover_v2
-- ============================================================================
create or replace function public.stage43_discover_v2(p_user uuid default null,p_query jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_allow_adult boolean:=authoring.stage43_adult_allowed(p_user);
 v_asof timestamptz:=now();
 v_limit integer:=24;
 v_sort text;
 v_type text;
 v_status text;
 v_ep_range text;
 v_rating text;
 v_genre text;
 v_pattern text;
 v_weekday smallint;
 v_new_booster boolean:=false;
 v_works jsonb;
begin
 if p_query is null or jsonb_typeof(p_query) is distinct from 'object' or length(p_query::text)>10000
  or exists(select 1 from jsonb_object_keys(p_query) k where k not in
   ('q','genre','status','epRange','rating','tags','excludeTags','weekday','newBooster','sort','type','limit','asOf')) then
  return jsonb_build_object('error','INVALID_QUERY','status',400);
 end if;

 if p_query ? 'asOf' then
  begin
   v_asof:=(p_query->>'asOf')::timestamptz;
  exception when others then
   return jsonb_build_object('error','INVALID_QUERY','status',400);
  end;
  if not isfinite(v_asof) or v_asof>now()+interval '1 minute' then
   return jsonb_build_object('error','INVALID_QUERY','status',400);
  end if;
 end if;

 if p_query ? 'limit' then
  if jsonb_typeof(p_query->'limit')<>'number' or coalesce(p_query->>'limit','') !~ '^[1-9][0-9]?$'
   or (p_query->>'limit')::integer>50 then
   return jsonb_build_object('error','INVALID_LIMIT','status',400);
  end if;
  v_limit:=(p_query->>'limit')::integer;
 end if;

 v_sort:=coalesce(nullif(p_query->>'sort',''),'latest');
 v_type:=coalesce(nullif(p_query->>'type',''),'NOVEL');
 v_status:=coalesce(nullif(p_query->>'status',''),'ALL');
 v_ep_range:=coalesce(nullif(p_query->>'epRange',''),'ALL');
 v_rating:=coalesce(nullif(p_query->>'rating',''),'ALL');
 v_genre:=coalesce(nullif(p_query->>'genre',''),'ALL');

 if v_sort not in ('latest','new','popular','episodes','new_booster')
  or v_type not in ('NOVEL','WEBTOON')
  or v_status not in ('ALL','ONGOING','COMPLETED')
  or v_ep_range not in ('ALL','1-25','26-100','101+')
  or v_rating not in ('ALL','ALL_AGES','AGE_15','AGE_19')
  or length(coalesce(p_query->>'q',''))>100
  or length(v_genre)>40
  or jsonb_typeof(coalesce(p_query->'tags','[]'))<>'array'
  or jsonb_array_length(coalesce(p_query->'tags','[]'))>10
  or exists(select 1 from jsonb_array_elements(coalesce(p_query->'tags','[]')) tg
   where jsonb_typeof(tg)<>'string' or length(tg#>>'{}') not between 1 and 40)
  or jsonb_typeof(coalesce(p_query->'excludeTags','[]'))<>'array'
  or jsonb_array_length(coalesce(p_query->'excludeTags','[]'))>10
  or exists(select 1 from jsonb_array_elements(coalesce(p_query->'excludeTags','[]')) etg
   where jsonb_typeof(etg)<>'string' or length(etg#>>'{}') not between 1 and 40) then
  return jsonb_build_object('error','INVALID_QUERY','status',400);
 end if;

 if p_query ? 'weekday' and nullif(p_query->>'weekday','') is not null then
  if coalesce(p_query->>'weekday','') !~ '^[0-6]$' then
   return jsonb_build_object('error','INVALID_WEEKDAY','status',400);
  end if;
  v_weekday:=(p_query->>'weekday')::smallint;
 end if;

 if p_query ? 'newBooster' then
  if jsonb_typeof(p_query->'newBooster')='boolean' then
   v_new_booster:=(p_query->'newBooster'='true'::jsonb);
  elsif p_query->>'newBooster' in ('true','1') then
   v_new_booster:=true;
  elsif p_query->>'newBooster' in ('false','0','') then
   v_new_booster:=false;
  else
   return jsonb_build_object('error','INVALID_QUERY','status',400);
  end if;
 end if;

 if v_rating='AGE_19' and not v_allow_adult then
  return jsonb_build_object(
   'works','[]'::jsonb,
   'totalReturned',0,
   'asOf',v_asof,
   'newBoosterWindowDays',14,
   'adultConfirmed',false,
   'adultRequired',true
  );
 end if;

 v_pattern:='%'||replace(replace(replace(coalesce(p_query->>'q',''),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';

 with base as (
  select
   w.id as work_id,
   eps.n as episode_count,
   coalesce(w.published_at,eps.first_at) as first_published_at,
   eps.last_at as last_published_at,
   case when ranking.n>=5 then ranking.n else null end as ranking_readers,
   authoring.stage43_work_weekdays(w.id) as weekdays,
   (coalesce(w.published_at,eps.first_at) is not null
    and coalesce(w.published_at,eps.first_at) >= v_asof - interval '14 days'
    and coalesce(w.published_at,eps.first_at) <= v_asof) as is_new_booster,
   jsonb_build_object(
    'id',w.id::text,'title',w.title,'author',w.author,'author_id',w.author_id::text,'genre',w.genre,'tags',w.tags,
    'description',w.description,'cover_image',w.cover_image,'view_count',w.view_count,'like_count',w.like_count,
    'created_at',w.created_at,'status',w.status::text,'content_type',w.content_type,'is_completed',w.is_completed,
    'is_top_recommended',w.is_top_recommended,'is_popular_work',w.is_popular_work,'is_new_work',w.is_new_work,
    'rating',w.rating,'ai_usage_type',w.ai_usage_type,'published_at',w.published_at,
    'episode_count',eps.n,
    'first_published_at',coalesce(w.published_at,eps.first_at),
    'last_published_at',eps.last_at,
    'ranking_readers',case when ranking.n>=5 then ranking.n else null end,
    'firstEpisodeNumber',eps.first_number,
    'weekdays',to_jsonb(authoring.stage43_work_weekdays(w.id)),
    'isNewBooster',(coalesce(w.published_at,eps.first_at) is not null
     and coalesce(w.published_at,eps.first_at) >= v_asof - interval '14 days'
     and coalesce(w.published_at,eps.first_at) <= v_asof),
    'distribution',case when d.mode='NON_EXCLUSIVE' and eps.n>0 then
     jsonb_build_object('mode','NON_EXCLUSIVE','externalLinks',d.external_links) else null end
   ) as item,
   w.title, w.author, w.description, w.genre, w.tags, w.status, w.is_completed, w.rating, w.content_type
  from public.works w
  left join authoring.work_distribution d on d.work_id=w.id
  cross join lateral(
   select count(*) n, min(h.published_at) first_at, max(h.published_at) last_at, min(e.episode_number) first_number
   from public.episodes e
   join authoring.publication_heads h on h.episode_id=e.id
   where e.work_id=w.id and authoring.stage8_visible(w.id,e.id) and h.published_at<=v_asof
  ) eps
  cross join lateral(
   select count(distinct ev.user_id) n
   from authoring.reader_events_v2 ev
   join public.readers r on r.auth_user_id=ev.user_id and r.status::text='ACTIVE'
   join auth.users u on u.id=ev.user_id and u.email_confirmed_at is not null
    and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=v_asof)
   where ev.work_id=w.id and ev.created_at>v_asof-interval '7 days' and ev.created_at<=v_asof
    and ev.event_type in ('OPEN','COMPLETE')
    and not exists(select 1 from public.authors a where a.id=w.author_id and a.auth_user_id=ev.user_id)
  ) ranking
  where authoring.stage43_work_visible(w.id,v_allow_adult)
   and w.content_type=v_type
   and (w.published_at is null or w.published_at<=v_asof)
 ),
 filtered as (
  select *
  from base b
  where (coalesce(p_query->>'q','')='' or b.title ilike v_pattern escape E'\\'
    or b.author ilike v_pattern escape E'\\' or coalesce(b.description,'') ilike v_pattern escape E'\\')
   and (v_genre in ('ALL','전체') or exists(select 1 from
    jsonb_array_elements_text(case when jsonb_typeof(to_jsonb(b.genre))='array' then to_jsonb(b.genre)
     else jsonb_build_array(b.genre) end) g where g=v_genre))
   and (v_status='ALL'
    or (v_status='COMPLETED' and (b.status::text='COMPLETED' or b.is_completed=true))
    or (v_status='ONGOING' and b.status::text<>'COMPLETED' and b.is_completed is distinct from true))
   and (v_rating='ALL' or (v_rating='ALL_AGES' and b.rating::text='ALL') or b.rating::text=v_rating)
   and (v_ep_range='ALL'
    or (v_ep_range='1-25' and b.episode_count between 1 and 25)
    or (v_ep_range='26-100' and b.episode_count between 26 and 100)
    or (v_ep_range='101+' and b.episode_count>=101))
   and not exists(
    select 1 from jsonb_array_elements_text(coalesce(p_query->'tags','[]')) wanted
    where not exists(
     select 1 from jsonb_array_elements_text(case when jsonb_typeof(to_jsonb(b.tags))='array' then to_jsonb(b.tags)
      else to_jsonb(string_to_array(coalesce(b.tags::text,''),',')) end) actual
     where authoring.stage16_tag(actual)=authoring.stage16_tag(wanted)
    )
   )
   and not exists(
    select 1 from jsonb_array_elements_text(coalesce(p_query->'excludeTags','[]')) excluded
    where exists(
     select 1 from jsonb_array_elements_text(case when jsonb_typeof(to_jsonb(b.tags))='array' then to_jsonb(b.tags)
      else to_jsonb(string_to_array(coalesce(b.tags::text,''),',')) end) actual
     where authoring.stage16_tag(actual)=authoring.stage16_tag(excluded)
    )
   )
   and (v_weekday is null or v_weekday = any(b.weekdays))
   and (not v_new_booster or b.is_new_booster)
   and (v_sort<>'popular' or b.ranking_readers>=5)
 ),
 ordered as (
  select f.item
  from filtered f
  order by
   case when v_sort='new_booster' then (case when f.is_new_booster then 1 else 0 end) else 0 end desc,
   case v_sort
    when 'latest' then coalesce(extract(epoch from f.last_published_at),0)
    when 'new' then coalesce(extract(epoch from f.first_published_at),0)
    when 'new_booster' then coalesce(extract(epoch from f.first_published_at),0)
    when 'popular' then coalesce(f.ranking_readers,0)::numeric
    else f.episode_count::numeric
   end desc,
   coalesce(f.ranking_readers,0) desc,
   f.work_id desc
  limit v_limit
 )
 select coalesce(jsonb_agg(item),'[]'::jsonb) into v_works from ordered;

 return jsonb_build_object(
  'works',v_works,
  'totalReturned',jsonb_array_length(v_works),
  'asOf',v_asof,
  'newBoosterWindowDays',14,
  'adultConfirmed',v_allow_adult
 );
end $$;
revoke all on function public.stage43_discover_v2(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.stage43_discover_v2(uuid,jsonb) to service_role;

-- ============================================================================
-- Part D: Public RPC 2 - stage43_reader_notifications
-- ============================================================================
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
  select coalesce(jsonb_agg(authoring.stage43_notification_json(n) order by n.created_at desc,n.id desc),'[]'::jsonb)
  into v_items
  from (
   select * from authoring.reader_notifications rn
   where rn.auth_user_id=p_user and (not v_unread_only or not rn.is_read)
   order by rn.created_at desc,rn.id desc
   limit v_limit
  ) n;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and not is_read;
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
  where id=v_id and auth_user_id=p_user
  returning * into v_row;
  if not found then
   return jsonb_build_object('error','NOTIFICATION_NOT_FOUND','status',404);
  end if;
  select count(*)::integer into v_unread from authoring.reader_notifications where auth_user_id=p_user and not is_read;
  return jsonb_build_object('read',true,'id',v_row.id::text,'unreadCount',v_unread);
 end if;

 if p_action='mark-all-read' then
  if p_data<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_NOTIFICATION','status',400);
  end if;
  update authoring.reader_notifications
  set is_read=true,read_at=coalesce(read_at,now())
  where auth_user_id=p_user and not is_read;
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
 if coalesce(v_kind,'') not in ('NEW_EPISODE','COMMENT_REPLY','WUF_READY','SYSTEM') then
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
revoke all on function public.stage43_reader_notifications(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage43_reader_notifications(uuid,text,jsonb) to service_role;

-- ============================================================================
-- Part E: Public RPC 3 - stage43_comment_spoiler
-- ============================================================================
create or replace function public.stage43_comment_spoiler(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_episode_id bigint;
 v_work_id bigint;
 v_comment_id uuid;
 v_is_spoiler boolean;
 v_comment public.comments;
 v_ids jsonb;
 v_allow_adult boolean:=authoring.stage43_adult_allowed(p_user);
 v_allowed boolean:=false;
begin
 if coalesce(p_action,'') not in ('list','set') or p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_SPOILER_REQUEST','status',400);
 end if;

 if p_action='list' then
  if (p_data-array['episodeId'])<>'{}'::jsonb
   or coalesce(p_data->>'episodeId','') !~ '^[1-9][0-9]{0,18}$' then
   return jsonb_build_object('error','INVALID_EPISODE_ID','status',400);
  end if;
  v_episode_id:=(p_data->>'episodeId')::bigint;
  select e.work_id into v_work_id from public.episodes e where e.id=v_episode_id;
  if not found or not authoring.stage43_work_visible(v_work_id,v_allow_adult) or not authoring.stage8_visible(v_work_id,v_episode_id) then
   return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404);
  end if;
  select coalesce(jsonb_agg(c.id::text order by c.created_at,c.id),'[]'::jsonb) into v_ids
  from public.comments c
  left join authoring.comment_spoilers cs on cs.comment_id=c.id
  where c.episode_id=v_episode_id and c.work_id=v_work_id
   and not c.is_deleted and not c.is_blocked and not c.is_hidden_by_author
   and coalesce(cs.is_spoiler,c.is_spoiler,false)=true;
  return jsonb_build_object('episodeId',v_episode_id::text,'spoilerCommentIds',v_ids);
 end if;

 -- p_action = 'set'
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not authoring.stage43_active_user(p_user) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if (p_data-array['commentId','isSpoiler'])<>'{}'::jsonb
  or coalesce(p_data->>'commentId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or jsonb_typeof(p_data->'isSpoiler') is distinct from 'boolean' then
  return jsonb_build_object('error','INVALID_SPOILER_REQUEST','status',400);
 end if;
 v_comment_id:=(p_data->>'commentId')::uuid;
 v_is_spoiler:=(p_data->'isSpoiler'='true'::jsonb);

 select * into v_comment from public.comments where id=v_comment_id and not is_deleted for update;
 if not found then
  return jsonb_build_object('error','COMMENT_NOT_FOUND','status',404);
 end if;

 v_allowed := (v_comment.user_id = p_user)
  or exists(select 1 from public.works w join public.authors a on a.id=w.author_id
   where w.id=v_comment.work_id and a.auth_user_id=p_user and a.status::text='APPROVED')
  or exists(select 1 from public.admin_users m where m.auth_user_id=p_user and m.is_active=true);
 if not v_allowed then
  return jsonb_build_object('error','FORBIDDEN','status',403);
 end if;

 insert into authoring.comment_spoilers(comment_id,is_spoiler,marked_by,updated_at)
 values(v_comment.id,v_is_spoiler,p_user,now())
 on conflict(comment_id) do update set
  is_spoiler=excluded.is_spoiler,
  marked_by=excluded.marked_by,
  updated_at=now();
 update public.comments set is_spoiler=v_is_spoiler where id=v_comment.id;

 return jsonb_build_object(
  'commentId',v_comment.id::text,
  'episodeId',case when v_comment.episode_id is not null then v_comment.episode_id::text else null end,
  'isSpoiler',v_is_spoiler
 );
end $$;
revoke all on function public.stage43_comment_spoiler(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage43_comment_spoiler(uuid,text,jsonb) to service_role;

insert into authoring.migrations(version) values('authoring-037') on conflict(version) do nothing;
notify pgrst,'reload schema';
commit;
