-- Apply after 080. No enrollment, consent or feature switches in this migration.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or to_regprocedure('public.store_device_translation(uuid,bigint,bigint,text,jsonb,boolean)') is null
 then raise exception 'Reviewed migration 080 required';end if;
end $$;
alter table authoring.novel_translation_works
 add column if not exists pilot_episodes integer not null default 5 check(pilot_episodes between 1 and 5),
 add column if not exists device_terms jsonb not null default '{}';
alter table authoring.novel_translation_jobs add column if not exists held boolean not null default false;
alter table authoring.novel_translation_jobs add column if not exists approved_work_title text;
-- Freeze the optional title mapping when the author approves. Editing a glossary
-- later must not change a public title without another review.
create or replace function authoring.capture_pilot_title() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 select term->>'target' into new.approved_work_title
 from authoring.novel_translation_works p join public.works w on w.id=p.work_id and w.author_id=p.author_id
 cross join lateral jsonb_array_elements(p.device_terms->new.locale->'terms') term
 where p.work_id=new.work_id and term->>'source'=w.title limit 1;
 return new;
end $$;
revoke all on function authoring.capture_pilot_title() from public,anon,authenticated,service_role;
drop trigger if exists capture_pilot_title on authoring.novel_translation_jobs;
create trigger capture_pilot_title before update of state on authoring.novel_translation_jobs
 for each row when (new.state='APPROVED' and old.state is distinct from new.state)
 execute function authoring.capture_pilot_title();
create table if not exists authoring.translation_moderation(
 request_id uuid primary key, job_id uuid not null, admin_id uuid not null, held boolean not null,
 reason text not null check(length(btrim(reason)) between 3 and 500), changed_at timestamptz not null default now()
);
alter table authoring.translation_moderation enable row level security;
revoke all on authoring.translation_moderation from public,anon,authenticated,service_role;
-- Only the functions below may read terms, write moderation or project public titles.
create or replace function authoring.pilot_rows(p_work bigint)
returns table(episode_id bigint,episode_number bigint,item jsonb)
language sql stable security definer set search_path='' as $$
 select e.episode_id,e.episode_number::bigint,e.item from authoring.stage16_episode_rows(p_work,now()) e
 where e.item->>'is_free'='true' and e.item->>'access_policy'='FREE'
 order by e.episode_number,e.episode_id
 limit (select pilot_episodes from authoring.novel_translation_works where work_id=p_work)
$$;
revoke all on function authoring.pilot_rows(bigint) from public,anon,authenticated,service_role;

-- Keep existing version, entitlement, consent and owner predicates intact.
do $migration$
declare fn regprocedure;src text;
begin
 for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
 ('novel_translation_author','novel_translation_public','stage48_episode_translation','stage48_seo_work_locales')
 loop
  src:=pg_get_functiondef(fn);
  if strpos(src,'device-translation-v1')=0 then raise exception 'Apply 080 first';end if;
  if strpos(src,'p_action')>0 then
   src:=replace(src,'authoring.stage16_episode_rows(p_work,now())','authoring.pilot_rows(p_work)');
   if strpos(src,'authoring.pilot_rows(p_work)')=0 then raise exception 'Unexpected pilot query';end if;
  else
   if strpos(src,'not j.held')=0 then
    src:=replace(src,'j.state=''APPROVED''','not j.held and j.state=''APPROVED''');
   end if;
   src:=replace(src,'authoring.stage16_episode_rows(j.work_id,now())','authoring.pilot_rows(j.work_id)');
   if strpos(src,'not j.held')=0 then raise exception 'Unexpected publication query';end if;
  end if;
  execute src;
 end loop;
end $migration$;

create or replace function public.device_terms(p_user uuid,p_work bigint,p_locale text,p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_terms jsonb; entry jsonb;
begin
 if p_locale is null or p_locale not in ('en','ja','zh-Hans','ar') then return jsonb_build_object('error','INVALID_FIELD','status',400);end if;
 select coalesce(p.device_terms->p_locale,'{"revision":0,"terms":[]}') into current_terms
 from authoring.novel_translation_works p join public.works w on w.id=p.work_id and w.author_id=p.author_id
 join public.authors a on a.id=w.author_id join auth.users u on u.id=a.auth_user_id
 where p.work_id=p_work and p.selected and a.status::text='APPROVED' and w.content_type='NOVEL'
 and u.id=p_user and u.email_confirmed_at is not null and u.deleted_at is null and u.is_anonymous is not true
 and (u.banned_until is null or u.banned_until<=now()) for update of p;
 if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404);end if;
 if p_data is null then return current_terms;end if;
 if p_data->'revision' is distinct from current_terms->'revision' then return jsonb_build_object('error','TRANSLATION_REVISION_CHANGED','status',409);end if;
 if jsonb_typeof(p_data->'terms') is distinct from 'array' or jsonb_array_length(p_data->'terms')>100 then
  return jsonb_build_object('error','INVALID_FIELD','status',400);end if;
 for entry in select value from jsonb_array_elements(p_data->'terms') loop
  if jsonb_typeof(entry->'source') is distinct from 'string' or jsonb_typeof(entry->'target') is distinct from 'string'
   or length(btrim(entry->>'source')) not between 1 and 80 or length(btrim(entry->>'target')) not between 1 and 120
   or (entry->>'source')||(entry->>'target') ~ '[[:cntrl:]<>=]' then
   return jsonb_build_object('error','INVALID_FIELD','status',400);end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(p_data->'terms') t group by btrim(t->>'source') having count(*)>1)
 then return jsonb_build_object('error','INVALID_FIELD','status',400);end if;
 current_terms:=jsonb_build_object('revision',(current_terms->>'revision')::int+1,'terms',p_data->'terms');
 update authoring.novel_translation_works set device_terms=jsonb_set(device_terms,array[p_locale],current_terms) where work_id=p_work;
 return current_terms;
end $$;

-- Project only current free episodes. No manuscript text or private labels in this index.
create or replace function authoring.pilot_progress(p_v2 boolean)
returns table(work_id bigint,title text,episode_id bigint,num bigint,locale text,job_id uuid,state text,held boolean,live boolean,translated_title text)
language plpgsql stable security definer set search_path='' as $$
declare row_data record; visible jsonb;
begin
 for row_data in
  select w.id wid,w.title::text wt,e.episode_id eid,e.episode_number n,(e.item->>'versionId')::uuid ver,l.lang,
   j.id jid,j.state::text js,j.held blocked,j.segments->>0 jt
  from authoring.novel_translation_works p join public.works w on w.id=p.work_id and w.author_id=p.author_id
  cross join lateral authoring.pilot_rows(w.id) e cross join unnest(array['en','ja','zh-Hans','ar']) l(lang)
  left join authoring.novel_translation_jobs j on j.work_id=w.id and j.episode_id=e.episode_id and j.version_id=(e.item->>'versionId')::uuid
   and j.locale=l.lang and j.consent_revision=p.consent_revision and j.glossary_revision=p.glossary_revision+
    case when p_v2 then coalesce((to_jsonb(p)->>'lorebook_glossary_revision')::int,0) else 0 end
   and p.revoked_at is null and p.consented_at is not null
  where p.selected and w.content_type='NOVEL'
  order by w.id,e.episode_number,l.lang
 loop
  work_id:=row_data.wid;title:=row_data.wt;episode_id:=row_data.eid;num:=row_data.n;locale:=row_data.lang;
  job_id:=row_data.jid;state:=coalesce(row_data.js,'EMPTY');held:=coalesce(row_data.blocked,false);live:=false;
  if state='APPROVED' and not held then
   if p_v2 then execute 'select public.stage48_episode_translation($1,$2,null)' into visible using episode_id,row_data.ver;
   else visible:=public.novel_translation_public(episode_id,row_data.ver,null);end if;
   live:=coalesce(visible @> jsonb_build_array(jsonb_build_object('locale',locale)),false);
  end if;
  translated_title:=case when live then row_data.jt end;
  return next;
 end loop;
end $$;
revoke all on function authoring.pilot_progress(boolean) from public,anon,authenticated,service_role;
create or replace function public.pilot_catalog(p_v2 boolean)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('workId',work_id::text,'title',title,'episodeId',episode_id::text,
  'number',num,'locale',locale,'translatedTitle',translated_title,'localizedTitle',
  (select approved_work_title from authoring.novel_translation_jobs where id=job_id)) order by work_id,num,locale),'[]'::jsonb)
 from authoring.pilot_progress(p_v2) where live
$$;
create or replace function public.admin_pilot(p_user uuid,p_v2 boolean,p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.admin_users; j authoring.novel_translation_jobs; desired boolean; affected uuid;
begin
 select * into a from public.admin_users where auth_user_id=p_user and is_active;
 if not found or a.role::text not in ('SUPER_ADMIN','ADMIN','SUB_ADMIN') or authoring.workflow_can(a,'CONTENT_REVIEW') is not true
 or not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and deleted_at is null and is_anonymous is not true and (banned_until is null or banned_until<=now()))
 then return jsonb_build_object('error','ADMIN_REQUIRED','status',403);end if;
 if p_change is not null then
  desired:=(p_change->>'held')::boolean;
  select * into j from authoring.novel_translation_jobs where id=(p_change->>'jobId')::uuid for update;
  if not found or j.state<>'APPROVED' or desired is null or j.held=desired
   or not exists(select 1 from authoring.pilot_progress(p_v2) where job_id=j.id)
  then return jsonb_build_object('error','TRANSLATION_REVISION_CHANGED','status',409);end if;
  insert into authoring.translation_moderation(request_id,job_id,admin_id,held,reason)
   values((p_change->>'requestId')::uuid,j.id,p_user,desired,btrim(p_change->>'reason'))
   on conflict do nothing returning job_id into affected;
  if affected is null then return jsonb_build_object('error','TRANSLATION_REVISION_CHANGED','status',409);end if;
  update authoring.novel_translation_jobs set held=desired where id=j.id;
 end if;
 return jsonb_build_object('remaining',(select greatest(0,character_limit-reserved_characters) from authoring.novel_translation_settings where singleton),
 'enabled',coalesce((select enabled from authoring.novel_translation_settings where singleton),false),
 'items',(select coalesce(jsonb_agg(jsonb_build_object('workId',work_id::text,'title',title,'number',num,'locale',locale,
  'jobId',job_id,'state',state,'held',held,'live',live,'lastReason',
  (select m.reason from authoring.translation_moderation m where m.job_id=r.job_id order by changed_at desc limit 1))
  order by work_id,num,locale),'[]'::jsonb) from authoring.pilot_progress(p_v2) r));
end $$;
revoke all on function public.device_terms(uuid,bigint,text,jsonb),public.pilot_catalog(boolean),public.admin_pilot(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.device_terms(uuid,bigint,text,jsonb),public.pilot_catalog(boolean),public.admin_pilot(uuid,boolean,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
