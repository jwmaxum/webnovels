begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-066') then raise exception 'Reviewed launch-066 required';end if;
end $$;

-- Permit removal of content snapshots only inside the locked permanent deletion.
-- Audit events retain their original target and all fields except the obsolete FK.
create or replace function authoring.trash_snapshot_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare wid bigint;
begin
 if tg_table_name='publication_change_decisions' then
  select work_id into wid from authoring.publication_changes where id=old.change_id;
 else wid:=old.work_id;end if;
 if exists(select 1 from authoring.private_purges where work_id=wid and active_tx=txid_current()) then
  if tg_table_name='workflow_events' then
   if tg_op='UPDATE' and new.work_id is null and (to_jsonb(new)-'work_id')=(to_jsonb(old)-'work_id') then return new;end if;
  elsif tg_op='DELETE' then return old;end if;
 end if;
 raise exception 'Immutable record' using errcode='55000';
end $$;
revoke all on function authoring.trash_snapshot_guard() from public,anon,authenticated,service_role;
do $$ declare t text;begin
 foreach t in array array['publication_change_decisions','publication_changes','publication_history'] loop
  execute format('drop trigger if exists immutable_review on authoring.%I',t);
  execute format('create trigger immutable_review before update or delete on authoring.%I for each row execute function authoring.trash_snapshot_guard()',t);
 end loop;
end $$;
drop trigger if exists workflow_immutable on authoring.workflow_events;
create trigger workflow_immutable before update or delete on authoring.workflow_events for each row execute function authoring.trash_snapshot_guard();

create or replace function public.admin_empty_trash(p_admin uuid,w bigint,p_version bigint,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a bigint;p_user_id uuid;s authoring.work_state;receipt authoring.private_purges;t text;linked boolean;
begin
 perform 1 from public.admin_users where auth_user_id=p_admin for share;
 if not authoring.stage46_has_perm(authoring.admin_queue_actor(p_admin),'SUPER_ADMIN') then return '{"error":"ADMIN_FORBIDDEN","status":403}';end if;
 if coalesce(length(btrim(p_reason)),0) not between 3 and 500 or p_version is null then return '{"error":"INVALID_FIELD","status":400}';end if;
 select * into receipt from authoring.private_purges where work_id=w and version=p_version and active_tx is null;
 if found then return jsonb_build_object('deleted',true,'objects',receipt.objects,'owner',receipt.owner_id);end if;
 select au.id,au.auth_user_id into a,p_user_id from public.works x join public.authors au on au.id=x.author_id where x.id=w for update of au,x;
 select * into s from authoring.work_state where work_id=w and author_id=a for update;
 if not found or p_user_id is null or s.trashed_at is null or s.visibility<>'PRIVATE' or s.version<>p_version then
  return '{"error":"WORK_CONFLICT","status":409}';end if;
 perform 1 from public.episodes where work_id=w for update;
 perform 1 from authoring.schedules where episode_id in (select id from public.episodes where work_id=w) for update;
 perform 1 from authoring.webtoon_assets where work_id=w for update;
 if exists(select 1 from authoring.schedules where (lease_until>now() or status::text not in ('SUCCEEDED','PUBLISHED','CANCELLED','FAILED')) and episode_id in (select id from public.episodes where work_id=w))
 or exists(select 1 from authoring.webtoon_assets where work_id=w and lease_until>now())
 or exists(select 1 from authoring.publication_changes c where c.work_id=w and not exists(select 1 from authoring.publication_change_decisions d where d.change_id=c.id))
 then return '{"error":"PURGE_PROTECTED","status":409}';end if;
 foreach t in array array['public.point_transactions','public.comments','public.earning_ledger','public.creator_supports','public.reader_events',
 'public.author_earnings','public.revenue_ledger','public.content_reviews','public.reading_history','public.favorites',
 'authoring.reader_events_v2','authoring.reader_progress','authoring.episode_entitlements','authoring.bundle_orders','authoring.copyright_reports',
 'authoring.support_cases','authoring.admin_case_events','authoring.publication_minor_edits','authoring.comment_reports','authoring.reader_favorites'] loop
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


 insert into authoring.workflow_events(actor_user_id,action,target,reason,detail)
 values(p_admin,'WORK_PURGE','WORK:'||w,btrim(p_reason),jsonb_build_object('version',s.version,'firstPublic',
  (select first_recorded_at from authoring.publication_history where work_id=w)));
 insert into authoring.workflow_events(actor_user_id,action,target,reason,detail,created_at)
 select d.admin_user_id,'ARCHIVED_REVIEW','WORK:'||w,d.reason,jsonb_build_object('changeId',c.id,'kind',c.kind,
  'action',c.arguments->>'action','decision',d.decision,'requestedAt',c.created_at),d.created_at
 from authoring.publication_changes c join authoring.publication_change_decisions d on d.change_id=c.id where c.work_id=w;
 insert into authoring.workflow_events(actor_user_id,action,target,reason,detail,created_at)
 select actor_user_id,'ARCHIVED_MODERATION','WORK:'||w,reason,jsonb_build_object('action',action,'id',id),created_at
 from authoring.admin_work_actions where work_id=w;
 update authoring.workflow_events set work_id=null where work_id=w;
 delete from authoring.admin_work_actions where work_id=w;
 delete from authoring.publication_change_decisions where change_id in (select id from authoring.publication_changes where work_id=w);
 delete from authoring.publication_changes where work_id=w;
 delete from authoring.publication_history where work_id=w;
 delete from authoring.publication_heads where episode_id in (select id from public.episodes where work_id=w);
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

 return jsonb_build_object('deleted',true,'objects',receipt.objects,'owner',p_user_id);
exception when foreign_key_violation then return '{"error":"PURGE_LINKED","status":409}';
end $$;
revoke all on function public.admin_empty_trash(uuid,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.admin_empty_trash(uuid,bigint,bigint,text) to service_role;
create or replace function public.admin_trash_cleanups(p_admin uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not authoring.stage46_has_perm(authoring.admin_queue_actor(p_admin),'SUPER_ADMIN') then return '{"error":"ADMIN_FORBIDDEN","status":403}';end if;
 return jsonb_build_object('items',(select coalesce(jsonb_agg(jsonb_build_object('id',work_id::text,'version',version::text)),'[]')
  from (select work_id,version from authoring.private_purges where active_tx is null and jsonb_array_length(objects)>0 order by deleted_at limit 30) p));
end $$;
revoke all on function public.admin_trash_cleanups(uuid) from public,anon,authenticated;
grant execute on function public.admin_trash_cleanups(uuid) to service_role;
insert into authoring.migrations(version) values('launch-068') on conflict do nothing;
notify pgrst,'reload schema';
commit;
