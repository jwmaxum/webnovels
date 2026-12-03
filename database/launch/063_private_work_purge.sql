begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or to_regclass('authoring.publication_history') is null then raise exception 'Reviewed publication history required';end if;
end $$;

-- Keep only retry identifiers and pending Storage keys. No titles or manuscript text.
create table if not exists authoring.private_purges(
 work_id bigint primary key, owner_id uuid not null, version bigint not null,
 create_key uuid, active_tx bigint, objects jsonb not null default '[]', deleted_at timestamptz not null default now(),
 unique(owner_id,create_key)
);
alter table authoring.private_purges enable row level security;
revoke all on authoring.private_purges from public,anon,authenticated,service_role;

-- A reservation has a version but no public head. Never forget a withdrawn publication.
insert into authoring.publication_history(work_id)
 select distinct e.work_id from public.episodes e left join authoring.publication_heads h on h.episode_id=e.id
 where h.episode_id is not null or e.status::text='PUBLISHED'
 on conflict do nothing;

create or replace function authoring.require_private_purge() returns trigger
language plpgsql security definer set search_path='' as $$
declare w bigint;
begin
 case tg_table_name
 when 'draft_revisions' then select work_id into w from authoring.drafts where id=old.draft_id;
 when 'webtoon_panels' then select work_id into w from authoring.webtoon_assets where id=old.asset_id;
 when 'legacy_episode_scope' then select work_id into w from public.episodes where id=old.episode_id;
 else w:=old.work_id;
 end case;
 if not exists(select 1 from authoring.private_purges where work_id=w and active_tx=txid_current()) then
  raise exception 'Immutable record' using errcode='55000';
 end if;
 return old;
end $$;
revoke all on function authoring.require_private_purge() from public,anon,authenticated,service_role;

-- Preserve UPDATE protection. Only the locked, eligible work can lose its snapshots.
do $$ declare r record;begin
 for r in select * from (values
 ('draft_revisions','immutable_record','reject_mutation'),('publication_versions','immutable_record','reject_mutation'),
 ('webtoon_panels','immutable_webtoon_panel','webtoon_immutable'),
 ('legacy_work_scope','keep_serial_scope','keep_serial_scope'),('legacy_episode_scope','keep_serial_scope','keep_serial_scope'),
 ('new_serial_works','keep_serial_scope','keep_serial_scope')) t(tbl,guard,fn)
 loop
  if to_regclass('authoring.'||r.tbl) is null then continue;end if;
  execute format('drop trigger if exists %I on authoring.%I',r.guard,r.tbl);
  execute format('create trigger %I before update on authoring.%I for each row execute function authoring.%I()',r.guard,r.tbl,r.fn);
  execute format('create or replace trigger private_delete before delete on authoring.%I for each row execute function authoring.require_private_purge()',r.tbl);
 end loop;
 if to_regprocedure('authoring.works_before_purge(uuid,text,bigint,jsonb,uuid,text,bigint)') is null then
  alter function public.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) set schema authoring;
  alter function authoring.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) rename to works_before_purge;
 end if;
end $$;
revoke all on function authoring.works_before_purge(uuid,text,bigint,jsonb,uuid,text,bigint) from public,anon,authenticated,service_role;

-- First publication may commit between an outer RPC's history lookup and its write.
-- Recheck work-level changes under the publisher's locks. Episode decisions remain per episode.
do $$ begin
 if to_regprocedure('authoring.review_before_purge(text,uuid,bigint,jsonb,boolean)') is null then
  alter function authoring.review_change(text,uuid,bigint,jsonb,boolean) rename to review_before_purge;
 end if;
end $$;
create or replace function authoring.review_change(k text,u uuid,w bigint,args jsonb,needs_review boolean)
returns jsonb language plpgsql set search_path='' as $$
begin
 if (k='work' and args->>'action' in ('update','trash','restore'))
 or (k='distribution' and args->>'action'='update')
 or (k='operation' and args->>'action' in ('serial-state','withdraw','restore-episode'))
 or (k='file' and args->>'action'='commit') then
  perform 1 from public.authors where auth_user_id=u for update;
  perform 1 from public.works where id=w for update;
  perform 1 from authoring.work_state where work_id=w for update;
  needs_review:=exists(select 1 from authoring.publication_history where work_id=w)
   and (k<>'file' or exists(select 1 from authoring.file_jobs where user_id=u and work_id=w
        and id=(args->>'id')::uuid and kind='COVER' and state<>'COMMITTED'));
 end if;
 return authoring.review_before_purge(k,u,w,args,needs_review);
end $$;
revoke all on function authoring.review_change(text,uuid,bigint,jsonb,boolean),
 authoring.review_before_purge(text,uuid,bigint,jsonb,boolean) from public,anon,authenticated,service_role;

create or replace function public.creator_works(p_user_id uuid,p_action text,p_work_id bigint default null,
 p_data jsonb default '{}',p_key uuid default null,p_filter text default 'all',p_after bigint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a bigint; w bigint:=p_work_id; s authoring.work_state; receipt authoring.private_purges;
 result jsonb; t text; linked boolean;
begin
 if p_action in ('create','update','trash','restore','purge','purge-ack') then
  select id into a from public.authors where auth_user_id=p_user_id for update;
  perform 1 from public.works where id=w and author_id=a for update;
 end if;
 if p_action='create' and exists(select 1 from authoring.private_purges where owner_id=p_user_id and create_key=p_key) then
  return jsonb_build_object('error','WORK_DELETED','status',409);
 end if;
 if p_action='purge-ack' then
  update authoring.private_purges set objects='[]' where work_id=w and owner_id=p_user_id and active_tx is null;
  return jsonb_build_object('ack',found);
 end if;
 if p_action is distinct from 'purge' then
  return authoring.works_before_purge(p_user_id,p_action,w,p_data,p_key,p_filter,p_after);
 end if;
 if p_data->'confirmPermanent' is distinct from 'true'::jsonb then return jsonb_build_object('error','CONFIRM_REQUIRED','status',400);end if;
 select * into receipt from authoring.private_purges where work_id=w and owner_id=p_user_id and version::text=p_data->>'version';
 if found then return jsonb_build_object('deleted',true,'objects',receipt.objects);end if;
 result:=authoring.works_before_purge(p_user_id,'get',w,'{}',null,'all',0);
 if result?'error' then return result;end if;
 select * into s from authoring.work_state where work_id=w and author_id=a for update;
 if not found or result#>>'{work,id}' is distinct from w::text then return jsonb_build_object('error','WORK_NOT_FOUND','status',404);end if;
 if s.version::text is distinct from p_data->>'version' then return jsonb_build_object('error','VERSION_CONFLICT','status',409);end if;
 perform 1 from public.episodes where work_id=w for update;
 if s.visibility is distinct from 'PRIVATE' or s.moderation_state is distinct from 'CLEAR'
 or exists(select 1 from authoring.publication_history where work_id=w)
 or exists(select 1 from public.episodes e left join authoring.publication_heads h on h.episode_id=e.id
           where e.work_id=w and (h.episode_id is not null or e.status::text='PUBLISHED')) then
  return jsonb_build_object('error','PURGE_PROTECTED','status',409);
 end if;
 perform 1 from authoring.schedules where episode_id in (select id from public.episodes where work_id=w) for update;
 perform 1 from authoring.webtoon_assets where work_id=w for update;
 if exists(select 1 from authoring.schedules where lease_until>now() and episode_id in (select id from public.episodes where work_id=w))
 or exists(select 1 from authoring.webtoon_assets where work_id=w and lease_until>now()) then
  return jsonb_build_object('error','PURGE_BUSY','status',409);
 end if;
 -- Protect reader and financial records even where legacy FKs would silently cascade.
 foreach t in array array['public.point_transactions','public.comments','public.earning_ledger','public.creator_supports','public.reader_events',
 'authoring.reader_events_v2','authoring.reader_progress','authoring.episode_entitlements','authoring.bundle_orders','authoring.copyright_reports'] loop
  if to_regclass(t) is null then continue;end if;
  execute format('select exists(select 1 from %s where work_id=$1)',t) into linked using w;
  if linked then raise foreign_key_violation;end if;
 end loop;
 insert into authoring.private_purges(work_id,owner_id,version,active_tx,create_key,objects)
 select w,p_user_id,s.version,txid_current(),(select request_key from authoring.work_create_requests where work_id=w limit 1),
 coalesce(jsonb_agg(jsonb_build_array(bucket,path)),'[]') from (
  select bucket_id bucket,object_key path from authoring.files where work_id=w
  union select 'authoring-originals','webtoon/'||w||'/'||id||'/source' from authoring.webtoon_assets where work_id=w
  union select 'authoring-webtoons','webtoon/'||w||'/'||v.id||'/'||p.part||'/'||f.path
   from authoring.webtoon_assets v join authoring.webtoon_panels p on p.asset_id=v.id
   cross join lateral (values(p.webp_sha||'.webp'),(p.png_sha||'.png')) f(path) where v.work_id=w and f.path is not null
 ) keys returning * into receipt;

 delete from authoring.creator_notice_reads where notice_id in (select id from authoring.creator_notices where work_id=w);
 delete from authoring.creator_notices where work_id=w;
 foreach t in array array['publication_rights_consents','free_beta_publication_consents','work_distribution_events','work_distribution',
 'comment_blocks','comment_policies','work_recurring_schedules','work_lorebooks','new_serial_works','legacy_work_scope'] loop
  if to_regclass('authoring.'||t) is not null then execute format('delete from authoring.%I where work_id=$1',t) using w;end if;
 end loop;
 delete from authoring.publish_requests where work_id=w;
 delete from authoring.schedule_events where schedule_id in (select id from authoring.schedules where episode_id in (select id from public.episodes where work_id=w));
 delete from authoring.schedules where episode_id in (select id from public.episodes where work_id=w);
 delete from authoring.publication_versions where work_id=w;
 delete from authoring.cancelled_episode_schedules where work_id=w;
 delete from authoring.revision_files where work_id=w;
 delete from authoring.webtoon_revision_assets where draft_id in (select id from authoring.drafts where work_id=w);
 delete from authoring.webtoon_panels where asset_id in (select id from authoring.webtoon_assets where work_id=w);
 delete from authoring.webtoon_assets where work_id=w;
 delete from authoring.webtoon_cancellations where work_id=w;
 delete from authoring.file_jobs where work_id=w;
 delete from authoring.file_cancellations where work_id=w;
 update authoring.work_state set cover_file_id=null where work_id=w;
 delete from authoring.files where work_id=w;
 delete from authoring.draft_save_requests where draft_id in (select id from authoring.drafts where work_id=w);
 delete from authoring.draft_revisions where draft_id in (select id from authoring.drafts where work_id=w);
 delete from authoring.drafts where work_id=w;
 if to_regclass('authoring.legacy_episode_scope') is not null then
  delete from authoring.legacy_episode_scope where episode_id in (select id from public.episodes where work_id=w);
 end if;
 delete from authoring.work_create_requests where work_id=w;
 delete from public.episodes where work_id=w;
 delete from authoring.work_state where work_id=w;
 delete from public.works where id=w and author_id=a;
 if not found then raise foreign_key_violation;end if;
 update authoring.private_purges set active_tx=null where work_id=w;
 return jsonb_build_object('deleted',true,'objects',receipt.objects);
exception when foreign_key_violation then
 return jsonb_build_object('error','PURGE_LINKED','status',409);
end $$;
revoke all on function public.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.creator_works(uuid,text,bigint,jsonb,uuid,text,bigint) to service_role;
insert into authoring.migrations(version) values('launch-063') on conflict do nothing;
commit;
