-- Stage 38: progressive domestic first-work registration, 19+ self-attestation,
-- and two-tier post-publication edit governance (minor <=5% immediate + audit / major review).
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='authoring-022')
  or not exists(select 1 from authoring.migrations where version='authoring-034') then
  raise exception 'Reviewed authoring-022 and authoring-034 prerequisites required';
 end if;
end $$;

-- ============================================================================
-- Part A: Unblock DOMESTIC_SETTLEMENT for first private work registration
-- ============================================================================
do $$
declare constraint_name text;
begin
 select c.conname into constraint_name
 from pg_constraint c
 where c.conrelid='authoring.first_work_registrations'::regclass
  and c.contype='c'
  and pg_get_constraintdef(c.oid) like '%registration_path%'
  and pg_get_constraintdef(c.oid) not like '%DOMESTIC_SETTLEMENT%'
 limit 1;
 if constraint_name is not null then
  execute format('alter table authoring.first_work_registrations drop constraint %I',constraint_name);
 end if;
 if not exists(
  select 1 from pg_constraint c
  where c.conrelid='authoring.first_work_registrations'::regclass
   and c.contype='c'
   and pg_get_constraintdef(c.oid) like '%DOMESTIC_SETTLEMENT%'
 ) then
  alter table authoring.first_work_registrations
   add constraint first_work_registrations_path_check
   check (registration_path in ('DOMESTIC_SETTLEMENT','NO_SETTLEMENT','FOREIGN'));
 end if;
end $$;

create or replace function public.creator_works(
 p_user_id uuid,p_action text,p_work_id bigint default null,p_data jsonb default '{}',
 p_key uuid default null,p_filter text default 'all',p_after bigint default 0
) returns jsonb language plpgsql security definer set search_path='' as $$
declare author public.authors; registration authoring.first_work_registrations;
 requires_path boolean; selected_path text; result jsonb;
begin
 if p_action is distinct from 'first-registration' and p_action is distinct from 'create' then
  return authoring.first_registration_original_works(p_user_id,p_action,p_work_id,p_data,p_key,p_filter,p_after);
 end if;
 select * into author from public.authors where auth_user_id=p_user_id for update;
 if not found or author.status::text is distinct from 'APPROVED' then
  return jsonb_build_object('error','AUTHOR_REQUIRED','status',403);
 end if;
 if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null
    and is_anonymous is not true and (banned_until is null or banned_until<=now()))
  or exists(select 1 from public.readers where auth_user_id=p_user_id and status::text is distinct from 'ACTIVE')
  or exists(select 1 from public.admin_users where auth_user_id=p_user_id and is_active is distinct from true) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 select * into registration from authoring.first_work_registrations where author_id=author.id;
 requires_path:=registration.author_id is null and not exists(select 1 from public.works where author_id=author.id);
 if p_action='first-registration' then
  return jsonb_build_object('required',requires_path);
 end if;

 if jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_REQUEST','status',400);
 end if;
 if p_data?'firstWorkPath' then
  selected_path:=p_data->>'firstWorkPath';
  if selected_path is null or selected_path not in ('DOMESTIC_SETTLEMENT','NO_SETTLEMENT','FOREIGN') then
   return jsonb_build_object('error','INVALID_FIELD','status',400);
  end if;
 end if;
 if registration.request_key=p_key and selected_path is not null and selected_path<>registration.registration_path then
  return jsonb_build_object('error','IDEMPOTENCY_CONFLICT','status',409);
 end if;
 if requires_path and selected_path is null then
  return jsonb_build_object('error','FIRST_WORK_PATH_REQUIRED','status',400);
 end if;
 result:=authoring.first_registration_original_works(p_user_id,p_action,p_work_id,p_data-'firstWorkPath',p_key,p_filter,p_after);
 if requires_path and result->'created'='true'::jsonb then
  insert into authoring.first_work_registrations(author_id,request_key,registration_path)
  values(author.id,p_key,selected_path);
 end if;
 return result;
end $$;
revoke all on function public.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) to service_role;

-- ============================================================================
-- Part B: 19+ member self-attestation and adult-aware public catalog/content
-- ============================================================================
create table if not exists authoring.adult_confirmations(
 auth_user_id uuid primary key references auth.users(id) on delete cascade,
 birth_year smallint not null check(birth_year between 1900 and 2100),
 birth_month smallint not null check(birth_month between 1 and 12),
 birth_day smallint not null check(birth_day between 1 and 31),
 policy_version text not null check(length(policy_version) between 1 and 64),
 confirmed_at timestamptz not null default now(),
 revoked_at timestamptz
);
create table if not exists authoring.adult_confirmation_events(
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null references auth.users(id) on delete cascade,
 action text not null check(action in ('CONFIRMED','REVOKED')),
 policy_version text not null check(length(policy_version) between 1 and 64),
 created_at timestamptz not null default now()
);
alter table authoring.adult_confirmations enable row level security;
alter table authoring.adult_confirmation_events enable row level security;
revoke all on authoring.adult_confirmations from public,anon,authenticated,service_role;
revoke all on authoring.adult_confirmation_events from public,anon,authenticated,service_role;
drop trigger if exists adult_confirmation_events_immutable on authoring.adult_confirmation_events;
create trigger adult_confirmation_events_immutable
 before update or delete on authoring.adult_confirmation_events
 for each row execute function authoring.workflow_immutable();

create or replace function authoring.is_adult_confirmed(p_user uuid)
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
  and exists(select 1 from authoring.adult_confirmations ac where ac.auth_user_id=p_user and ac.revoked_at is null)
$$;
revoke all on function authoring.is_adult_confirmed(uuid) from public,anon,authenticated,service_role;

create or replace function public.reader_adult_confirmation(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare rec authoring.adult_confirmations; v_date date; v_cutoff date; v_birth text; v_policy text;
begin
 if p_user is null then return jsonb_build_object('error','AUTH_REQUIRED','status',401); end if;
 if not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null
    and is_anonymous is not true and (banned_until is null or banned_until<=now()))
  or exists(select 1 from public.readers where auth_user_id=p_user and status::text is distinct from 'ACTIVE')
  or exists(select 1 from public.authors where auth_user_id=p_user and status::text is distinct from 'APPROVED')
  or exists(select 1 from public.admin_users where auth_user_id=p_user and is_active is distinct from true)
  or not (
   exists(select 1 from public.readers where auth_user_id=p_user)
   or exists(select 1 from public.authors where auth_user_id=p_user)
   or exists(select 1 from public.admin_users where auth_user_id=p_user)
  ) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 if coalesce(p_action,'') not in ('status','confirm','revoke') then
  return jsonb_build_object('error','INVALID_ACTION','status',400);
 end if;
 if jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_REQUEST','status',400);
 end if;
 if p_action='status' then
  if p_data<>'{}'::jsonb then return jsonb_build_object('error','INVALID_REQUEST','status',400); end if;
  select * into rec from authoring.adult_confirmations where auth_user_id=p_user;
  return jsonb_build_object(
   'confirmed',found and rec.revoked_at is null,
   'confirmedAt',case when found and rec.revoked_at is null then rec.confirmed_at else null end,
   'policyVersion',case when found and rec.revoked_at is null then rec.policy_version else null end
  );
 end if;
 if p_action='revoke' then
  if p_data<>'{}'::jsonb then return jsonb_build_object('error','INVALID_REQUEST','status',400); end if;
  update authoring.adult_confirmations set revoked_at=now() where auth_user_id=p_user and revoked_at is null returning * into rec;
  if found then
   insert into authoring.adult_confirmation_events(auth_user_id,action,policy_version) values(p_user,'REVOKED',rec.policy_version);
   if exists(select 1 from information_schema.columns where table_schema='public' and table_name='readers' and column_name='is_adult_verified') then
    execute 'update public.readers set is_adult_verified=false where auth_user_id=$1' using p_user;
   end if;
  end if;
  return jsonb_build_object('confirmed',false,'confirmedAt',null,'policyVersion',null);
 end if;

 if (p_data-array['birthDate','confirmed','policyVersion'])<>'{}'::jsonb
  or p_data->'confirmed' is distinct from 'true'::jsonb
  or coalesce(p_data->>'policyVersion','')<>'adult-self-v1'
  or coalesce(p_data->>'birthDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
  return jsonb_build_object('error','INVALID_ADULT_CONFIRMATION','status',400);
 end if;
 v_birth:=p_data->>'birthDate';
 v_policy:=p_data->>'policyVersion';
 begin
  v_date:=to_date(v_birth,'YYYY-MM-DD');
 exception when others then
  return jsonb_build_object('error','INVALID_ADULT_CONFIRMATION','status',400);
 end;
 if to_char(v_date,'YYYY-MM-DD') is distinct from v_birth then
  return jsonb_build_object('error','INVALID_ADULT_CONFIRMATION','status',400);
 end if;
 v_cutoff:=((now() at time zone 'Asia/Seoul')::date - interval '19 years')::date;
 if v_date<date '1900-01-01' or v_date>v_cutoff then
  return jsonb_build_object('error','ADULT_AGE_UNDER_19','status',403);
 end if;

 insert into authoring.adult_confirmations(auth_user_id,birth_year,birth_month,birth_day,policy_version,confirmed_at,revoked_at)
 values(p_user,extract(year from v_date)::smallint,extract(month from v_date)::smallint,extract(day from v_date)::smallint,v_policy,now(),null)
 on conflict(auth_user_id) do update set
  birth_year=excluded.birth_year,
  birth_month=excluded.birth_month,
  birth_day=excluded.birth_day,
  policy_version=excluded.policy_version,
  confirmed_at=now(),
  revoked_at=null
 returning * into rec;
 insert into authoring.adult_confirmation_events(auth_user_id,action,policy_version) values(p_user,'CONFIRMED',v_policy);
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='readers' and column_name='is_adult_verified') then
  if exists(select 1 from information_schema.columns where table_schema='public' and table_name='readers' and column_name='adult_verified_at') then
   execute 'update public.readers set is_adult_verified=true,adult_verified_at=$2 where auth_user_id=$1' using p_user,rec.confirmed_at;
  else
   execute 'update public.readers set is_adult_verified=true where auth_user_id=$1' using p_user;
  end if;
 end if;
 return jsonb_build_object('confirmed',true,'confirmedAt',rec.confirmed_at,'policyVersion',rec.policy_version);
end $$;
revoke all on function public.reader_adult_confirmation(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.reader_adult_confirmation(uuid,text,jsonb) to service_role;

create or replace function authoring.stage38_work_visible(p_work bigint,p_allow_adult boolean default false)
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
revoke all on function authoring.stage38_work_visible(bigint,boolean) from public,anon,authenticated,service_role;

create or replace function authoring.stage38_episode_rows(p_work bigint,p_asof timestamptz,p_allow_adult boolean default false)
returns table(episode_id bigint,episode_number integer,item jsonb)
language sql stable set search_path='' as $$
 select e.id,e.episode_number,jsonb_build_object(
  'id',e.id::text,'work_id',e.work_id::text,'episode_number',e.episode_number,'title',v.title,
  'status',e.status::text,'view_count',e.view_count,'is_free',e.is_free,'is_ad_free',e.is_ad_free,
  'access_policy',e.access_policy,'scheduled_at',e.scheduled_at,'published_at',h.published_at,'versionId',h.version_id)
 from public.episodes e join authoring.publication_heads h on h.episode_id=e.id
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
 where e.work_id=p_work and authoring.stage38_work_visible(e.work_id,p_allow_adult) and authoring.stage8_visible(e.work_id,e.id)
  and e.is_free=true and e.access_policy='FREE' and h.published_at<=p_asof
  and ((select content_type from public.works where id=e.work_id)='NOVEL' or authoring.webtoon_manifest_valid(e.work_id,v.webtoon,true))
$$;
revoke all on function authoring.stage38_episode_rows(bigint,timestamptz,boolean) from public,anon,authenticated,service_role;

create or replace function authoring.stage38_work_rows(p_asof timestamptz,p_allow_adult boolean default false)
returns table(work_id bigint,item jsonb,episode_count bigint,first_published_at timestamptz,
 last_published_at timestamptz,ranking_readers bigint)
language sql stable set search_path='' as $$
 select w.id,jsonb_build_object(
  'id',w.id::text,'title',w.title,'author',w.author,'author_id',w.author_id::text,'genre',w.genre,'tags',w.tags,
  'description',w.description,'cover_image',w.cover_image,'view_count',w.view_count,'like_count',w.like_count,
  'created_at',w.created_at,'status',w.status::text,'content_type',w.content_type,'is_completed',w.is_completed,
  'is_top_recommended',w.is_top_recommended,'is_popular_work',w.is_popular_work,'is_new_work',w.is_new_work,
  'rating',w.rating,'ai_usage_type',w.ai_usage_type,'published_at',w.published_at,
  'episode_count',eps.n,'first_published_at',coalesce(w.published_at,eps.first_at),
  'last_published_at',eps.last_at,'ranking_readers',case when ranking.n>=5 then ranking.n else null end,
  'firstEpisodeNumber',eps.first_number,
  'distribution',case when d.mode='NON_EXCLUSIVE' and eps.n>0 then
    jsonb_build_object('mode','NON_EXCLUSIVE','externalLinks',d.external_links) else null end),
  eps.n,coalesce(w.published_at,eps.first_at),eps.last_at,case when ranking.n>=5 then ranking.n else null end
 from public.works w
 left join authoring.work_distribution d on d.work_id=w.id
 cross join lateral(select count(*) n,min((ep.item->>'published_at')::timestamptz) first_at,
  max((ep.item->>'published_at')::timestamptz) last_at,min(ep.episode_number) first_number
  from authoring.stage38_episode_rows(w.id,p_asof,p_allow_adult) ep) eps
 cross join lateral(select count(distinct ev.user_id) n from authoring.reader_events_v2 ev
  join public.readers r on r.auth_user_id=ev.user_id and r.status::text='ACTIVE'
  join auth.users u on u.id=ev.user_id and u.email_confirmed_at is not null and u.is_anonymous is not true
   and (u.banned_until is null or u.banned_until<=p_asof)
  where ev.work_id=w.id and ev.created_at>p_asof-interval '7 days' and ev.created_at<=p_asof
   and ev.event_type in ('OPEN','COMPLETE')
   and not exists(select 1 from public.authors a where a.id=w.author_id and a.auth_user_id=ev.user_id)) ranking
 where authoring.stage38_work_visible(w.id,p_allow_adult) and (w.published_at is null or w.published_at<=p_asof)
$$;
revoke all on function authoring.stage38_work_rows(timestamptz,boolean) from public,anon,authenticated,service_role;

create or replace function public.stage38_catalog(p_user uuid,p_action text,p_query jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_adult boolean:=authoring.is_adult_confirmed(p_user); v_asof timestamptz:=now();
 v_limit integer:=24; v_work bigint; v_episode integer; v_cursor jsonb; v_key numeric;
 v_id bigint; v_sort text; v_pattern text; rows jsonb; selected jsonb; ranking jsonb;
 result jsonb; v_item jsonb; next_cursor jsonb;
begin
 if p_action not in ('home','list','work','episodes','chapter') or p_query is null
  or jsonb_typeof(p_query)<>'object' or length(p_query::text)>10000
  or exists(select 1 from jsonb_object_keys(p_query) k where k not in
   ('workId','episodeNumber','q','genre','status','epRange','rating','tags','sort','type','limit','cursor','asOf')) then
  return jsonb_build_object('error','INVALID_QUERY','status',400); end if;
 if p_query ? 'asOf' then
  begin v_asof:=(p_query->>'asOf')::timestamptz; exception when others then
   return jsonb_build_object('error','INVALID_CURSOR','status',400); end;
  if not isfinite(v_asof) or v_asof>now()+interval '1 minute' then
   return jsonb_build_object('error','INVALID_CURSOR','status',400); end if;
 end if;
 if p_query ? 'limit' then
  if jsonb_typeof(p_query->'limit')<>'number' or (p_query->>'limit') !~ '^[1-9][0-9]?$'
   or (p_query->>'limit')::integer>50 then return jsonb_build_object('error','INVALID_LIMIT','status',400); end if;
  v_limit:=(p_query->>'limit')::integer;
 end if;
 if p_action in ('work','episodes','chapter') then
  if coalesce(p_query->>'workId','') !~ '^[1-9][0-9]{0,18}$' then
   return jsonb_build_object('error','INVALID_WORK_ID','status',400); end if;
  begin v_work:=(p_query->>'workId')::bigint; exception when numeric_value_out_of_range then
   return jsonb_build_object('error','INVALID_WORK_ID','status',400); end;
  if not authoring.stage38_work_visible(v_work,v_adult) then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 end if;
 if p_query ? 'cursor' then
  v_cursor:=p_query->'cursor';
  if p_action not in ('list','episodes') or jsonb_typeof(v_cursor)<>'object'
   or (select count(*) from jsonb_object_keys(v_cursor))<>2
   or coalesce(v_cursor->>'key','') !~ '^-?[0-9]{1,20}(\.[0-9]{1,6})?$'
   or coalesce(v_cursor->>'id','') !~ '^[1-9][0-9]{0,18}$' or not (p_query ? 'asOf') then
   return jsonb_build_object('error','INVALID_CURSOR','status',400); end if;
  begin v_key:=(v_cursor->>'key')::numeric;v_id:=(v_cursor->>'id')::bigint; exception when others then
   return jsonb_build_object('error','INVALID_CURSOR','status',400); end;
 end if;
 ranking:=jsonb_build_object('periodDays',7,'minSample',5,'asOf',v_asof,'metric','uniqueReaders');
 if p_action='home' then
  with catalog as materialized(select * from authoring.stage38_work_rows(v_asof,v_adult))
  select jsonb_build_object('sections',jsonb_build_object(
   'recommended',coalesce((select jsonb_agg(x.item) from (select item from catalog
    where item->>'is_top_recommended'='true' order by last_published_at desc nulls last,work_id desc limit 8) x),'[]'::jsonb),
   'popular',coalesce((select jsonb_agg(x.item) from (select item from catalog where ranking_readers>=5
    order by ranking_readers desc,work_id desc limit 8) x),'[]'::jsonb),
   'new',coalesce((select jsonb_agg(x.item) from (select item from catalog
    order by first_published_at desc nulls last,work_id desc limit 8) x),'[]'::jsonb),
   'webtoons',coalesce((select jsonb_agg(x.item) from (select item from catalog where item->>'content_type'='WEBTOON' order by last_published_at desc nulls last,work_id desc limit 8) x),'[]'::jsonb),
   'completed',coalesce((select jsonb_agg(x.item) from (select item from catalog
    where item->>'status'='COMPLETED' or item->>'is_completed'='true'
    order by last_published_at desc nulls last,work_id desc limit 8) x),'[]'::jsonb)), 'ranking',ranking) into result;
  return result;
 end if;
 if p_action='work' then
  select item into v_item from authoring.stage38_work_rows(v_asof,v_adult) where work_id=v_work;
  if v_item is null then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
  return jsonb_build_object('work',v_item);
 end if;
 if p_action='chapter' then
  if jsonb_typeof(p_query->'episodeNumber')<>'number' or coalesce(p_query->>'episodeNumber','') !~ '^[1-9][0-9]{0,9}$' then
   return jsonb_build_object('error','INVALID_EPISODE_NUMBER','status',400); end if;
  begin v_episode:=(p_query->>'episodeNumber')::integer; exception when numeric_value_out_of_range then
   return jsonb_build_object('error','INVALID_EPISODE_NUMBER','status',400); end;
  select item into v_item from authoring.stage38_episode_rows(v_work,v_asof,v_adult) where episode_number=v_episode;
  if v_item is null then return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404); end if;
  return jsonb_build_object('episode',v_item,
   'previous',(select item from authoring.stage38_episode_rows(v_work,v_asof,v_adult) where episode_number<v_episode
    order by episode_number desc,episode_id desc limit 1),
   'next',(select item from authoring.stage38_episode_rows(v_work,v_asof,v_adult) where episode_number>v_episode
    order by episode_number,episode_id limit 1));
 end if;
 if p_action='episodes' then
  select coalesce(jsonb_agg(x.item||jsonb_build_object('_key',x.episode_number::text,'_id',x.episode_id::text)
    order by x.episode_number,x.episode_id),'[]'::jsonb) into rows
   from(select * from authoring.stage38_episode_rows(v_work,v_asof,v_adult)
    where v_id is null or (episode_number::numeric,episode_id)>(v_key,v_id)
    order by episode_number,episode_id limit v_limit+1) x;
 else
  v_sort:=coalesce(p_query->>'sort','latest');
  if v_sort not in ('latest','new','popular','episodes') or coalesce(p_query->>'type','NOVEL') not in ('NOVEL','WEBTOON')
   or coalesce(p_query->>'status','ALL') not in ('ALL','ONGOING','COMPLETED')
   or coalesce(p_query->>'epRange','ALL') not in ('ALL','1-25','26-100','101+')
   or coalesce(p_query->>'rating','ALL') not in ('ALL','ALL_AGES','AGE_15','AGE_19')
   or length(coalesce(p_query->>'q',''))>100 or length(coalesce(p_query->>'genre',''))>40
   or jsonb_typeof(coalesce(p_query->'tags','[]'))<>'array' or jsonb_array_length(coalesce(p_query->'tags','[]'))>10
   or exists(select 1 from jsonb_array_elements(coalesce(p_query->'tags','[]')) tag
     where jsonb_typeof(tag)<>'string' or length(tag#>>'{}') not between 1 and 40) then
   return jsonb_build_object('error','INVALID_QUERY','status',400); end if;
  v_pattern:='%'||replace(replace(replace(coalesce(p_query->>'q',''),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  with catalog as materialized(select c.*,case v_sort
    when 'latest' then coalesce(extract(epoch from c.last_published_at),0)
    when 'new' then coalesce(extract(epoch from c.first_published_at),0)
    when 'popular' then c.ranking_readers::numeric else c.episode_count::numeric end sort_key
   from authoring.stage38_work_rows(v_asof,v_adult) c), filtered as(
   select * from catalog c where c.item->>'content_type'=coalesce(p_query->>'type','NOVEL')
    and (coalesce(p_query->>'q','')='' or c.item->>'title' ilike v_pattern escape E'\\'
     or c.item->>'author' ilike v_pattern escape E'\\' or c.item->>'description' ilike v_pattern escape E'\\')
    and (coalesce(p_query->>'genre','ALL') in ('ALL','전체') or exists(select 1 from
     jsonb_array_elements_text(case when jsonb_typeof(c.item->'genre')='array' then c.item->'genre'
      else jsonb_build_array(c.item->'genre') end) g where g=p_query->>'genre'))
    and (coalesce(p_query->>'status','ALL')='ALL' or
      (p_query->>'status'='COMPLETED' and (c.item->>'status'='COMPLETED' or c.item->>'is_completed'='true')) or
      (p_query->>'status'='ONGOING' and c.item->>'status'<>'COMPLETED' and c.item->>'is_completed'<>'true'))
    and (coalesce(p_query->>'rating','ALL')='ALL' or (p_query->>'rating'='ALL_AGES' and c.item->>'rating'='ALL')
     or c.item->>'rating'=p_query->>'rating')
    and (coalesce(p_query->>'epRange','ALL')='ALL' or (p_query->>'epRange'='1-25' and c.episode_count between 1 and 25)
     or (p_query->>'epRange'='26-100' and c.episode_count between 26 and 100)
     or (p_query->>'epRange'='101+' and c.episode_count>=101))
    and not exists(select 1 from jsonb_array_elements_text(coalesce(p_query->'tags','[]')) wanted where
     not exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(c.item->'tags')='array' then c.item->'tags'
      else to_jsonb(string_to_array(coalesce(c.item->>'tags',''),',')) end) actual
      where authoring.stage18_tag(actual)=authoring.stage18_tag(wanted)))
    and (v_sort<>'popular' or c.ranking_readers>=5)
    and (v_id is null or (c.sort_key,c.work_id)<(v_key,v_id)))
  select coalesce(jsonb_agg(x.item||jsonb_build_object('_key',x.sort_key::text,'_id',x.work_id::text)
    order by x.sort_key desc,x.work_id desc),'[]'::jsonb) into rows
   from(select * from filtered order by sort_key desc,work_id desc limit v_limit+1) x;
 end if;
 select coalesce(jsonb_agg(value-'_key'-'_id' order by ord),'[]'::jsonb) into selected
  from jsonb_array_elements(rows) with ordinality x(value,ord) where ord<=v_limit;
 if jsonb_array_length(rows)>v_limit then
  next_cursor:=jsonb_build_object('key',rows->(v_limit-1)->>'_key','id',rows->(v_limit-1)->>'_id');
 end if;
 return jsonb_build_object(case when p_action='list' then 'works' else 'episodes' end,selected,
  'nextCursor',next_cursor,'asOf',v_asof)||case when p_action='list' then jsonb_build_object('ranking',ranking) else '{}'::jsonb end;
end $$;
revoke all on function public.stage38_catalog(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage38_catalog(uuid,text,jsonb) to service_role;

create or replace function public.stage38_episode_content(p_user uuid,p_episode_id bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare w_rating text; w_genre jsonb; w_type text; ep_item jsonb; v authoring.publication_versions; is_adult boolean;
begin
 select ep.item,w.rating::text,to_jsonb(w.genre),w.content_type into ep_item,w_rating,w_genre,w_type
 from public.episodes e
 join public.works w on w.id=e.work_id
 cross join lateral authoring.stage38_episode_rows(e.work_id,now(),true) ep
 where e.id=p_episode_id and ep.episode_id=e.id;
 if not found then
  return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404);
 end if;
 is_adult:=w_rating in ('AGE_19','ADULT','19')
  or exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(w_genre)='array'
   then w_genre else jsonb_build_array(w_genre) end) g where g in ('성인','19세 이상'));
 if is_adult and not authoring.is_adult_confirmed(p_user) then
  return jsonb_build_object('error','ADULT_VERIFICATION_REQUIRED','status',403);
 end if;
 select * into v from authoring.publication_versions where id=(ep_item->>'versionId')::uuid;
 if not found then
  return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404);
 end if;
 return jsonb_build_object('episode',ep_item||jsonb_build_object(
  'content',v.content,'contentDocument',v.content_document,'author_comment',v.author_comment,
  'image_urls',v.image_urls,'contentType',w_type,
  'webtoon',case when v.webtoon is null then null else jsonb_build_object(
   'schemaVersion',1,'credits',v.webtoon->'credits','thumbnailAssetId',v.webtoon->'thumbnailAssetId',
   'panels',authoring.webtoon_panels_json(v.webtoon)) end
 ));
end $$;
revoke all on function public.stage38_episode_content(uuid,bigint) from public,anon,authenticated;
grant execute on function public.stage38_episode_content(uuid,bigint) to service_role;

create or replace function public.stage38_image(p_user uuid,p_episode bigint,p_version uuid,p_panel uuid,p_format text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare w_rating text; w_genre jsonb; is_adult boolean; result jsonb;
begin
 if p_format not in ('webp','png') then
  return jsonb_build_object('error','PANEL_NOT_FOUND','status',404);
 end if;
 select w.rating::text,to_jsonb(w.genre),jsonb_build_object('bucket','authoring-webtoons','path',
  'webtoon/'||v.work_id||'/'||a.id||'/'||p.part||'/'||case when p_format='webp' then p.webp_sha||'.webp' else p.png_sha||'.png' end)
 into w_rating,w_genre,result
 from public.episodes e
 join public.works w on w.id=e.work_id
 cross join lateral authoring.stage38_episode_rows(e.work_id,now(),true) ep
 join authoring.publication_versions v on v.id=(ep.item->>'versionId')::uuid
 join authoring.webtoon_assets a on a.work_id=e.work_id and a.state='READY'
  and a.id in(select value::uuid from jsonb_array_elements_text(v.webtoon->'assetIds'))
 join authoring.webtoon_panels p on p.asset_id=a.id
 where e.id=p_episode and ep.episode_id=e.id and v.id=p_version and p.id=p_panel;
 if not found then
  return jsonb_build_object('error','PANEL_NOT_FOUND','status',404);
 end if;
 is_adult:=w_rating in ('AGE_19','ADULT','19')
  or exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(w_genre)='array'
   then w_genre else jsonb_build_array(w_genre) end) g where g in ('성인','19세 이상'));
 if is_adult and not authoring.is_adult_confirmed(p_user) then
  return jsonb_build_object('error','ADULT_VERIFICATION_REQUIRED','status',403);
 end if;
 return result;
end $$;
revoke all on function public.stage38_image(uuid,bigint,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.stage38_image(uuid,bigint,uuid,uuid,text) to service_role;

-- ============================================================================
-- Part C: Two-tier post-publication edits (minor <=5% immediate + audit)
-- ============================================================================
create table if not exists authoring.publication_minor_edits(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id),
 work_id bigint not null references public.works(id),
 episode_id bigint not null references public.episodes(id),
 draft_id uuid not null references authoring.drafts(id),
 previous_version_id uuid not null references authoring.publication_versions(id),
 new_version_id uuid not null references authoring.publication_versions(id),
 idempotency_key uuid not null,
 change_ratio_bps integer not null check(change_ratio_bps between 0 and 500),
 author_comment_only boolean not null default false,
 before_snapshot jsonb not null,
 after_snapshot jsonb not null,
 created_at timestamptz not null default now(),
 unique(work_id,idempotency_key)
);
alter table authoring.publication_minor_edits enable row level security;
revoke all on authoring.publication_minor_edits from public,anon,authenticated,service_role;
drop trigger if exists publication_minor_edits_immutable on authoring.publication_minor_edits;
create trigger publication_minor_edits_immutable
 before update or delete on authoring.publication_minor_edits
 for each row execute function authoring.workflow_immutable();

create or replace function authoring.minor_edit_change_bps(old_text text,new_text text)
returns integer language plpgsql immutable set search_path='' as $$
declare
 old_norm text:=replace(replace(coalesce(old_text,''),E'\r\n',E'\n'),E'\r',E'\n');
 new_norm text:=replace(replace(coalesce(new_text,''),E'\r\n',E'\n'),E'\r',E'\n');
 old_chars text[]; new_chars text[];
 old_len integer; new_len integer;
 p integer:=0; s integer:=0; max_s integer:=0; changed_span integer;
begin
 if old_norm=new_norm then return 0; end if;
 old_len:=char_length(old_norm);
 new_len:=char_length(new_norm);
 if old_len<20 then return 10000; end if;
 old_chars:=string_to_array(old_norm,null);
 new_chars:=string_to_array(new_norm,null);
 select coalesce(min(o.i)-1,least(old_len,new_len))::integer into p
 from unnest(old_chars) with ordinality o(ch,i)
 join unnest(new_chars) with ordinality n(ch,i) using(i)
 where o.ch is distinct from n.ch;
 max_s:=least(old_len-p,new_len-p);
 if max_s>0 then
  select coalesce(min(k)-1,max_s)::integer into s
  from (
   select (old_len-o.i+1)::integer k,o.ch
   from unnest(old_chars) with ordinality o(ch,i)
   where o.i>old_len-max_s
  ) o
  join (
   select (new_len-n.i+1)::integer k,n.ch
   from unnest(new_chars) with ordinality n(ch,i)
   where n.i>new_len-max_s
  ) n using(k)
  where o.ch is distinct from n.ch;
 end if;
 changed_span:=greatest(old_len-p-s,new_len-p-s);
 return least(10000,ceil((changed_span::numeric*10000)/old_len)::integer);
end $$;
revoke all on function authoring.minor_edit_change_bps(text,text) from public,anon,authenticated,service_role;

create or replace function public.creator_publications_v18(
 p_user_id uuid,p_action text,p_work_id bigint,
 p_draft_id uuid default null,p_episode_id bigint default null,p_data jsonb default '{}',p_key uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 needs boolean; has_receipt boolean; args jsonb;
 a public.authors; w public.works; s authoring.work_state;
 d authoring.drafts; r authoring.draft_revisions;
 e public.episodes; h authoring.publication_heads; prev_ver authoring.publication_versions;
 minor_rec authoring.publication_minor_edits;
 v_bps integer; v_recent integer; v_new_ver_id uuid; v_minor_id uuid; result jsonb;
begin
 args:=jsonb_build_object('action',p_action,'data',p_data,'draft',p_draft_id,'episode',p_episode_id,'key',p_key);
 has_receipt:=p_action='publish' and p_key is not null
  and exists(select 1 from authoring.publish_requests where work_id=p_work_id and idempotency_key=p_key);
 if has_receipt then
  result:=authoring.review_change('publication',p_user_id,p_work_id,args,false);
  if not (result ? 'error') then
   select * into minor_rec from authoring.publication_minor_edits where work_id=p_work_id and idempotency_key=p_key;
   if found then
    result:=result||jsonb_build_object('minorEditApplied',true,'reviewRequired',false,'minorEditId',minor_rec.id,
     'changeRatioBps',minor_rec.change_ratio_bps,'authorCommentOnly',minor_rec.author_comment_only);
   end if;
  end if;
  return result;
 end if;

 needs:=p_action='publish' and exists(
  select 1 from public.episodes ep where ep.work_id=p_work_id
   and (ep.id=(select episode_id from authoring.drafts where id=p_draft_id) or ep.episode_number::text=p_data->>'episodeNumber')
   and ((to_jsonb(ep)->>'published_at') is not null or ep.status::text='PUBLISHED' or exists(select 1 from authoring.publication_heads where episode_id=ep.id))
 );

 if needs and p_draft_id is not null and p_key is not null
  and jsonb_typeof(p_data)='object' and coalesce(p_data->>'mode','')='NOW'
  and not exists(select 1 from authoring.publication_changes where user_id=p_user_id and work_id=p_work_id and kind='publication' and (arguments=args or arguments->>'key'=p_key::text)) then
  perform 1 from public.authors where auth_user_id=p_user_id for update;
  perform 1 from public.works where id=p_work_id for update;
  perform 1 from authoring.work_state where work_id=p_work_id for update;

  select * into a from public.authors where auth_user_id=p_user_id;
  select * into w from public.works where id=p_work_id and author_id=a.id;
  select * into s from authoring.work_state where work_id=w.id;
  if a.id is not null and a.status::text='APPROVED' and w.id is not null and s.work_id is not null
   and exists(select 1 from auth.users au where au.id=p_user_id and au.email_confirmed_at is not null
    and au.is_anonymous is not true and (au.banned_until is null or au.banned_until<=now()))
   and not exists(select 1 from public.readers rd where rd.auth_user_id=p_user_id and rd.status::text<>'ACTIVE')
   and not exists(select 1 from public.admin_users ad where ad.auth_user_id=p_user_id and ad.is_active is distinct from true) then
   select * into d from authoring.drafts where id=p_draft_id and work_id=w.id and author_id=a.id for update;
   if found and d.lifecycle='ACTIVE' and d.episode_id is not null and d.current_revision::text=p_data->>'revision' then
    select * into r from authoring.draft_revisions where draft_id=d.id and revision=d.current_revision;
    select * into e from public.episodes where id=d.episode_id and work_id=w.id for update;
    select * into h from authoring.publication_heads where episode_id=e.id;
    if h.version_id is not null then
     select * into prev_ver from authoring.publication_versions where id=h.version_id;
     if w.content_type='NOVEL' and prev_ver.webtoon is null and r.webtoon is null
      and coalesce(r.title,'')=coalesce(prev_ver.title,'')
      and (r.content is distinct from prev_ver.content
       or coalesce(r.author_comment,'') is distinct from coalesce(prev_ver.author_comment,'')
       or r.content_document is distinct from prev_ver.content_document) then
      v_bps:=authoring.minor_edit_change_bps(prev_ver.content,r.content);
      select count(*)::integer into v_recent from authoring.publication_minor_edits
      where episode_id=e.id and created_at>now()-interval '24 hours';
      if v_bps<=500 and v_recent<5 then
       perform set_config('webnovels.review_change_applying','true',true);
       result:=authoring.review_original_publications(p_user_id,p_action,p_work_id,p_draft_id,p_episode_id,p_data,p_key);
       perform set_config('webnovels.review_change_applying','false',true);
       if result ? 'error' then return result; end if;
       v_new_ver_id:=(result->'publication'->>'versionId')::uuid;
       insert into authoring.publication_minor_edits(
        user_id,work_id,episode_id,draft_id,previous_version_id,new_version_id,
        idempotency_key,change_ratio_bps,author_comment_only,before_snapshot,after_snapshot
       ) values(
        p_user_id,w.id,e.id,d.id,prev_ver.id,v_new_ver_id,
        p_key,v_bps,v_bps=0,
        jsonb_build_object('title',prev_ver.title,'content',prev_ver.content,'authorComment',prev_ver.author_comment,'versionId',prev_ver.id),
        jsonb_build_object('title',r.title,'content',r.content,'authorComment',r.author_comment,'versionId',v_new_ver_id)
       ) returning id into v_minor_id;
       if to_regclass('authoring.workflow_events') is not null then
        insert into authoring.workflow_events(actor_user_id,action,target,work_id,reason,detail)
        values(p_user_id,'PUBLICATION_MINOR_EDIT_APPLIED',v_minor_id::text,w.id,'작가 경미한 공개본 수정 즉시 반영',
         jsonb_build_object('episodeId',e.id::text,'changeRatioBps',v_bps,'authorCommentOnly',v_bps=0,'previousVersionId',prev_ver.id,'newVersionId',v_new_ver_id));
       end if;
       return result||jsonb_build_object('minorEditApplied',true,'reviewRequired',false,'minorEditId',v_minor_id,
        'changeRatioBps',v_bps,'authorCommentOnly',v_bps=0);
      end if;
     end if;
    end if;
   end if;
  end if;
 end if;

 return authoring.review_change('publication',p_user_id,p_work_id,args,needs);
end $$;
revoke all on function public.creator_publications_v18(uuid,text,bigint,uuid,bigint,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.creator_publications_v18(uuid,text,bigint,uuid,bigint,jsonb,uuid) to service_role;

create or replace function public.admin_publication_changes(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.admin_users;q authoring.publication_changes;d authoring.publication_change_decisions;
 result jsonb;items jsonb;snapshot jsonb;panel authoring.webtoon_panels;asset authoring.webtoon_assets;file authoring.files;
begin
 select * into a from public.admin_users where auth_user_id=p_user and is_active=true for update;
 if not found or a.role::text not in ('SUPER_ADMIN','ADMIN','SUB_ADMIN') or not authoring.workflow_can(a,'CONTENT_REVIEW')
  or not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and is_anonymous is not true and (banned_until is null or banned_until<=now())) then
  return jsonb_build_object('error','ADMIN_REQUIRED','status',403);
 end if;
 if coalesce(p_action,'') not in ('list','detail','image','decide','minor-edits') or jsonb_typeof(p_data) is distinct from 'object' or length(p_data::text)>4096 or
  (p_data-case p_action when 'list' then array[]::text[] when 'minor-edits' then array[]::text[] when 'detail' then array['changeId'] when 'image' then array['changeId','side','panelId'] else array['changeId','decision','reason'] end)<>'{}'::jsonb then
  return jsonb_build_object('error','INVALID_FIELD','status',400);
 end if;
 if p_action='list' then
  select coalesce(jsonb_agg(x.item),'[]') into items from (
   select jsonb_build_object('id',c.id,'workId',c.work_id::text,'kind',c.kind,'action',c.arguments->>'action','createdAt',c.created_at,'title',w.title,'decision',dd.decision) item
   from authoring.publication_changes c join public.works w on w.id=c.work_id left join authoring.publication_change_decisions dd on dd.change_id=c.id
   order by (dd.change_id is null) desc,c.created_at,c.id limit 100
  ) x;
  return jsonb_build_object('changes',items);
 end if;
 if p_action='minor-edits' then
  select coalesce(jsonb_agg(x.item),'[]') into items from (
   select jsonb_build_object(
    'id',m.id,'workId',m.work_id::text,'episodeId',m.episode_id::text,'episodeNumber',ep.episode_number,
    'workTitle',w.title,'authorName',coalesce(au.pen_name,''),'userId',m.user_id,
    'episodeTitle',ep.title,'changeRatioBps',m.change_ratio_bps,
    'authorCommentOnly',m.author_comment_only,'beforeSnapshot',m.before_snapshot,'afterSnapshot',m.after_snapshot,
    'createdAt',m.created_at
   ) item
   from authoring.publication_minor_edits m
   join public.works w on w.id=m.work_id
   join public.episodes ep on ep.id=m.episode_id
   left join public.authors au on au.id=w.author_id
   order by m.created_at desc,m.id desc limit 100
  ) x;
  return jsonb_build_object('minorEdits',items);
 end if;
 if coalesce(p_data->>'changeId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  return jsonb_build_object('error','INVALID_FIELD','status',400);
 end if;
 select * into q from authoring.publication_changes where id=(p_data->>'changeId')::uuid;
 if not found then return jsonb_build_object('error','CHANGE_NOT_FOUND','status',404); end if;
 if p_action='image' then
  if coalesce(p_data->>'side','') not in ('before','after') then return jsonb_build_object('error','INVALID_FIELD','status',400); end if;
  snapshot:=case when p_data->>'side'='before' then q.baseline->'draft' else q.candidate->'draft' end;
  if q.kind='publication' then
   select p.* into panel from authoring.webtoon_panels p join authoring.webtoon_assets a2 on a2.id=p.asset_id
   where p.id::text=p_data->>'panelId' and a2.work_id=q.work_id and a2.state='READY' and snapshot->'webtoon'->'assetIds' ? p.asset_id::text;
   if not found then return jsonb_build_object('error','IMAGE_NOT_FOUND','status',404); end if;
   return jsonb_build_object('bucket','authoring-webtoons','path','webtoon/'||q.work_id||'/'||panel.asset_id||'/'||panel.part||'/'||panel.png_sha||'.png','mime','image/png');
  elsif q.kind='file' then
   select * into file from authoring.files
   where work_id=q.work_id and id::text=case when p_data->>'side'='before' then q.baseline->'state'->>'cover_file_id' else q.candidate->'after'->'state'->>'cover_file_id' end and purpose='COVER_DERIVATIVE';
   if not found then return jsonb_build_object('error','IMAGE_NOT_FOUND','status',404); end if;
   return jsonb_build_object('bucket',file.bucket_id,'path',file.object_key,'mime','image/jpeg');
  end if;
  return jsonb_build_object('error','IMAGE_NOT_FOUND','status',404);
 end if;
 if p_action='detail' then
  return jsonb_build_object('change',to_jsonb(q)||jsonb_build_object('beforePanels',authoring.webtoon_panels_json(q.baseline->'draft'->'webtoon'),'afterPanels',authoring.webtoon_panels_json(q.candidate->'draft'->'webtoon')));
 end if;
 if p_action<>'decide' or coalesce(p_data->>'decision','') not in ('APPROVE','REJECT') or jsonb_typeof(p_data->'reason') is distinct from 'string'
  or length(p_data->>'reason')>500 or length(trim(coalesce(p_data->>'reason',''))) not between 3 and 500 then
  return jsonb_build_object('error','INVALID_FIELD','status',400);
 end if;
 perform 1 from public.authors where auth_user_id=q.user_id for update;
 perform 1 from public.works where id=q.work_id for update;
 perform 1 from authoring.work_state where work_id=q.work_id for update;
 select * into q from authoring.publication_changes where id=q.id for update;
 select * into d from authoring.publication_change_decisions where change_id=q.id;
 if found then
  if d.decision<>p_data->>'decision' or d.reason<>p_data->>'reason' then return jsonb_build_object('error','DECISION_CONFLICT','status',409); end if;
  return jsonb_build_object('decision',d.decision,'result',d.result);
 end if;
 if p_data->>'decision'='APPROVE' then
  if authoring.change_baseline(q.work_id) is distinct from (q.baseline-'draft') then return jsonb_build_object('error','REVIEW_BASELINE_CHANGED','status',409); end if;
  if q.kind='publication' and (select current_revision::text from authoring.drafts where id=(q.arguments->>'draft')::uuid) is distinct from q.arguments->'data'->>'revision' then
   return jsonb_build_object('error','DRAFT_REVISION_CONFLICT','status',409);
  end if;
  perform set_config('webnovels.review_change_applying','true',true);
  result:=authoring.apply_change(q.kind,q.user_id,q.work_id,q.arguments);
  perform set_config('webnovels.review_change_applying','false',true);
  if result ? 'error' then return result; end if;
 else
  result:=jsonb_build_object('preserved',true);
 end if;
 insert into authoring.publication_change_decisions(change_id,admin_user_id,decision,reason,result) values(q.id,p_user,p_data->>'decision',p_data->>'reason',result);
 insert into authoring.workflow_events(actor_user_id,action,target,work_id,reason,detail) values(p_user,'PUBLICATION_CHANGE_'||(p_data->>'decision'),q.id::text,q.work_id,p_data->>'reason',jsonb_build_object('kind',q.kind));
 return jsonb_build_object('decision',p_data->>'decision','result',result);
end $$;
revoke all on function public.admin_publication_changes(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.admin_publication_changes(uuid,text,jsonb) to service_role;

insert into authoring.migrations(version) values('authoring-035') on conflict do nothing;
notify pgrst,'reload schema';
commit;
