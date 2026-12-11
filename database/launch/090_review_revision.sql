begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-089')
 or not exists(select from authoring.migrations where version='launch-063') then
  raise exception 'Reviewed launch-063 and launch-089 required';end if;
end $$;

-- Read the current head, never a later private revision of the submitted draft.
-- Keep the submitted baseline immutable for approval checks and audit.
create or replace function authoring.review_context(q authoring.publication_changes)
returns jsonb language plpgsql stable set search_path='' as $$
declare snap jsonb:=authoring.change_baseline(q.work_id); live jsonb; dist jsonb;
 changed boolean:=snap is distinct from (q.baseline-'draft');
begin
 if q.kind='publication' then
  select jsonb_build_object('title',v.title,'content',v.content,'contentDocument',v.content_document,
    'webtoon',v.webtoon,'authorComment',v.author_comment)
  into live from public.episodes e join authoring.publication_heads h on h.episode_id=e.id
  join authoring.publication_versions v on v.id=h.version_id and v.episode_id=e.id and v.work_id=e.work_id
  where e.work_id=q.work_id and e.id::text=q.candidate#>>'{draft,episodeId}';
  changed:=changed or live is null or not exists(select from authoring.drafts d where d.work_id=q.work_id
   and d.id::text=q.arguments->>'draft' and d.current_revision::text=q.arguments#>>'{data,revision}');
 elsif q.kind='distribution' then
  dist:=authoring.creator_distribution_json(q.work_id);
  changed:=changed or dist->>'version' is distinct from q.arguments#>>'{data,version}';
 end if;
 return jsonb_build_object(
  'current',jsonb_build_object(
   'work',(select jsonb_object_agg(key,value) from jsonb_each(snap->'work') where key in
    ('title','description','rating','ai_usage_type','genre','tags','content_type')),
   'state',(select jsonb_object_agg(key,value) from jsonb_each(snap->'state') where key in
    ('visibility','serial_state','moderation_state','trashed_at','cover_file_id')),
   'episodes',coalesce((select jsonb_agg(jsonb_build_object('id',e->>'id','episode_number',e->'episode_number','title',e->>'title','status',e->>'status'))
    from jsonb_array_elements(snap->'episodes') e where e->>'id'=q.arguments#>>'{data,episodeId}'),'[]'::jsonb),
   'draft',live,'distribution',dist),
  'currentPanels',authoring.webtoon_panels_json(live->'webtoon'),
  'baselineChanged',changed,
  'resolved',(select decision from authoring.effective_review_decisions where change_id=q.id));
end $$;

-- Only original, editable fields are returned to the owner. Never restore an
-- old version token, confirmation, object path or unrelated manuscript data.
create or replace function authoring.review_retry_fields(q authoring.publication_changes)
returns jsonb language plpgsql stable set search_path='' as $$
declare op text:=q.arguments->>'action'; data jsonb:=q.arguments->'data'; fields jsonb;
begin
 if exists(select from authoring.publication_changes n where n.user_id=q.user_id and n.work_id=q.work_id
  and n.arguments->>'reviewOf'=q.id::text) then return null;end if;
 if q.kind='work' and op='update' then
  select jsonb_object_agg(key,value) into fields from jsonb_each(data)
   where key in ('title','description','genre','tags','rating','ai_usage_type','serial_state','visibility')
   and (case when key in ('visibility','serial_state') then q.baseline->'state' else q.baseline->'work' end)->key
       is distinct from (case when key in ('visibility','serial_state') then q.candidate#>'{after,state}' else q.candidate#>'{after,work}' end)->key;
 elsif q.kind='work' and op in ('trash','restore') then fields:='{}';
 elsif q.kind='operation' and op='serial-state' then
  fields:=jsonb_build_object('serialState',data->>'serialState','schedulePolicy',data->>'schedulePolicy');
 elsif q.kind='operation' and op in ('withdraw','restore-episode') then
  fields:=jsonb_build_object('episodeId',data->>'episodeId');
 elsif q.kind='distribution' and op='update' then
  fields:=jsonb_build_object('mode',data->>'mode','externalLinks',data->'externalLinks');
 elsif q.kind='publication' and op='publish' then
  select jsonb_build_object('draftId',d.id,'revision',data->>'revision','newer',d.current_revision::text<>data->>'revision')
  into fields from authoring.drafts d where d.work_id=q.work_id and d.id::text=q.arguments->>'draft'
   and d.lifecycle='ACTIVE' and d.episode_id::text=q.candidate#>>'{draft,episodeId}';
 elsif q.kind='file' and op='commit' then
  select jsonb_build_object('fileId',j.file_id,'filename',j.payload->>'filename') into fields
  from authoring.file_jobs j where j.user_id=q.user_id and j.work_id=q.work_id and j.kind='COVER'
   and j.id::text=q.arguments->>'id' and j.state='PREPARED' and j.derivative_id::text=q.candidate#>>'{after,state,cover_file_id}';
 end if;
 if fields is null then return null;end if;
 return jsonb_build_object('action',op,'fields',fields);
end $$;
revoke all on function authoring.review_context(authoring.publication_changes),
 authoring.review_retry_fields(authoring.publication_changes) from public,anon,authenticated,service_role;
create unique index if not exists publication_review_retry_once on authoring.publication_changes
 (user_id,work_id,(arguments->>'reviewOf')) where arguments ? 'reviewOf';

-- Preserve the installed authorization, rehearsal, feature and audit guards.
-- The explicit parent distinguishes an intentional resubmission from a retry
-- after a lost response. All new candidates still run the original validation.
do $patch$
declare def text; prev text; repl text; spec record;
begin
 for spec in select * from (values
 ('public.admin_publication_changes(uuid,text,jsonb)',
  $find$to_jsonb(q)||jsonb_build_object('beforePanels'$find$,
  $new$to_jsonb(q)||authoring.review_context(q)||jsonb_build_object('beforePanels'$new$),
 ('public.admin_publication_changes(uuid,text,jsonb)',
  $find$if coalesce(p_data->>'side','') not in ('before','after') then$find$,
  $new$if p_data->>'side'='current' then
    q.baseline:=authoring.review_context(q)->'current';
    p_data:=jsonb_set(p_data,'{side}','"before"');
   end if;
   if coalesce(p_data->>'side','') not in ('before','after') then$new$),
 ('authoring.first_registration_original_works(uuid,text,bigint,jsonb,uuid,text,bigint)',
  $find$'decision',dd.decision,'reason',dd.reason,'createdAt',c.created_at$find$,
  $new$'decision',dd.decision,'reason',dd.reason,'createdAt',c.created_at,'reviewOf',c.arguments->>'reviewOf',
    'retry',case when dd.decision='REJECT' then authoring.review_retry_fields(c) end$new$),
 ('authoring.review_original_files(uuid,text,bigint,uuid,jsonb)',
  $find$fj.state='COMMITTED' and (fj.file_id=af.id or fj.derivative_id=af.id)$find$,
  $new$(fj.state='COMMITTED' and (fj.file_id=af.id or fj.derivative_id=af.id))
    or (fj.state='PREPARED' and fj.kind='COVER' and fj.work_id=p_work_id and fj.user_id=p_user_id
     and fj.file_id=af.id and af.purpose='COVER_ORIGINAL' and exists(
      select from authoring.publication_changes c join authoring.publication_change_decisions verdict on verdict.change_id=c.id
      where c.work_id=fj.work_id and c.user_id=fj.user_id and c.kind='file' and c.arguments->>'action'='commit'
       and c.arguments->>'id'=fj.id::text and c.candidate#>>'{after,state,cover_file_id}'=fj.derivative_id::text
       and verdict.decision='REJECT'))$new$),
 ('authoring.review_change(text,uuid,bigint,jsonb,boolean)',
  $find$return authoring.review_before_purge(k,u,w,args,needs_review);$find$,
  $new$if args->'data' ? 'reviewOf' then
   if needs_review is not true or k not in ('work','operation','distribution')
    or not exists(select from authoring.publication_changes c
     join authoring.publication_change_decisions d on d.change_id=c.id and d.decision='REJECT'
     where c.id::text=args#>>'{data,reviewOf}' and c.user_id=u and c.work_id=w and c.kind=k
       and c.arguments->>'action'=args->>'action'
       and (args->>'action' not in ('withdraw','restore-episode') or c.arguments#>>'{data,episodeId}'=args#>>'{data,episodeId}'))
   then return '{"error":"CHANGE_NOT_FOUND","status":404}'::jsonb;end if;
   args:=(args#-'{data,reviewOf}')||jsonb_build_object('reviewOf',args#>>'{data,reviewOf}');
   if exists(select from authoring.publication_changes c where c.user_id=u and c.work_id=w
    and c.arguments->>'reviewOf'=args->>'reviewOf' and c.arguments<>args)
   then return '{"error":"REVIEW_ALREADY_RESUBMITTED","status":409}'::jsonb;end if;
  end if;
  return authoring.review_before_purge(k,u,w,args,needs_review);$new$)
 ) as patches(signature,needle,replacement)
 loop
  def:=pg_get_functiondef(spec.signature::regprocedure);prev:=spec.needle;repl:=spec.replacement;
  if strpos(def,repl)>0 then continue;end if;
  if (length(def)-length(replace(def,prev,'')))<>length(prev) then raise exception 'Unexpected review contract %',spec.signature;end if;
  execute replace(def,prev,repl);
 end loop;
end $patch$;
insert into authoring.migrations(version) values('launch-090') on conflict do nothing;
notify pgrst,'reload schema';
commit;
