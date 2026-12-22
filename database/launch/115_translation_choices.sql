-- GT-04. Web-only opt-in, using the existing device consent and shared free allowance.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or to_regprocedure('public.author_translation_review(uuid,bigint,boolean,jsonb)') is null then
   raise exception 'Reviewed 114 required'; end if;
end $$;

-- NULL preserves the legacy pilot. An empty array pauses an opted-in work without deleting any translations.
alter table authoring.novel_translation_works
 add column if not exists target_locales text[] check(cardinality(target_locales)<=6 and target_locales <@ array['ko','en','ja','zh-Hans','ar','es','id']),
 add column if not exists preference_revision integer not null default 0;
create table if not exists authoring.translation_feedback(
 job_id uuid not null references authoring.novel_translation_jobs(id) on delete cascade,
 revision integer not null, reporter uuid not null references auth.users(id) on delete cascade,
 category text not null check(category in ('meaning','name','missing','wording')),
 created_at timestamptz not null default now(), primary key(job_id,revision,reporter)
);
alter table authoring.translation_feedback enable row level security;
revoke all on authoring.translation_feedback from public,anon,authenticated,service_role;

-- Apply the same target guard at claim/save/approve and every public projection, including optional V2.
do $migration$
declare fn regprocedure; code text; old text; name text;
begin
 for fn,name in select oid::regprocedure,proname from pg_proc where pronamespace='public'::regnamespace
  and proname in ('novel_translation_author','stage48_novel_translation_author','novel_translation_public',
                   'stage48_episode_translation','stage48_seo_work_locales','device_terms')
 loop
  old:=pg_get_functiondef(fn);
  if strpos(old,'target_locales')>0 then continue;end if;
  code:=old;
  if name in ('novel_translation_author','stage48_novel_translation_author') then
   -- The V2 locale validation precedes its row lock. Check preferences only after taking that lock.
   if name='novel_translation_author' then
    code:=replace(code,'if p_locale is null or p_locale not in',
     'if (pilot.target_locales is not null and not (p_locale=any(pilot.target_locales))) or p_locale is null or p_locale not in');
    -- Replace just the two-work cohort ceiling. Existing free episode, job and character caps still apply.
    if strpos(code,'(select count(distinct work_id) from authoring.novel_translation_jobs)>=2')=0 then raise exception 'Unexpected cohort guard';end if;
    code:=replace(replace(code,chr(13),''),replace($guard$if ((select count(distinct work_id) from authoring.novel_translation_jobs)>=2
      and not exists(select 1 from authoring.novel_translation_jobs where work_id=p_work))
    or ((select count(distinct episode_id)$guard$,chr(13),''),'if ((select count(distinct episode_id)');
    if strpos(code,'count(distinct work_id)')>0 then raise exception 'Work ceiling unchanged';end if;
   else
    code:=replace(code,'if v_pilot.work_id is null or v_pilot.consented_at is null',
      'if not v_pilot.selected or (v_pilot.target_locales is not null and not (p_locale=any(v_pilot.target_locales))) or v_pilot.work_id is null or v_pilot.consented_at is null');
   end if;
  elsif name='device_terms' then
   code:=replace(code,'where p.work_id=p_work and p.selected','where p.work_id=p_work and p.selected and (p.target_locales is null or p_locale=any(p.target_locales))');
  else
   code:=replace(code,'not j.held and j.state=''APPROVED''',
    'pilot.selected and (pilot.target_locales is null or j.locale=any(pilot.target_locales)) and not j.held and j.state=''APPROVED''');
   if name<>'stage48_seo_work_locales' then
    code:=replace(code,'''segments'',case when j.locale=p_locale','''revision'',j.revision,''segments'',case when j.locale=p_locale');
    if strpos(code,'''revision'',j.revision')=0 then raise exception 'Unexpected public revision %',fn;end if;
   end if;
  end if;
  if strpos(code,'target_locales')=0 or strpos(code,'device-translation-v1')=0 and name<>'device_terms' then
   raise exception 'Unexpected translation contract %',fn;end if;
  execute code;
  if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
     or not has_function_privilege('service_role',fn,'execute') then raise exception 'Unexpected grant %',fn;end if;
 end loop;
end $migration$;

-- Only owner commands can enable a work. Operator exclusions and pinned episodes are not overwritten.
create or replace function public.translation_control(p_user uuid,p_work bigint,p_v2 boolean,p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 report jsonb; owner_id bigint; pilot authoring.novel_translation_works; job authoring.novel_translation_jobs;
 src text; targets text[]; supported text[]:=array['en','ko','ja','zh-Hans','ar','es','id'];
 conflict jsonb:='{"error":"TRANSLATION_REVISION_CHANGED","status":409}';
 invalid jsonb:='{"error":"INVALID_FIELD","status":400}';
 feedback jsonb; enabled boolean;
begin
 report:=public.author_translation_review(p_user,p_work,p_v2,null);
 if report ? 'error' then return report;end if;
 if p_data is not null then
  perform 1 from public.works w join public.authors a on a.id=w.author_id
   where w.id=p_work and a.auth_user_id=p_user and w.content_type='NOVEL' for update of w;
  if not found then return invalid;end if;
 end if;
 select author_id into owner_id from public.works where id=p_work and content_type='NOVEL';
 if owner_id is null then return report;end if;
 if p_data is not null then
  select * into pilot from authoring.novel_translation_works where work_id=p_work for update;
 else
  select * into pilot from authoring.novel_translation_works where work_id=p_work;
 end if;
 if pilot.work_id is not null and (not pilot.selected or pilot.author_id<>owner_id) then
  if p_data is not null then return invalid;end if;
  return report||jsonb_build_object('blocked',true);
 end if;
 src:=authoring.source_language(p_work);
 enabled:=coalesce(pilot.consented_at is not null and pilot.revoked_at is null and pilot.consent_version='device-translation-v1',false);
 if p_data->>'action'='options' then
  if p_data->'revision' is distinct from to_jsonb(coalesce(pilot.preference_revision,0)) then return conflict;end if;
  if jsonb_typeof(p_data->'targets') is distinct from 'array' then return invalid;end if;
  select array(select jsonb_array_elements_text(p_data->'targets')) into targets;
  if cardinality(targets)>6 or not (targets <@ supported) or cardinality(targets)<>(select count(distinct t) from unnest(targets) t)
   or (p_data->>'source'=any(supported)) is not true or (src is not null and src<>p_data->>'source')
   or p_data->>'source'=any(targets) then return invalid;end if;
  if cardinality(targets)>0 then
   if not enabled and (p_data->'accepted' is distinct from 'true'::jsonb or p_data->>'version' is distinct from 'device-translation-v1')
     then return jsonb_build_object('error','TRANSLATION_CONSENT_REQUIRED','status',403);end if;
   if pilot.work_id is null and (not exists(select from authoring.stage16_work_rows(now()) where work_id=p_work)
    or not exists(select from authoring.stage16_episode_rows(p_work,now()) e
      where e.item->>'is_free'='true' and e.item->>'access_policy'='FREE' and e.item->>'versionId' is not null)) then
    return jsonb_build_object('error','TRANSLATION_EPISODE_UNAVAILABLE','status',409);end if;
   if src is null then insert into authoring.work_languages(work_id,source_locale) values(p_work,p_data->>'source');end if;
   if pilot.work_id is null then
    insert into authoring.novel_translation_works(work_id,author_id,selected,target_locales) values(p_work,owner_id,true,targets);
   end if;
   if not enabled then
    update authoring.novel_translation_works set consent_version='device-translation-v1',consent_revision=consent_revision+1,
     consented_at=now(),revoked_at=null where work_id=p_work;
   end if;
  elsif pilot.work_id is null then return invalid;
  end if;
  update authoring.novel_translation_works set target_locales=targets,preference_revision=preference_revision+1 where work_id=p_work;
  return jsonb_build_object('saved',true);
 elsif p_data->>'action'='reopen' then
  if not enabled then return conflict;end if;
  select j.* into job from authoring.novel_translation_jobs j
   join authoring.pilot_progress(p_v2) r on r.job_id=j.id and r.live
   where j.work_id=p_work and j.locale=p_data->>'locale' and j.episode_id::text=p_data->>'episodeId'
   and j.version_id::text=p_data->>'versionId' and to_jsonb(j.revision)=p_data->'revision'
   and not j.held and j.state='APPROVED' for update of j;
  if not found then return conflict;end if;
  insert into authoring.translation_rechecks(job_id,revision,reviewed_by,approved_at)
   values(job.id,job.revision,job.reviewed_by,job.approved_at);
  update authoring.novel_translation_jobs set state='DRAFT',reviewed_by=null,approved_at=null,revision=revision+1 where id=job.id;
  return jsonb_build_object('state','DRAFT');
 elsif p_data is not null then return invalid;
 end if;
 targets:=case when enabled then coalesce(pilot.target_locales,array_remove(supported,src)) else '{}'::text[] end;
 select coalesce(jsonb_agg(to_jsonb(a)),'[]') into feedback from (
  select j.episode_id::text as "episodeId",j.locale,f.category,count(*) as total
  from authoring.translation_feedback f join authoring.novel_translation_jobs j on f.job_id=j.id
  join authoring.pilot_rows(p_work) e on e.episode_id=j.episode_id and e.item->>'versionId'=j.version_id::text
  where j.work_id=p_work and enabled and j.locale=any(targets) and j.consent_revision=pilot.consent_revision
    and f.revision=case when j.state='DRAFT' then (select max(r.revision) from authoring.translation_rechecks r where r.job_id=j.id) else j.revision end
  group by j.episode_id,j.locale,f.category
 ) a;
 return report||jsonb_build_object('options',jsonb_build_object('targets',targets,'revision',coalesce(pilot.preference_revision,0),
   'consented',enabled),'feedback',feedback);
end $$;

-- Authenticated reader of a current free episode. Never store a manuscript, user comment or email.
create or replace function public.report_translation(p_user uuid,p_v2 boolean,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job authoring.novel_translation_jobs;
begin
 if not exists(select from public.readers r join auth.users u on u.id=r.auth_user_id
   where u.id=p_user and r.status::text='ACTIVE' and u.email_confirmed_at is not null and u.deleted_at is null
   and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now())) then
   return jsonb_build_object('error','READER_REQUIRED','status',403);end if;
 if (p_data->>'category' in ('meaning','name','missing','wording')) is not true then
   return jsonb_build_object('error','INVALID_FIELD','status',400);end if;
 select j.* into job from authoring.novel_translation_jobs j
  join authoring.pilot_progress(p_v2) p on p.job_id=j.id and p.live
  where j.version_id::text=p_data->>'versionId' and j.locale=p_data->>'locale' and to_jsonb(j.revision)=p_data->'revision'
    and j.state='APPROVED' and not j.held for share of j;
 if not found then return jsonb_build_object('error','TRANSLATION_REVISION_CHANGED','status',409);end if;
 insert into authoring.translation_feedback(job_id,revision,reporter,category)
  values(job.id,job.revision,p_user,p_data->>'category') on conflict do nothing;
 return jsonb_build_object('received',true);
end $$;
revoke all on function public.translation_control(uuid,bigint,boolean,jsonb),public.report_translation(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.translation_control(uuid,bigint,boolean,jsonb),public.report_translation(uuid,boolean,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
