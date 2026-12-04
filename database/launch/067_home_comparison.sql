begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-062') then raise exception 'Reviewed launch-062 required';end if;
end $$;

-- Restore placements only. Notices, navigation, footer, and scheduled releases stay independent.
create or replace function public.admin_home_history(p_user uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 a jsonb; d launch_recovery.site_display_draft; live launch_recovery.site_display_releases;
 source launch_recovery.site_display_releases; receipt launch_recovery.site_display_receipts;
 home_fields jsonb; old_doc jsonb; candidate jsonb; pending jsonb; preview jsonb; items jsonb;
 keys text[]:=array['blocks','selections','shelves','homeOrder'];
 cursor_no bigint; rid uuid; fingerprint text; token text; msg text; new_id uuid:=gen_random_uuid();
begin
 perform 1 from auth.users where id=p_user for share;
 perform 1 from public.admin_users where auth_user_id=p_user for share;
 a:=public.launch_account_actor(p_user)->'admin';
 if a->>'is_active' is distinct from 'true' or not coalesce(a->>'role'='SUPER_ADMIN' or a->'permissions'?'CURATION_WRITE',false)
 then return '{"error":"ADMIN_FORBIDDEN","status":403}';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or p_action is null or p_action not in ('history','historyPreview','restoreHome')
 then return '{"error":"INVALID_DISPLAY_REQUEST","status":400}';end if;
 if p_action='restoreHome' then
  if coalesce(p_data->>'requestId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   or coalesce(length(trim(p_data->>'reason')),0) not between 3 and 440 then return '{"error":"INVALID_DISPLAY_REQUEST","status":400}';end if;
  rid:=(p_data->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(p_action||p_data::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('site-display:'||p_user::text,0));
  select * into receipt from launch_recovery.site_display_receipts where actor_id=p_user and request_id=rid;
  if found then
   if receipt.fingerprint<>fingerprint then return '{"error":"IDEMPOTENCY_CONFLICT","status":409}';end if;
   return launch_recovery.site_display_admin_state()||'{"saved":true,"replayed":true}'::jsonb;
  end if;
  if (select count(*) from launch_recovery.site_display_receipts where actor_id=p_user and created_at>=now()-interval '15 minutes')>=30
  then return '{"error":"RATE_LIMITED","status":429}';end if;
 end if;
 select * into d from launch_recovery.site_display_draft where singleton for update;
 live:=launch_recovery.site_display_latest_release();
 if live.ends_at<=now() or exists(select 1 from launch_recovery.site_display_actions where release_id=live.id) then live:=null;end if;
 if p_action='history' then
  if p_data?'before' and coalesce(p_data->>'before','') !~ '^[1-9][0-9]{0,17}$' then return '{"error":"INVALID_DISPLAY_REQUEST","status":400}';end if;
  cursor_no:=(p_data->>'before')::bigint;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'number',r.number::text,'createdAt',r.created_at,
   'startsAt',r.starts_at,'endsAt',r.ends_at,'reason',r.reason,'actionReason',x.reason,
   'status',case when x.action='CANCEL' then 'cancelled' when x.action='STOP' then 'stopped'
     when r.id=live.id then 'live' when r.starts_at>now() then 'scheduled' else 'past' end)
   order by r.number desc),'[]') into items
  from (select * from launch_recovery.site_display_releases where cursor_no is null or number<cursor_no order by number desc limit 21) r
  left join launch_recovery.site_display_actions x on x.release_id=r.id;
  return jsonb_build_object('items',items-20,'more',jsonb_array_length(items)>20);
 end if;
 select * into source from launch_recovery.site_display_releases where id::text=p_data->>'releaseId';
 if not found then return '{"error":"DISPLAY_RELEASE_NOT_FOUND","status":404}';end if;
 old_doc:=coalesce(live.document,launch_recovery.site_display_default());
 select jsonb_object_agg(key,value) into home_fields from jsonb_each(source.document) where key=any(keys);
 candidate:=(old_doc-keys)||home_fields;
 if not launch_recovery.site_display_document_valid(candidate) then return '{"error":"INVALID_DISPLAY_DOCUMENT","status":400}';end if;
 -- Keep a separately edited draft intact. Otherwise sync its home fields without publishing unrelated edits.
 pending:=d.document;
 if not exists(select 1 from unnest(keys) k where d.document->k is distinct from old_doc->k) then
  pending:=(d.document-keys)||home_fields;
 end if;
 token:=encode(sha256(convert_to(jsonb_build_array(source.id,live.id,d.revision,candidate)::text,'UTF8')),'hex');
 if p_action='historyPreview' then
  preview:=launch_recovery.site_display_projection(candidate,now(),0,'ALL',null);
  return jsonb_build_object('currentDisplay',launch_recovery.site_display_projection(old_doc,now(),0,'ALL',null)-'excluded',
   'nextDisplay',(select launch_recovery.site_display_projection(r.document,r.starts_at,0,'ALL',null)-'excluded'
    from launch_recovery.site_display_releases r where r.starts_at>now()
    and not exists(select 1 from launch_recovery.site_display_actions where release_id=r.id)
    order by r.starts_at,r.number desc limit 1),
   'display',preview-'excluded','excludedCount',jsonb_array_length(coalesce(preview->'excluded','[]')),
   'token',token,'revision',d.revision::text,'separateDraft',exists(select 1 from unnest(keys) k where pending->k is distinct from candidate->k),
   'endsAt',live.ends_at,'nextAt',(select min(starts_at) from launch_recovery.site_display_releases r where starts_at>now()
    and not exists(select 1 from launch_recovery.site_display_actions where release_id=r.id)));
 end if;
 if token is distinct from p_data->>'token' or d.revision::text is distinct from p_data->>'revision'
 then return '{"error":"DISPLAY_CONFLICT","status":409}';end if;
 msg:=format('홈 배치 #%s 복원 · %s',source.number,trim(p_data->>'reason'));
 update launch_recovery.site_display_draft set revision=revision+1,document=pending,updated_by=p_user,updated_at=now() where singleton;
 insert into launch_recovery.site_display_releases(id,number,document,draft_revision,starts_at,ends_at,actor_id,reason)
 select new_id,coalesce(max(number),0)+1,candidate,d.revision+1,now(),live.ends_at,p_user,msg from launch_recovery.site_display_releases;
 insert into launch_recovery.site_display_audit(actor_id,action,reason,draft_revision,release_id)
 values(p_user,'restoreHome',msg,d.revision+1,new_id);
 insert into launch_recovery.site_display_receipts(actor_id,request_id,action,fingerprint,result)
 values(p_user,rid,p_action,fingerprint,jsonb_build_object('source',source.id,'release',new_id));
 return launch_recovery.site_display_admin_state()||'{"saved":true}'::jsonb;
end $$;
revoke all on function public.admin_home_history(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.admin_home_history(uuid,text,jsonb) to service_role;
insert into authoring.migrations(version) values('launch-067') on conflict do nothing;
commit;
