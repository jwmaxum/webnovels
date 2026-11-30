-- Stage 48 (launch-035): Multilingual V2 expansion (ML-04/ML-05 lorebook glossary bridge,
-- equal-entitlement paid-episode translation delivery, SEO hreflang lookup) and Grand-Open acceptance gate ledger.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or to_regclass('authoring.migrations') is null
  or to_regprocedure('authoring.workflow_immutable()') is null
  or to_regclass('authoring.work_lorebooks') is null
  or to_regclass('authoring.novel_translation_works') is null
  or to_regclass('authoring.novel_translation_jobs') is null then
  raise exception 'Reviewed authoring prerequisites (033, 036, workflow_immutable) required for launch-035';
 end if;
end $$;

alter table authoring.novel_translation_works
 add column if not exists lorebook_glossary_revision integer not null default 0 check(lorebook_glossary_revision >= 0);

-- ============================================================================
-- Part A: Private glossary snapshots & append-only grand-open acceptance gates
-- ============================================================================
create table if not exists authoring.translation_glossary_snapshots(
 id uuid primary key default gen_random_uuid(),
 work_id bigint not null references public.works(id) on delete cascade,
 revision integer not null check(revision >= 1),
 terms jsonb not null default '[]'::jsonb check(jsonb_typeof(terms) = 'array'),
 term_count integer not null default 0 check(term_count between 0 and 500),
 synced_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 unique(work_id, revision)
);
create index if not exists translation_glossary_snapshots_work_rev_idx
 on authoring.translation_glossary_snapshots(work_id, revision desc);

create table if not exists authoring.grand_open_acceptance_gates(
 id uuid primary key default gen_random_uuid(),
 gate_key text not null check(gate_key in (
  'INDEPENDENT_RESTORE','ONCHAIN_TRON_DEPOSIT','ONCHAIN_SOLANA_DEPOSIT','ONCHAIN_EVM_DEPOSIT',
  'SMTP_DELIVERY','KEY_ROTATION_V2','LEGAL_RETENTION_DEID','MULTILINGUAL_SEO'
 )),
 status text not null check(status in ('PASSED','FAILED','WAIVED')),
 evidence_ref text not null check(char_length(btrim(evidence_ref)) between 3 and 300),
 tx_hash text check(tx_hash is null or char_length(btrim(tx_hash)) between 10 and 160),
 note text not null default '' check(char_length(note) <= 500),
 verified_by uuid not null references auth.users(id),
 verified_at timestamptz not null default now()
);
create index if not exists grand_open_acceptance_gates_key_idx
 on authoring.grand_open_acceptance_gates(gate_key, verified_at desc, id desc);

drop trigger if exists grand_open_acceptance_gates_immutable on authoring.grand_open_acceptance_gates;
create trigger grand_open_acceptance_gates_immutable
 before update or delete on authoring.grand_open_acceptance_gates
 for each row execute function authoring.workflow_immutable();

alter table authoring.translation_glossary_snapshots enable row level security;
alter table authoring.grand_open_acceptance_gates enable row level security;

revoke all on table authoring.translation_glossary_snapshots from public,anon,authenticated,service_role;
revoke all on table authoring.grand_open_acceptance_gates from public,anon,authenticated,service_role;

-- ============================================================================
-- Part B: Private helpers (authoring schema, zero public grant)
-- ============================================================================
create or replace function authoring.stage48_require_super_admin(p_user uuid)
returns boolean language sql stable set search_path='' as $$
 select p_user is not null and exists(
  select 1
  from public.admin_users m
  join auth.users u on u.id=m.auth_user_id
  where m.auth_user_id=p_user
   and m.is_active is true
   and m.role='SUPER_ADMIN'
   and u.email_confirmed_at is not null
   and coalesce(u.is_anonymous,false)=false
   and (u.banned_until is null or u.banned_until<=now())
 );
$$;
revoke all on function authoring.stage48_require_super_admin(uuid) from public,anon,authenticated,service_role;

create or replace function authoring.stage48_clean_text(p_val text, p_min integer, p_max integer)
returns boolean language sql immutable set search_path='' as $$
 select p_val is not null
  and char_length(btrim(p_val)) between p_min and p_max
  and p_val !~ '[<>[:cntrl:]]';
$$;
revoke all on function authoring.stage48_clean_text(text,integer,integer) from public,anon,authenticated,service_role;

create or replace function authoring.stage48_episode_rows(p_work bigint, p_asof timestamptz)
returns table(episode_id bigint, episode_number integer, item jsonb, is_free boolean, access_policy text)
language sql stable set search_path='' as $$
 select e.id, e.episode_number,
  jsonb_build_object(
   'id', e.id::text, 'work_id', e.work_id::text, 'episode_number', e.episode_number,
   'title', v.title, 'status', e.status::text, 'is_free', e.is_free,
   'access_policy', e.access_policy, 'scheduled_at', e.scheduled_at,
   'published_at', h.published_at, 'versionId', h.version_id
  ),
  e.is_free,
  e.access_policy
 from public.episodes e
 join authoring.publication_heads h on h.episode_id=e.id
 join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
 where e.work_id=p_work
  and authoring.stage8_visible(e.work_id, e.id)
  and h.published_at<=p_asof
  and v.webtoon is null;
$$;
revoke all on function authoring.stage48_episode_rows(bigint,timestamptz) from public,anon,authenticated,service_role;

-- ============================================================================
-- Part C: Multilingual V2 RPCs (Lorebook Glossary Bridge, Paid-Equal Translation, SEO)
-- ============================================================================
create or replace function public.stage48_sync_lorebook_glossary(p_user uuid, p_work bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_own jsonb;
 v_author_id bigint;
 v_terms jsonb;
 v_count integer;
 v_rev integer;
 v_pilot authoring.novel_translation_works;
begin
 v_own := authoring.stage42_owns_work(p_user, p_work);
 if (v_own->>'ok') is distinct from 'true' then
  return v_own;
 end if;
 v_author_id := (v_own->>'authorId')::bigint;

 if not exists(select 1 from public.works where id=p_work and author_id=v_author_id and content_type='NOVEL') then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404);
 end if;

 select coalesce(jsonb_agg(jsonb_build_object(
   'id',l.id,
   'category',l.category,
   'title',l.title,
   'aliases',to_jsonb(l.aliases),
   'summary',l.summary
  ) order by l.sort_order asc, l.title asc, l.id asc), '[]'::jsonb), count(*)::integer
 into v_terms, v_count
 from authoring.work_lorebooks l
 where l.work_id=p_work and l.is_glossary_term is true;

 if coalesce(v_count,0)=0 then
  return jsonb_build_object('error','GLOSSARY_SYNC_EMPTY','status',400);
 end if;

 insert into authoring.novel_translation_works(work_id,author_id,selected)
 values(p_work,v_author_id,true)
 on conflict (work_id) do update
  set selected=true
 where authoring.novel_translation_works.author_id=v_author_id;

 select * into v_pilot from authoring.novel_translation_works where work_id=p_work for update;
 if v_pilot.work_id is null or v_pilot.author_id<>v_author_id then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404);
 end if;

 select coalesce(max(revision),0)+1 into v_rev
 from authoring.translation_glossary_snapshots
 where work_id=p_work;

 insert into authoring.translation_glossary_snapshots(work_id,revision,terms,term_count,synced_by)
 values(p_work,v_rev,v_terms,v_count,p_user);

 update authoring.novel_translation_works
 set selected=true, lorebook_glossary_revision=v_rev
 where work_id=p_work;

 return jsonb_build_object(
  'workId',p_work::text,
  'glossaryVersion',v_pilot.glossary_revision+v_rev,
  'lorebookGlossaryVersion',v_rev,
  'termCount',v_count,
  'terms',v_terms
 );
end $$;

create or replace function public.stage48_novel_translation_author(
 p_user uuid, p_action text, p_work bigint, p_episode bigint default null, p_locale text default null, p_data jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_own jsonb;
 v_author_id bigint;
 v_pilot authoring.novel_translation_works;
 v_settings authoring.novel_translation_settings;
 v_source authoring.publication_versions;
 v_job authoring.novel_translation_jobs;
 v_episodes jsonb;
 v_terms jsonb;
 v_term_count integer;
 v_lore_count integer;
 v_eff_glossary integer;
 v_cost integer;
 v_part_count integer;
 v_next_state text;
 v_required_consent constant text := 'google-cloud-translation-v1';
begin
 v_own := authoring.stage42_owns_work(p_user, p_work);
 if (v_own->>'ok') is distinct from 'true' then
  return v_own;
 end if;
 v_author_id := (v_own->>'authorId')::bigint;

 if not exists(select 1 from public.works where id=p_work and author_id=v_author_id and content_type='NOVEL') then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404);
 end if;

 if p_action='sync-glossary' then
  return public.stage48_sync_lorebook_glossary(p_user, p_work);
 end if;

 if p_action='consent' then
  if p_data->'accepted' is distinct from 'true'::jsonb or p_data->>'version' is distinct from v_required_consent then
   return jsonb_build_object('error','TRANSLATION_CONSENT_REQUIRED','status',400);
  end if;
  insert into authoring.novel_translation_works(work_id,author_id,selected,consent_revision,consent_version,consented_at,revoked_at)
  values(p_work,v_author_id,true,1,v_required_consent,now(),null)
  on conflict (work_id) do update
   set selected=true,
       consent_revision=authoring.novel_translation_works.consent_revision+1,
       consent_version=v_required_consent,
       consented_at=now(),
       revoked_at=null
  where authoring.novel_translation_works.author_id=v_author_id
   and (authoring.novel_translation_works.consented_at is null
    or authoring.novel_translation_works.revoked_at is not null
    or authoring.novel_translation_works.consent_version is distinct from v_required_consent);
  return jsonb_build_object('consented',true);
 end if;

 if p_action in ('withdraw','revoke') then
  update authoring.novel_translation_works
  set revoked_at=now()
  where work_id=p_work and author_id=v_author_id and consented_at is not null and revoked_at is null;
  return jsonb_build_object('consented',false);
 end if;

 if p_action='state' then
  select * into v_pilot from authoring.novel_translation_works where work_id=p_work and author_id=v_author_id;
  select s.terms, s.term_count into v_terms, v_term_count
  from authoring.translation_glossary_snapshots s
  where s.work_id=p_work order by s.revision desc limit 1;
  select count(*)::integer into v_lore_count
  from authoring.work_lorebooks where work_id=p_work and is_glossary_term is true;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',ep.episode_id::text,
    'number',ep.episode_number,
    'title',ep.item->>'title',
    'isFree',ep.is_free,
    'accessPolicy',ep.access_policy
   ) order by ep.episode_number, ep.episode_id), '[]'::jsonb)
  into v_episodes
  from authoring.stage48_episode_rows(p_work, now()) ep;

  v_eff_glossary := coalesce(v_pilot.glossary_revision,0) + coalesce(v_pilot.lorebook_glossary_revision,0);
  return jsonb_build_object(
   'selected',true,
   'consented',v_pilot.consented_at is not null and v_pilot.revoked_at is null and v_pilot.consent_version is not distinct from v_required_consent,
   'consentVersion',v_required_consent,
   'glossaryVersion',v_eff_glossary,
   'lorebookGlossaryVersion',coalesce(v_pilot.lorebook_glossary_revision,0),
   'glossaryTermCount',coalesce(v_term_count,0),
   'lorebookGlossaryTermCount',coalesce(v_lore_count,0),
   'episodes',v_episodes,
   'generationEnabled',(select enabled and character_limit>reserved_characters from authoring.novel_translation_settings where singleton)
  );
 end if;

 if p_locale is null or p_locale not in ('en','ja','zh-Hans') or p_action is null
  or p_action not in ('detail','claim','finish','fail','save','approve') then
  return jsonb_build_object('error','TRANSLATION_INVALID_REQUEST','status',400);
 end if;

 if p_action='detail' then
  select * into v_pilot from authoring.novel_translation_works where work_id=p_work and author_id=v_author_id;
 else
  select * into v_pilot from authoring.novel_translation_works where work_id=p_work and author_id=v_author_id for update;
 end if;

 if v_pilot.work_id is null or v_pilot.consented_at is null or v_pilot.revoked_at is not null
  or v_pilot.consent_version is distinct from v_required_consent then
  return jsonb_build_object('error','TRANSLATION_CONSENT_REQUIRED','status',403);
 end if;

 -- Both FREE and PAID published novel episodes are eligible in V2.
 select v.* into v_source
 from authoring.stage48_episode_rows(p_work, now()) ep
 join authoring.publication_versions v on v.id=(ep.item->>'versionId')::uuid and v.episode_id=ep.episode_id and v.work_id=p_work
 where ep.episode_id=p_episode and v.webtoon is null;

 if v_source.id is null then
  return jsonb_build_object('error','TRANSLATION_EPISODE_UNAVAILABLE','status',404);
 end if;

 v_eff_glossary := v_pilot.glossary_revision + v_pilot.lorebook_glossary_revision;

 select s.terms into v_terms
 from authoring.translation_glossary_snapshots s
 where s.work_id=p_work order by s.revision desc limit 1;

 select * into v_job
 from authoring.novel_translation_jobs
 where work_id=p_work and episode_id=p_episode and version_id=v_source.id and locale=p_locale
  and consent_revision=v_pilot.consent_revision and glossary_revision=v_eff_glossary;

 if p_action='detail' then
  return jsonb_build_object(
   'versionId',v_source.id,
   'consentRevision',v_pilot.consent_revision,
   'glossaryVersion',v_eff_glossary,
   'lorebookGlossaryVersion',v_pilot.lorebook_glossary_revision,
   'glossaryResource',v_pilot.glossary_resource,
   'glossaryTerms',coalesce(v_terms,'[]'::jsonb),
   'title',v_source.title,
   'content',v_source.content,
   'contentDocument',v_source.content_document,
   'job',case when v_job.id is not null then jsonb_build_object('state',v_job.state,'revision',v_job.revision,'segments',v_job.segments) end
  );
 end if;

 if p_action='claim' then
  if p_data->>'versionId' is distinct from v_source.id::text
   or p_data->'glossaryVersion' is distinct from to_jsonb(v_eff_glossary)
   or p_data->'consentRevision' is distinct from to_jsonb(v_pilot.consent_revision) then
   return jsonb_build_object('error','TRANSLATION_SOURCE_CHANGED','status',409);
  end if;
  if v_job.id is not null then
   return jsonb_build_object('error','TRANSLATION_ALREADY_REQUESTED','status',409);
  end if;
  if coalesce(p_data->>'characterCount','') !~ '^[0-9]{1,5}$'
   or coalesce(p_data->>'segmentCount','') !~ '^[0-9]{1,4}$' then
   return jsonb_build_object('error','TRANSLATION_INVALID_REQUEST','status',400);
  end if;
  v_cost := (p_data->>'characterCount')::integer;
  v_part_count := (p_data->>'segmentCount')::integer;
  if v_cost not between 1 and 28000 or v_part_count not between 2 and 1024 then
   return jsonb_build_object('error','TRANSLATION_SOURCE_LIMIT','status',400);
  end if;

  select * into v_settings from authoring.novel_translation_settings where singleton for update;
  if v_settings.enabled is distinct from true or v_settings.character_limit - v_settings.reserved_characters < v_cost then
   return jsonb_build_object('error','TRANSLATION_BUDGET_OR_PROVIDER_DISABLED','status',409);
  end if;

  insert into authoring.novel_translation_jobs(
   work_id,episode_id,version_id,locale,consent_revision,glossary_revision,state,character_count,segment_count
  ) values(
   p_work,p_episode,v_source.id,p_locale,v_pilot.consent_revision,v_eff_glossary,'PROCESSING',v_cost,v_part_count
  ) returning * into v_job;

  update authoring.novel_translation_settings
  set reserved_characters=reserved_characters+v_cost
  where singleton;

  return jsonb_build_object('jobId',v_job.id);
 end if;

 if v_job.id is null or p_data->>'versionId' is distinct from v_source.id::text
  or (p_action in ('finish','fail') and (v_job.state<>'PROCESSING' or p_data->>'jobId' is distinct from v_job.id::text))
  or (p_action in ('save','approve') and (v_job.state<>'DRAFT' or p_data->'revision' is distinct from to_jsonb(v_job.revision))) then
  return jsonb_build_object('error','TRANSLATION_REVISION_CHANGED','status',409);
 end if;

 if p_action<>'fail' then
  if jsonb_typeof(p_data->'segments') is distinct from 'array' or pg_column_size(p_data->'segments')>240000 then
   return jsonb_build_object('error','TRANSLATION_INVALID_SEGMENTS','status',400);
  end if;
  if jsonb_array_length(p_data->'segments')<>v_job.segment_count or exists(
   select 1 from jsonb_array_elements(p_data->'segments') x(value)
   where jsonb_typeof(x.value)<>'string'
    or length(x.value#>>'{}') not between 1 and 8000
    or btrim(x.value#>>'{}')=''
    or x.value#>>'{}' ~ '[[:cntrl:]]'
  ) then
   return jsonb_build_object('error','TRANSLATION_INVALID_SEGMENTS','status',400);
  end if;
 end if;

 v_next_state := case p_action when 'fail' then 'FAILED' when 'approve' then 'APPROVED' else 'DRAFT' end;
 update authoring.novel_translation_jobs
 set state=v_next_state,
     revision=revision+1,
     segments=p_data->'segments',
     approved_at=case when v_next_state='APPROVED' then now() end,
     reviewed_by=case when v_next_state='APPROVED' then p_user end
 where id=v_job.id
 returning * into v_job;

 return jsonb_build_object('state',v_job.state,'revision',v_job.revision);
end $$;

create or replace function public.stage48_episode_translation(
 p_episode bigint, p_version uuid, p_locale text default null
) returns jsonb language sql stable security definer set search_path='' as $$
 -- Caller (stage41_episode_content / entitledEpisodeContent) enforces paid/adult entitlement prior to calling.
 select coalesce(jsonb_agg(jsonb_build_object(
   'locale',j.locale,
   'segments',case when j.locale=p_locale then j.segments end
  ) order by j.locale), '[]'::jsonb)
 from authoring.novel_translation_jobs j
 join authoring.novel_translation_works pilot on pilot.work_id=j.work_id
 join public.works w on w.id=j.work_id and w.author_id=pilot.author_id
 where j.episode_id=p_episode
  and j.version_id=p_version
  and j.state='APPROVED'
  and j.approved_at<=now()
  and pilot.consented_at is not null
  and pilot.revoked_at is null
  and pilot.consent_version='google-cloud-translation-v1'
  and j.consent_revision=pilot.consent_revision
  and j.glossary_revision=(pilot.glossary_revision + coalesce(pilot.lorebook_glossary_revision,0))
  and exists(
   select 1 from authoring.stage48_episode_rows(j.work_id, now()) ep
   where ep.episode_id=j.episode_id and ep.item->>'versionId'=p_version::text
  );
$$;

create or replace function public.stage48_seo_work_locales(p_work_ids bigint[])
returns jsonb language sql stable security definer set search_path='' as $$
 with bounded as (
  select distinct id as work_id
  from unnest(coalesce(p_work_ids, '{}'::bigint[])) with ordinality as u(id, ord)
  where ord <= 1000 and id is not null and id > 0
 ), per_work as (
  select b.work_id,
         array_agg(distinct j.locale order by j.locale) as locales
  from bounded b
  join public.works w on w.id=b.work_id
  left join authoring.work_state ws on ws.work_id=w.id
  join authoring.novel_translation_works pilot on pilot.work_id=w.id and pilot.author_id=w.author_id
  join authoring.novel_translation_jobs j on j.work_id=w.id
  where w.status::text='PUBLISHED'
   and w.rating::text is distinct from 'AGE_19'
   and coalesce(ws.visibility,'PUBLIC')='PUBLIC'
   and pilot.consented_at is not null
   and pilot.revoked_at is null
   and pilot.consent_version='google-cloud-translation-v1'
   and j.state='APPROVED'
   and j.approved_at<=now()
   and j.consent_revision=pilot.consent_revision
   and j.glossary_revision=(pilot.glossary_revision + coalesce(pilot.lorebook_glossary_revision,0))
   and exists(
    select 1 from authoring.stage48_episode_rows(j.work_id, now()) ep
    where ep.episode_id=j.episode_id and ep.item->>'versionId'=j.version_id::text
   )
  group by b.work_id
 )
 select coalesce(jsonb_object_agg(work_id::text, to_jsonb(locales)), '{}'::jsonb)
 from per_work;
$$;

-- ============================================================================
-- Part D: Grand-Open Acceptance Gate & Cutover Audit RPCs (SUPER_ADMIN only)
-- ============================================================================
create or replace function public.stage48_record_acceptance_gate(p_admin uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_key text;
 v_status text;
 v_ref text;
 v_tx text;
 v_note text;
 v_row authoring.grand_open_acceptance_gates;
begin
 if not authoring.stage48_require_super_admin(p_admin) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if jsonb_typeof(p_data) is distinct from 'object' then
  return jsonb_build_object('error','INVALID_GATE_EVIDENCE','status',400);
 end if;

 v_key := nullif(btrim(coalesce(p_data->>'gateKey','')),'');
 v_status := nullif(btrim(coalesce(p_data->>'status','')),'');
 v_ref := btrim(coalesce(p_data->>'evidenceRef',''));
 v_tx := nullif(btrim(coalesce(p_data->>'txHash','')),'');
 v_note := btrim(coalesce(p_data->>'note',''));

 if v_key is null or v_key not in (
  'INDEPENDENT_RESTORE','ONCHAIN_TRON_DEPOSIT','ONCHAIN_SOLANA_DEPOSIT','ONCHAIN_EVM_DEPOSIT',
  'SMTP_DELIVERY','KEY_ROTATION_V2','LEGAL_RETENTION_DEID','MULTILINGUAL_SEO'
 ) then
  return jsonb_build_object('error','INVALID_GATE_EVIDENCE','status',400);
 end if;
 if v_status is null or v_status not in ('PASSED','FAILED','WAIVED') then
  return jsonb_build_object('error','INVALID_GATE_EVIDENCE','status',400);
 end if;
 if not authoring.stage48_clean_text(v_ref, 3, 300) then
  return jsonb_build_object('error','INVALID_GATE_EVIDENCE','status',400);
 end if;
 if v_note <> '' and not authoring.stage48_clean_text(v_note, 1, 500) then
  return jsonb_build_object('error','INVALID_GATE_EVIDENCE','status',400);
 end if;
 if v_key like 'ONCHAIN_%' and v_status='PASSED' and v_tx is null then
  return jsonb_build_object('error','INVALID_GATE_EVIDENCE','status',400);
 end if;
 if v_tx is not null and (
  char_length(v_tx) not between 10 and 160
  or v_tx !~ '^(0x[a-fA-F0-9]{16,128}|[1-9A-HJ-NP-Za-km-z]{32,128}|[a-fA-F0-9]{32,128})$'
 ) then
  return jsonb_build_object('error','INVALID_GATE_EVIDENCE','status',400);
 end if;

 insert into authoring.grand_open_acceptance_gates(gate_key,status,evidence_ref,tx_hash,note,verified_by)
 values(v_key,v_status,v_ref,v_tx,v_note,p_admin)
 returning * into v_row;

 return jsonb_build_object(
  'recorded',true,
  'gate',jsonb_build_object(
   'id',v_row.id,
   'gateKey',v_row.gate_key,
   'status',v_row.status,
   'evidenceRef',v_row.evidence_ref,
   'txHash',v_row.tx_hash,
   'note',v_row.note,
   'verifiedBy',v_row.verified_by,
   'verifiedAt',v_row.verified_at
  )
 );
end $$;

create or replace function public.stage48_grand_open_readiness(p_admin uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_required_gates constant text[] := array[
  'INDEPENDENT_RESTORE','ONCHAIN_TRON_DEPOSIT','ONCHAIN_SOLANA_DEPOSIT','ONCHAIN_EVM_DEPOSIT',
  'SMTP_DELIVERY','KEY_ROTATION_V2','LEGAL_RETENTION_DEID','MULTILINGUAL_SEO'
 ];
 v_required_migrations constant text[] := array[
  'launch-029','launch-030','launch-031','launch-032','launch-033','launch-034','launch-035',
  'authoring-035','authoring-036','authoring-037','authoring-038'
 ];
 v_gates jsonb;
 v_missing_gates text[];
 v_missing_migrations text[];
 v_passed integer;
begin
 if not authoring.stage48_require_super_admin(p_admin) then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;

 with latest as (
  select distinct on (g.gate_key)
   g.gate_key, g.status, g.evidence_ref, g.tx_hash, g.note, g.verified_by, g.verified_at
  from authoring.grand_open_acceptance_gates g
  order by g.gate_key, g.verified_at desc, g.id desc
 ), joined as (
  select req.gate_key,
         coalesce(l.status,'PENDING') as status,
         l.evidence_ref,
         l.tx_hash,
         coalesce(l.note,'') as note,
         l.verified_at
  from unnest(v_required_gates) with ordinality as req(gate_key, ord)
  left join latest l on l.gate_key=req.gate_key
  order by req.ord
 )
 select
  coalesce(jsonb_agg(jsonb_build_object(
   'gateKey',gate_key,
   'status',status,
   'evidenceRef',evidence_ref,
   'txHash',tx_hash,
   'note',note,
   'verifiedAt',verified_at
  )),'[]'::jsonb),
  coalesce(array_agg(gate_key) filter (where status not in ('PASSED','WAIVED')), '{}'::text[]),
  count(*) filter (where status in ('PASSED','WAIVED'))::integer
 into v_gates, v_missing_gates, v_passed
 from joined;

 select coalesce(array_agg(req.ver order by req.ord), '{}'::text[])
 into v_missing_migrations
 from unnest(v_required_migrations) with ordinality as req(ver, ord)
 where not exists(select 1 from authoring.migrations m where m.version=req.ver);

 return jsonb_build_object(
  'goDecision',case when cardinality(v_missing_gates)=0 and cardinality(v_missing_migrations)=0 then 'GO' else 'NO_GO' end,
  'passedCount',coalesce(v_passed,0),
  'totalGates',cardinality(v_required_gates),
  'missingGates',to_jsonb(v_missing_gates),
  'gates',v_gates,
  'requiredMigrations',to_jsonb(v_required_migrations),
  'missingMigrations',to_jsonb(v_missing_migrations)
 );
end $$;

revoke all on function
 public.stage48_sync_lorebook_glossary(uuid,bigint),
 public.stage48_novel_translation_author(uuid,text,bigint,bigint,text,jsonb),
 public.stage48_episode_translation(bigint,uuid,text),
 public.stage48_seo_work_locales(bigint[]),
 public.stage48_record_acceptance_gate(uuid,jsonb),
 public.stage48_grand_open_readiness(uuid)
from public,anon,authenticated;

grant execute on function
 public.stage48_sync_lorebook_glossary(uuid,bigint),
 public.stage48_novel_translation_author(uuid,text,bigint,bigint,text,jsonb),
 public.stage48_episode_translation(bigint,uuid,text),
 public.stage48_seo_work_locales(bigint[]),
 public.stage48_record_acceptance_gate(uuid,jsonb),
 public.stage48_grand_open_readiness(uuid)
to service_role;

insert into authoring.migrations(version) values('launch-035') on conflict do nothing;
notify pgrst,'reload schema';
commit;
