begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-095') then
  raise exception 'Reviewed launch-095 required';
 end if;
end $$;

-- Translate an immutable submission into the fields still to be applied.
-- NULL indicates a conflict. An empty object means the target is already present.
create or replace function authoring.work_review_patch(q authoring.publication_changes,snap jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
 fields constant text[]:=array['title','description','genre','tags','rating','ai_usage_type'];
 data jsonb:=q.arguments->'data';
 original jsonb:=q.baseline-'draft';
 proposed jsonb:=q.candidate->'after';
 exact_match jsonb:=case when snap=original then data end;
 patch jsonb:='{}';
 field text; confirmation text;
 before_value jsonb; requested_value jsonb; current_value jsonb;
begin
 if q.kind is distinct from 'work' or q.arguments->>'action' is distinct from 'update' or
    jsonb_typeof(data) is distinct from 'object' or
    snap#>>'{work,id}' is distinct from q.work_id::text or
    original#>>'{work,id}' is distinct from q.work_id::text or
    proposed#>>'{work,id}' is distinct from q.work_id::text or
    snap#>>'{work,author_id}' is null or
    snap#>>'{work,author_id}' is distinct from original#>>'{work,author_id}' or
    snap#>>'{state,work_id}' is distinct from q.work_id::text or
    snap#>>'{state,author_id}' is distinct from snap#>>'{work,author_id}' or
    snap#>>'{state,moderation_state}' is distinct from 'CLEAR' or
    snap#>'{state,trashed_at}' is distinct from 'null'::jsonb or
    coalesce(snap#>>'{state,version}','') !~ '^[1-9][0-9]{0,17}$' then
  return null;
 end if;

 -- Visibility writes can cancel scheduled episodes, even if the visibility
 -- label is unchanged. Serial-state writes can also change status/completion.
 -- Preserve the original full comparison for every such effect or unknown field.
 if (data-(fields||array['version','serial_state']))<>'{}'
    or ((original->'work')-(fields||array['updated_at'])) is distinct from
       ((proposed->'work')-(fields||array['updated_at']))
    or ((original->'state')-array['version','updated_at','rating_confirmed','ai_confirmed']) is distinct from
       ((proposed->'state')-array['version','updated_at','rating_confirmed','ai_confirmed'])
    or (original-array['work','state']) is distinct from (proposed-array['work','state']) then
  return exact_match;
 end if;

 foreach field in array fields loop
  if not ((original->'work') ? field and (proposed->'work') ? field and (snap->'work') ? field) then
   return exact_match;
  end if;
  before_value:=original->'work'->field;
  requested_value:=proposed->'work'->field;
  current_value:=snap->'work'->field;
  confirmation:=case field when 'rating' then 'rating_confirmed' when 'ai_usage_type' then 'ai_confirmed' end;
  if confirmation is not null then
   if not ((original->'state') ? confirmation and (proposed->'state') ? confirmation and (snap->'state') ? confirmation) then
    return exact_match;
   end if;
   before_value:=jsonb_build_array(before_value,original->'state'->confirmation);
   requested_value:=jsonb_build_array(requested_value,proposed->'state'->confirmation);
   current_value:=jsonb_build_array(current_value,snap->'state'->confirmation);
  end if;
  if before_value=requested_value then continue;end if;
  if not (data ? field) then return exact_match;end if;
  if current_value=requested_value then continue;end if;
  if current_value is distinct from before_value then return null;end if;
  patch:=patch||jsonb_build_object(field,proposed->'work'->field);
 end loop;
 if patch='{}' then return patch;end if;
 return patch||jsonb_build_object('version',snap#>>'{state,version}');
end $$;
revoke all on function authoring.work_review_patch(authoring.publication_changes,jsonb)
 from public,anon,authenticated,service_role;

-- Queue, detail and the locked decision use the same conflict rule. The latter
-- passes the reduced input through the canonical owner checks and work CAS.
do $patch$
declare spec record; definition text;
begin
 for spec in select * from (values
 ('authoring.review_baseline_changed(authoring.publication_changes,jsonb)',
  $find$if q.kind='file' and q.arguments->>'action'='commit' then$find$,
  $new$if q.kind='work' and q.arguments->>'action'='update' then
   return authoring.work_review_patch(q,snap) is null;
  end if;
  if q.kind='file' and q.arguments->>'action'='commit' then$new$),
 ('public.admin_publication_changes(uuid,text,jsonb)',
  $find$if authoring.review_baseline_changed(q,authoring.change_baseline(q.work_id)) then$find$,
  $new$if q.kind='work' and q.arguments->>'action'='update' then
   declare patch jsonb:=authoring.work_review_patch(q,authoring.change_baseline(q.work_id));
   begin
    if patch is null then return jsonb_build_object('error','REVIEW_BASELINE_CHANGED','status',409);end if;
    q.arguments:=jsonb_set(q.arguments,'{data}',patch);
   end;
  elsif authoring.review_baseline_changed(q,authoring.change_baseline(q.work_id)) then$new$),
 ('public.admin_publication_changes(uuid,text,jsonb)',
  $find$result:=authoring.apply_change(q.kind,q.user_id,q.work_id,q.arguments);$find$,
  $new$if q.kind='work' and q.arguments->>'action'='update' and q.arguments->'data'='{}' then
   result:=authoring.apply_change(q.kind,q.user_id,q.work_id,q.arguments||jsonb_build_object('action','get'));
   if not (result ? 'error') then result:=jsonb_build_object('work',result->'work','alreadyApplied',true);end if;
  else
   result:=authoring.apply_change(q.kind,q.user_id,q.work_id,q.arguments);
  end if;$new$)
 ) as patches(signature,needle,replacement)
 loop
  definition:=replace(pg_get_functiondef(spec.signature::regprocedure),E'\r\n',E'\n');
  spec.needle:=replace(spec.needle,E'\r\n',E'\n');
  spec.replacement:=replace(spec.replacement,E'\r\n',E'\n');
  if strpos(definition,spec.replacement)>0 then continue;end if;
  if length(definition)-length(replace(definition,spec.needle,''))<>length(spec.needle) then
   raise exception 'Unexpected metadata review contract % at %',spec.signature,left(spec.needle,55);
  end if;
  execute replace(definition,spec.needle,spec.replacement);
 end loop;
end $patch$;
insert into authoring.migrations(version) values('launch-096') on conflict do nothing;
notify pgrst,'reload schema';
commit;
