-- Stage 42 (authoring-036): Creator Studio 2.0 (work lorebooks & recurring serial schedule rules).
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='authoring-008')
  or to_regprocedure('authoring.workflow_immutable()') is null then
  raise exception 'Reviewed authoring-008 prerequisites required for authoring-036';
 end if;
end $$;

create table if not exists authoring.work_lorebooks(
 id uuid primary key default gen_random_uuid(),
 work_id bigint not null references public.works(id) on delete cascade,
 category text not null check(category in ('CHARACTER','PLACE','TERM','TIMELINE')),
 title text not null check(char_length(trim(title)) between 1 and 120),
 aliases text[] not null default '{}',
 summary text not null default '' check(char_length(summary) <= 2000),
 tags text[] not null default '{}',
 is_glossary_term boolean not null default false,
 sort_order integer not null default 0,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists work_lorebooks_work_cat_idx
 on authoring.work_lorebooks(work_id,category,sort_order,updated_at desc);

create table if not exists authoring.work_recurring_schedules(
 work_id bigint primary key references public.works(id) on delete cascade,
 enabled boolean not null default true,
 weekdays smallint[] not null check(cardinality(weekdays) between 1 and 7),
 publish_time_hm text not null check(publish_time_hm ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 display_timezone text not null default 'Asia/Seoul' check(display_timezone in ('Asia/Seoul','UTC')),
 updated_by uuid not null references auth.users(id),
 updated_at timestamptz not null default now()
);

alter table authoring.work_lorebooks enable row level security;
alter table authoring.work_recurring_schedules enable row level security;
revoke all on authoring.work_lorebooks from public,anon,authenticated,service_role;
revoke all on authoring.work_recurring_schedules from public,anon,authenticated,service_role;

create or replace function authoring.stage42_owns_work(p_user uuid,p_work_id bigint)
returns jsonb language plpgsql stable set search_path='' as $$
declare v_author_id bigint; v_author_status text; v_work_author bigint;
begin
 if p_user is null then
  return jsonb_build_object('error','AUTH_REQUIRED','status',401);
 end if;
 if not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null
   and is_anonymous is not true and (banned_until is null or banned_until<=now()))
  or exists(select 1 from public.readers where auth_user_id=p_user and status::text is distinct from 'ACTIVE')
  or exists(select 1 from public.admin_users where auth_user_id=p_user and is_active is distinct from true) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 select a.id,a.status::text into v_author_id,v_author_status from public.authors a where a.auth_user_id=p_user;
 if not found or v_author_status is distinct from 'APPROVED' then
  return jsonb_build_object('error','AUTHOR_REQUIRED','status',403);
 end if;
 if p_work_id is null or p_work_id<=0 then
  return jsonb_build_object('error','INVALID_ID','status',400);
 end if;
 select w.author_id into v_work_author from public.works w where w.id=p_work_id;
 if not found or v_work_author is distinct from v_author_id then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404);
 end if;
 return jsonb_build_object('ok',true,'authorId',v_author_id);
end $$;
revoke all on function authoring.stage42_owns_work(uuid,bigint) from public,anon,authenticated,service_role;

create or replace function authoring.lorebook_json(row_in authoring.work_lorebooks)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object(
  'id',row_in.id,'workId',row_in.work_id::text,'category',row_in.category,
  'title',row_in.title,'aliases',to_jsonb(row_in.aliases),'summary',row_in.summary,
  'tags',to_jsonb(row_in.tags),'isGlossaryTerm',row_in.is_glossary_term,
  'sortOrder',row_in.sort_order,'createdAt',row_in.created_at,'updatedAt',row_in.updated_at
 )
$$;
revoke all on function authoring.lorebook_json(authoring.work_lorebooks) from public,anon,authenticated,service_role;

create or replace function public.creator_lorebook(p_user uuid,p_action text,p_work_id bigint,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_gate jsonb; v_cat text; v_q text; v_id uuid; v_title text; v_summary text;
 v_aliases text[]; v_tags text[]; v_glossary boolean; v_sort integer; v_count integer;
 v_entry authoring.work_lorebooks; v_items jsonb;
begin
 v_gate:=authoring.stage42_owns_work(p_user,p_work_id);
 if v_gate?'error' then return v_gate; end if;
 if coalesce(p_action,'') not in ('list','upsert','delete') or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
 end if;

 if p_action='list' then
  if (p_data-array['category','q'])<>'{}'::jsonb then
   return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
  end if;
  v_cat:=nullif(p_data->>'category','');
  if v_cat is not null and v_cat not in ('CHARACTER','PLACE','TERM','TIMELINE') then
   return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
  end if;
  v_q:=lower(trim(coalesce(p_data->>'q','')));
  select coalesce(jsonb_agg(authoring.lorebook_json(lb) order by lb.sort_order asc,lb.updated_at desc,lb.id),'[]'::jsonb)
  into v_items
  from authoring.work_lorebooks lb
  where lb.work_id=p_work_id
   and (v_cat is null or lb.category=v_cat)
   and (v_q='' or strpos(lower(lb.title),v_q)>0 or strpos(lower(lb.summary),v_q)>0
    or exists(select 1 from unnest(lb.aliases) al where strpos(lower(al),v_q)>0)
    or exists(select 1 from unnest(lb.tags) tg where strpos(lower(tg),v_q)>0));
  return jsonb_build_object('workId',p_work_id::text,'entries',v_items);
 end if;

 if p_action='delete' then
  if (p_data-array['id'])<>'{}'::jsonb
   or coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
  end if;
  v_id:=(p_data->>'id')::uuid;
  delete from authoring.work_lorebooks where id=v_id and work_id=p_work_id returning id into v_id;
  if not found then
   return jsonb_build_object('error','LOREBOOK_NOT_FOUND','status',404);
  end if;
  return jsonb_build_object('deleted',true,'id',v_id);
 end if;

 -- upsert
 if (p_data-array['id','category','title','aliases','summary','tags','isGlossaryTerm','sortOrder'])<>'{}'::jsonb
  or coalesce(p_data->>'category','') not in ('CHARACTER','PLACE','TERM','TIMELINE')
  or jsonb_typeof(p_data->'title') is distinct from 'string' then
  return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
 end if;

 v_title:=trim(p_data->>'title');
 if char_length(v_title) not between 1 and 120 or v_title ~ '[\x00-\x1f\x7f]' then
  return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
 end if;
 v_cat:=p_data->>'category';
 v_summary:=coalesce(p_data->>'summary','');
 if jsonb_typeof(coalesce(p_data->'summary','""'::jsonb)) is distinct from 'string' or char_length(v_summary)>2000 then
  return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
 end if;

 if p_data?'aliases' then
  if jsonb_typeof(p_data->'aliases') is distinct from 'array' or jsonb_array_length(p_data->'aliases')>10 then
   return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
  end if;
  if exists(select 1 from jsonb_array_elements(p_data->'aliases') a where jsonb_typeof(a) is distinct from 'string' or char_length(trim(a#>>'{}')) not between 1 and 40) then
   return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
  end if;
  select coalesce(array_agg(trim(a)),'{}'::text[]) into v_aliases from jsonb_array_elements_text(p_data->'aliases') a;
 else
  v_aliases:='{}'::text[];
 end if;

 if p_data?'tags' then
  if jsonb_typeof(p_data->'tags') is distinct from 'array' or jsonb_array_length(p_data->'tags')>10 then
   return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
  end if;
  if exists(select 1 from jsonb_array_elements(p_data->'tags') tg where jsonb_typeof(tg) is distinct from 'string' or char_length(trim(tg#>>'{}')) not between 1 and 40) then
   return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
  end if;
  select coalesce(array_agg(trim(tg)),'{}'::text[]) into v_tags from jsonb_array_elements_text(p_data->'tags') tg;
 else
  v_tags:='{}'::text[];
 end if;

 v_glossary:=coalesce((p_data->'isGlossaryTerm')::boolean,false);
 if p_data?'isGlossaryTerm' and jsonb_typeof(p_data->'isGlossaryTerm') is distinct from 'boolean' then
  return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
 end if;
 if p_data?'sortOrder' and (jsonb_typeof(p_data->'sortOrder') is distinct from 'number' or (p_data->>'sortOrder') !~ '^-?[0-9]{1,6}$') then
  return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
 end if;
 v_sort:=coalesce((p_data->>'sortOrder')::integer,0);

 if p_data?'id' and p_data->'id'<>'null'::jsonb then
  if coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return jsonb_build_object('error','INVALID_LOREBOOK_ENTRY','status',400);
  end if;
  v_id:=(p_data->>'id')::uuid;
  update authoring.work_lorebooks set
   category=v_cat,title=v_title,aliases=v_aliases,summary=v_summary,
   tags=v_tags,is_glossary_term=v_glossary,sort_order=v_sort,updated_at=now()
  where id=v_id and work_id=p_work_id
  returning * into v_entry;
  if not found then
   return jsonb_build_object('error','LOREBOOK_NOT_FOUND','status',404);
  end if;
 else
  select count(*)::integer into v_count from authoring.work_lorebooks where work_id=p_work_id;
  if v_count>=500 then
   return jsonb_build_object('error','LOREBOOK_LIMIT_REACHED','status',409);
  end if;
  insert into authoring.work_lorebooks(
   work_id,category,title,aliases,summary,tags,is_glossary_term,sort_order,created_by
  ) values(
   p_work_id,v_cat,v_title,v_aliases,v_summary,v_tags,v_glossary,v_sort,p_user
  ) returning * into v_entry;
 end if;

 return jsonb_build_object('entry',authoring.lorebook_json(v_entry));
end $$;
revoke all on function public.creator_lorebook(uuid,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.creator_lorebook(uuid,text,bigint,jsonb) to service_role;

create or replace function public.creator_recurring_schedule(p_user uuid,p_action text,p_work_id bigint,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_gate jsonb; v_row authoring.work_recurring_schedules; v_found boolean:=false;
 v_enabled boolean; v_days smallint[]; v_hm text; v_tz text; v_booked jsonb;
begin
 v_gate:=authoring.stage42_owns_work(p_user,p_work_id);
 if v_gate?'error' then return v_gate; end if;
 if coalesce(p_action,'') not in ('get','set','disable') or jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_RECURRING_SCHEDULE','status',400);
 end if;

 if p_action='set' then
  if (p_data-array['enabled','weekdays','publishTimeHm','displayTimezone'])<>'{}'::jsonb
   or jsonb_typeof(p_data->'weekdays') is distinct from 'array'
   or coalesce(p_data->>'publishTimeHm','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   or coalesce(p_data->>'displayTimezone','Asia/Seoul') not in ('Asia/Seoul','UTC') then
   return jsonb_build_object('error','INVALID_RECURRING_SCHEDULE','status',400);
  end if;
  if p_data?'enabled' and jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then
   return jsonb_build_object('error','INVALID_RECURRING_SCHEDULE','status',400);
  end if;
  if exists(select 1 from jsonb_array_elements(p_data->'weekdays') d where jsonb_typeof(d) is distinct from 'number' or (d#>>'{}') !~ '^[0-6]$') then
   return jsonb_build_object('error','INVALID_RECURRING_SCHEDULE','status',400);
  end if;
  select array_agg(distinct (d#>>'{}')::smallint order by (d#>>'{}')::smallint) into v_days
  from jsonb_array_elements(p_data->'weekdays') d;
  if v_days is null or cardinality(v_days) not between 1 and 7 then
   return jsonb_build_object('error','INVALID_RECURRING_SCHEDULE','status',400);
  end if;
  v_enabled:=coalesce((p_data->'enabled')::boolean,true);
  v_hm:=p_data->>'publishTimeHm';
  v_tz:=coalesce(p_data->>'displayTimezone','Asia/Seoul');

  insert into authoring.work_recurring_schedules(
   work_id,enabled,weekdays,publish_time_hm,display_timezone,updated_by,updated_at
  ) values(
   p_work_id,v_enabled,v_days,v_hm,v_tz,p_user,now()
  ) on conflict(work_id) do update set
   enabled=excluded.enabled,
   weekdays=excluded.weekdays,
   publish_time_hm=excluded.publish_time_hm,
   display_timezone=excluded.display_timezone,
   updated_by=excluded.updated_by,
   updated_at=now();
 elsif p_action='disable' then
  update authoring.work_recurring_schedules set enabled=false,updated_by=p_user,updated_at=now()
  where work_id=p_work_id;
 end if;

 select * into v_row from authoring.work_recurring_schedules where work_id=p_work_id;
 v_found:=found;

 select coalesce(jsonb_agg(q.due_at order by q.due_at),'[]'::jsonb) into v_booked
 from authoring.schedules q
 join public.episodes e on e.id=q.episode_id
 where e.work_id=p_work_id and q.status in ('PENDING','RUNNING') and q.due_at>now();

 return jsonb_build_object(
  'workId',p_work_id::text,
  'schedule',case when not v_found then null else jsonb_build_object(
   'workId',v_row.work_id::text,'enabled',v_row.enabled,'weekdays',to_jsonb(v_row.weekdays),
   'publishTimeHm',v_row.publish_time_hm,'displayTimezone',v_row.display_timezone,'updatedAt',v_row.updated_at
  ) end,
  'bookedDueAts',v_booked
 );
end $$;
revoke all on function public.creator_recurring_schedule(uuid,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.creator_recurring_schedule(uuid,text,bigint,jsonb) to service_role;

insert into authoring.migrations(version) values('authoring-036') on conflict do nothing;
notify pgrst,'reload schema';
commit;
