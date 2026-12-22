-- GT-05. Extend the opt-in targets. Keep existing limits, consent, pins and publication checks.
begin;
set local lock_timeout='5s';
do $migration$
declare fn regprocedure; kind text; code text;
begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regprocedure('public.translation_control(uuid,bigint,boolean,jsonb)') is null
  then raise exception 'Reviewed 115 required';end if;
 alter table authoring.novel_translation_jobs drop constraint novel_translation_jobs_locale_check,
  add constraint novel_translation_jobs_locale_check check(locale in ('ko','en','ja','zh-Hans','ar','es','id','fr','pt'));
 alter table authoring.novel_translation_works drop constraint novel_translation_works_target_locales_check,
  add constraint novel_translation_works_target_locales_check check(cardinality(target_locales)<=8
    and target_locales <@ array['ko','en','ja','zh-Hans','ar','es','id','fr','pt']);
 -- These routines are installed with different bodies on pilot-only and optional V2 installations.
 for fn,kind in select oid::regprocedure,proname from pg_proc where
   (pronamespace='public'::regnamespace and proname in ('translation_control','device_terms','novel_translation_author','stage48_novel_translation_author'))
   or (pronamespace='authoring'::regnamespace and proname='pilot_progress')
 loop
  code:=pg_get_functiondef(fn);
  if strpos(code,$s$'fr','pt'$s$)>0 then continue;end if;
  if kind='translation_control' then
   code:=replace(code,'cardinality(targets)>6 or not (targets <@ supported)',
     $s$cardinality(targets)>8 or not (targets <@ (supported||array['fr','pt']))$s$);
  elsif kind='pilot_progress' then
   code:=replace(code,$s$'es','id']) l(lang)$s$,
     $s$'es','id']||array(select x from unnest(p.target_locales) x where x in ('fr','pt'))) l(lang)$s$);
  else
   code:=replace(code,$s$p_locale not in ('ko','en','ja','zh-Hans','ar','es','id')$s$,
     $s$p_locale not in ('ko','en','ja','zh-Hans','ar','es','id','fr','pt')
      or (p_locale in ('fr','pt') and not exists(select from authoring.novel_translation_works opt
           where opt.work_id=p_work and p_locale=any(opt.target_locales)))$s$);
  end if;
  if strpos(code,$s$'fr','pt'$s$)=0 then raise exception 'Unexpected GT-04 function %',fn;end if;
  execute code;
  if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
    or (kind<>'pilot_progress' and not has_function_privilege('service_role',fn,'execute'))
    then raise exception 'Unexpected translation grants %',fn;end if;
 end loop;
end $migration$;


-- One record per verified reader and live revision. No timestamps, text, device IDs or scroll traces.
create table if not exists authoring.translation_reads(
 job_id uuid not null references authoring.novel_translation_jobs(id) on delete cascade,
 revision integer not null, reader uuid not null references auth.users(id) on delete cascade,
 completed boolean not null default false, primary key(job_id,revision,reader)
);
create index if not exists translation_reads_reader on authoring.translation_reads(reader);
alter table authoring.translation_reads enable row level security;
revoke all on authoring.translation_reads from public,anon,authenticated,service_role;

create or replace function public.translation_reading(p_user uuid,p_v2 boolean,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job authoring.novel_translation_jobs; visible jsonb;
begin
 if not exists(select from public.readers r join auth.users u on u.id=r.auth_user_id
   where u.id=p_user and r.status::text='ACTIVE' and u.email_confirmed_at is not null and u.deleted_at is null
   and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now())) then
   return jsonb_build_object('error','READER_REQUIRED','status',403);end if;
 if jsonb_typeof(p_data->'completed') is distinct from 'boolean' then
   return jsonb_build_object('error','INVALID_FIELD','status',400);end if;
 select j.* into job from authoring.novel_translation_jobs j
  join public.works w on w.id=j.work_id join public.authors a on a.id=w.author_id
  where j.version_id::text=p_data->>'versionId' and j.locale=p_data->>'locale' and to_jsonb(j.revision)=p_data->'revision'
    and j.state='APPROVED' and not j.held and a.auth_user_id is distinct from p_user
    and exists(select from authoring.pilot_rows(j.work_id) e where e.episode_id=j.episode_id
               and e.item->>'versionId'=j.version_id::text)
    and not exists(select from public.admin_users where auth_user_id=p_user and is_active) for share of j;
 if found then
  if p_v2 then execute 'select public.stage48_episode_translation($1,$2,null)' into visible using job.episode_id,job.version_id;
  else visible:=public.novel_translation_public(job.episode_id,job.version_id,null);end if;
 end if;
 if (visible @> jsonb_build_array(jsonb_build_object('locale',job.locale,'revision',job.revision))) is not true then
   return jsonb_build_object('error','TRANSLATION_REVISION_CHANGED','status',409);end if;
 insert into authoring.translation_reads as r(job_id,revision,reader,completed)
  values(job.id,job.revision,p_user,(p_data->>'completed')::boolean)
  on conflict(job_id,revision,reader) do update set completed=true where excluded.completed and not r.completed;
 return jsonb_build_object('received',true);
end $$;

-- Aggregate only current editions. Count feedback independently to avoid multiplying either count.
create or replace function authoring.translation_metrics(p_work bigint,p_v2 boolean)
returns jsonb language sql stable security definer set search_path='' as $$
 with editions as materialized (
   select j.work_id,j.locale,j.id,j.revision,
    (select count(*) from authoring.translation_feedback f where f.job_id=j.id and f.revision=j.revision) reports
   from authoring.pilot_progress(p_v2) p join authoring.novel_translation_jobs j on j.id=p.job_id
   where p.live and (p_work is null or j.work_id=p_work)
 ), totals as (
   select e.work_id,e.locale,count(distinct r.reader) readers,count(r.reader) n,count(*) filter(where r.completed) k
   from editions e left join authoring.translation_reads r on r.job_id=e.id and r.revision=e.revision
   group by grouping sets ((e.work_id,e.locale),(e.locale))
 )
 select coalesce(jsonb_agg(jsonb_build_object('workId',work_id::text,'locale',locale,
   'readers',case when p_work is null or readers>=5 then readers end,
   'completion',case when p_work is null or (readers>=5 and k not between 1 and 4 and n-k not between 1 and 4)
      then round(k*100.0/nullif(n,0),1) end,
   'reports',(select sum(e.reports) from editions e where e.locale=t.locale and (t.work_id is null or e.work_id=t.work_id)))
   order by work_id,locale),'[]'::jsonb) from totals t where p_work is null or t.work_id=p_work
$$;
revoke all on function authoring.translation_metrics(bigint,boolean) from public,anon,authenticated,service_role;

create or replace function public.translation_dashboard(p_user uuid,p_work bigint,p_v2 boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; allowance jsonb;
begin
 if p_work is null then return jsonb_build_object('error','INVALID_FIELD','status',400);end if;
 result:=public.translation_control(p_user,p_work,p_v2,null);
 if result ? 'error' or not result ? 'options' then return result;end if;
 select jsonb_build_object('enabled',enabled,'limit',character_limit,'used',reserved_characters,
   'remaining',greatest(0,character_limit-reserved_characters),
   'jobsLeft',greatest(0,30-(select count(*) from authoring.novel_translation_jobs)))
   into allowance from authoring.novel_translation_settings where singleton;
 return result||jsonb_build_object('allowance',allowance,'metrics',authoring.translation_metrics(p_work,p_v2));
end $$;
create or replace function public.translation_admin_dashboard(p_user uuid,p_v2 boolean,p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.admin_pilot(p_user,p_v2,p_change);
 if result ? 'error' then return result;end if;
 return result||jsonb_build_object('metrics',authoring.translation_metrics(null,p_v2));
end $$;

revoke all on function public.translation_dashboard(uuid,bigint,boolean),public.translation_admin_dashboard(uuid,boolean,jsonb),
 public.translation_reading(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.translation_dashboard(uuid,bigint,boolean),public.translation_admin_dashboard(uuid,boolean,jsonb),
 public.translation_reading(uuid,boolean,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
