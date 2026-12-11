begin;
set local lock_timeout='5s';
-- Private metadata and approval history. Only the checked RPCs below expose projections.
create table if not exists authoring.work_languages(
 work_id bigint primary key references public.works(id) on delete cascade,
 source_locale text not null check(source_locale in ('ko','en','ja','zh-Hans','ar'))
);
create table if not exists authoring.translation_rechecks(
 job_id uuid not null references authoring.novel_translation_jobs(id) on delete cascade,
 revision integer not null, reviewed_by uuid, approved_at timestamptz, invalidated_at timestamptz not null default now(),
 primary key(job_id,revision)
);
alter table authoring.work_languages enable row level security;
alter table authoring.translation_rechecks enable row level security;
revoke all on authoring.work_languages,authoring.translation_rechecks from public,anon,authenticated,service_role;

-- Returning to an earlier head must not silently restore its old approval.
create or replace function authoring.recheck_head() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.version_id is not distinct from old.version_id then return null;end if;
 with prior as (
  select id,revision,reviewed_by,approved_at from authoring.novel_translation_jobs
  where episode_id=old.episode_id and version_id=old.version_id and state='APPROVED' for update
 ), logged as (
  insert into authoring.translation_rechecks(job_id,revision,reviewed_by,approved_at)
  select id,revision,reviewed_by,approved_at from prior returning job_id
 )
 update authoring.novel_translation_jobs j set state='DRAFT',revision=revision+1,approved_at=null,reviewed_by=null
 from logged where j.id=logged.job_id;
 return null;
end $$;
revoke all on function authoring.recheck_head() from public,anon,authenticated,service_role;
drop trigger if exists translation_recheck_head on authoring.publication_heads;
create trigger translation_recheck_head after update of version_id or delete on authoring.publication_heads
 for each row execute function authoring.recheck_head();

create or replace function authoring.source_language(wid bigint) returns text
language plpgsql stable set search_path='' as $$
declare reviewed text;
begin
 if exists(select from authoring.novel_translation_works where work_id=wid and selected) then return 'ko';end if;
 -- The optional localized metadata catalog is not installed on every deployment.
 if to_regclass('authoring.reader_work_translations') is not null then
  execute 'select min(t.source_locale) from authoring.reader_work_translations t join public.works w on w.id=t.work_id
   where w.id=$1 and t.source_title=w.title and t.source_description is not distinct from w.description
   and t.approved_at<=now() having count(distinct t.source_locale)=1' into reviewed using wid;
 end if;
 return coalesce(reviewed,(select source_locale from authoring.work_languages where work_id=wid));
end
$$;
revoke all on function authoring.source_language(bigint) from public,anon,authenticated,service_role;

create or replace function public.work_language_menu(p_work bigint,p_v2 boolean,p_active boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb:='[]';
begin
 if not exists(select from authoring.stage16_work_rows(now()) where work_id=p_work) then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404);end if;
 if p_active and exists(select from authoring.novel_translation_works where work_id=p_work and selected) then
  select coalesce(jsonb_agg(jsonb_build_object('number',num,'locale',locale) order by num,locale),'[]') into items
   from authoring.pilot_progress(p_v2) where work_id=p_work and live;
 end if;
 return jsonb_build_object('source',authoring.source_language(p_work),'items',items);
end $$;

create or replace function public.author_translation_review(p_user uuid,p_work bigint,p_v2 boolean,p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare owner_id bigint; pilot authoring.novel_translation_works; current_ep record; pin jsonb; items jsonb:='[]'; src text;
begin
 select w.author_id into owner_id from public.works w join public.authors a on a.id=w.author_id
 join auth.users u on u.id=a.auth_user_id where w.id=p_work and u.id=p_user and a.status::text='APPROVED'
 and u.email_confirmed_at is not null and u.deleted_at is null and u.is_anonymous is not true
 and (u.banned_until is null or u.banned_until<=now())
 and not exists(select from public.readers where auth_user_id=p_user and status::text is distinct from 'ACTIVE');
 if owner_id is null then return jsonb_build_object('error','WORK_NOT_FOUND','status',404);end if;
 if p_data is not null then perform 1 from public.works where id=p_work and author_id=owner_id for update;
  if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404);end if;
 end if;
 select * into pilot from authoring.novel_translation_works where work_id=p_work and author_id=owner_id and selected;
 src:=authoring.source_language(p_work);
 if p_data->>'action'='previous' then
  if pilot.consented_at is null or pilot.revoked_at is not null or pilot.consent_version is distinct from 'device-translation-v1' then
   return jsonb_build_object('error','WORK_NOT_FOUND','status',404);end if;
  select j.segments into items from authoring.pilot_rows(p_work) e
   join authoring.novel_translation_jobs j on j.work_id=p_work and j.episode_id=e.episode_id
   where e.episode_id::text=p_data->>'episodeId' and e.item->>'versionId'=p_data->>'versionId'
    and j.version_id::text<>p_data->>'versionId' and j.locale=p_data->>'locale'
    and j.consent_revision=pilot.consent_revision and j.state in ('DRAFT','APPROVED') and not j.held
   order by j.created_at desc,j.id limit 1;
  return jsonb_build_object('segments',coalesce(items,'[]'::jsonb));
 elsif p_data->>'action'='source' then
  -- Fill an unknown label once. Do not overwrite an approved language or change a live label.
  if src is not null or (p_data->>'locale' in ('ko','en','ja','zh-Hans','ar')) is not true then
   return jsonb_build_object('error','LANGUAGE_CONFLICT','status',409);end if;
  src:=p_data->>'locale';
  insert into authoring.work_languages values(p_work,src);
 elsif p_data is not null and (p_data->>'action') is distinct from 'restart' then
  return jsonb_build_object('error','INVALID_FIELD','status',400);
 end if;
 if pilot.pinned_episode is not null then
  select e.episode_id,e.episode_number,(e.item->>'versionId')::uuid ver into current_ep
  from authoring.stage16_episode_rows(p_work,now()) e where e.episode_id=pilot.pinned_episode
   and e.item->>'is_free'='true' and e.item->>'access_policy'='FREE';
  if found and current_ep.ver is not null and current_ep.ver is distinct from pilot.pinned_version then
   pin:=jsonb_build_object('episodeId',current_ep.episode_id::text,'number',current_ep.episode_number,'versionId',current_ep.ver);
  end if;
 end if;
 if p_data->>'action'='restart' then
  if pin is null or (p_data-'action') is distinct from (pin-'number') or pilot.consented_at is null
     or pilot.revoked_at is not null or pilot.consent_version is distinct from 'device-translation-v1' then
   return jsonb_build_object('error','TRANSLATION_SOURCE_CHANGED','status',409);end if;
  update authoring.novel_translation_works set pinned_version=current_ep.ver where work_id=p_work and selected
   and author_id=owner_id and pinned_episode=current_ep.episode_id and pinned_version=pilot.pinned_version
   and consent_revision=pilot.consent_revision and revoked_at is null;
  if not found then return jsonb_build_object('error','TRANSLATION_SOURCE_CHANGED','status',409);end if;
  pin:=null;
 end if;
 if pilot.consented_at is not null and pilot.revoked_at is null and pilot.consent_version='device-translation-v1' then
  select coalesce(jsonb_agg(jsonb_build_object('episodeId',r.episode_id::text,'number',r.num,'locale',r.locale,
    'status',case when r.held then 'HELD' when r.live then 'LIVE'
      when r.state='APPROVED' then 'HIDDEN'
      when r.state='EMPTY' and exists(select from authoring.novel_translation_jobs j where j.work_id=p_work
       and j.episode_id=r.episode_id and j.locale=r.locale and j.consent_revision=pilot.consent_revision) then 'CHANGED'
      else r.state end) order by r.num,r.locale),'[]') into items
   from authoring.pilot_progress(p_v2) r where r.work_id=p_work;
 end if;
 return jsonb_build_object('source',src,'pin',pin,'items',items);
end $$;
revoke all on function public.work_language_menu(bigint,boolean,boolean),public.author_translation_review(uuid,bigint,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.work_language_menu(bigint,boolean,boolean),public.author_translation_review(uuid,bigint,boolean,jsonb) to service_role;
insert into authoring.migrations(version) values('launch-086') on conflict do nothing;
notify pgrst,'reload schema';
commit;
