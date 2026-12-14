begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-096') then
  raise exception 'Reviewed launch-096 required';
 end if;
end $$;

-- One analysis feeds the approval CAS, queue badge and field comparison.
-- A null patch blocks approval. Only a three-way conflict in a known field
-- has an explanation that can safely be presented as a metadata difference.
create or replace function authoring.analyze_work_review(q authoring.publication_changes,snap jsonb,
 explain_fields boolean, out patch jsonb, out conflict_fields jsonb)
returns record language plpgsql immutable set search_path='' as $$
declare
 fields constant text[]:=array['title','description','genre','tags','rating','ai_usage_type'];
 data jsonb:=q.arguments->'data';
 original jsonb:=q.baseline-'draft';
 proposed jsonb:=q.candidate->'after';
 exact_match jsonb:=case when snap=original then data end;
 edits jsonb:='{}';
 field text; confirmation text; names text[]; i int;
 before_values jsonb[]; requested_values jsonb[]; current_values jsonb[];
 has_third_value boolean;
begin
 conflict_fields:='[]';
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
    coalesce(snap#>>'{state,version}','') !~ '^[1-9][0-9]{0,17}$' then return;end if;
 if (data-(fields||array['version','serial_state']))<>'{}'
    or ((original->'work')-(fields||array['updated_at'])) is distinct from
       ((proposed->'work')-(fields||array['updated_at']))
    or ((original->'state')-array['version','updated_at','rating_confirmed','ai_confirmed']) is distinct from
       ((proposed->'state')-array['version','updated_at','rating_confirmed','ai_confirmed'])
    or (original-array['work','state']) is distinct from (proposed-array['work','state']) then
  patch:=exact_match;return;
 end if;

 foreach field in array fields loop
  confirmation:=case field when 'rating' then 'rating_confirmed' when 'ai_usage_type' then 'ai_confirmed' end;
  if not ((original->'work') ? field and (proposed->'work') ? field and (snap->'work') ? field)
     or (confirmation is not null and not ((original->'state') ? confirmation and
         (proposed->'state') ? confirmation and (snap->'state') ? confirmation)) then
   patch:=exact_match;conflict_fields:='[]';return;
  end if;
  names:=array[field];
  before_values:=array[original->'work'->field];
  requested_values:=array[proposed->'work'->field];
  current_values:=array[snap->'work'->field];
  if confirmation is not null then
   names:=array_append(names,confirmation);
   before_values:=array_append(before_values,original->'state'->confirmation);
   requested_values:=array_append(requested_values,proposed->'state'->confirmation);
   current_values:=array_append(current_values,snap->'state'->confirmation);
  end if;
  if before_values=requested_values then continue;end if;
  if not (data ? field) then patch:=exact_match;conflict_fields:='[]';return;end if;
  if current_values=requested_values then continue;end if;
  if current_values=before_values then
   edits:=edits||jsonb_build_object(field,requested_values[1]);
   continue;
  end if;
  if not explain_fields then return;end if;
  -- Rating/disclosure and its confirmation form one atomic field. Prefer
  -- actual third values. If the pair alone conflicts, report the remaining
  -- component whose current value differs from the request.
  select exists(select from generate_subscripts(names,1) n
    where current_values[n] not in (before_values[n],requested_values[n])) into has_third_value;
  for i in 1..cardinality(names) loop
   if current_values[i]<>requested_values[i] and (not has_third_value or current_values[i]<>before_values[i]) then
    conflict_fields:=conflict_fields||jsonb_build_array(jsonb_build_object(
     'field',names[i],'before',before_values[i],'current',current_values[i],'requested',requested_values[i]));
   end if;
  end loop;
 end loop;
 if conflict_fields='[]' then
  patch:=case when edits='{}' then edits else edits||jsonb_build_object('version',snap#>>'{state,version}') end;
 end if;
end $$;
revoke all on function authoring.analyze_work_review(authoring.publication_changes,jsonb,boolean)
 from public,anon,authenticated,service_role;

create or replace function authoring.work_review_patch(q authoring.publication_changes,snap jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select a.patch from authoring.analyze_work_review(q,snap,false) a
$$;
revoke all on function authoring.work_review_patch(authoring.publication_changes,jsonb)
 from public,anon,authenticated,service_role;

-- The public admin RPC already checks the reviewer's identity and permission.
-- Suppress field-level advice when the work owner cannot submit the operation.
do $patch$
declare spec record; definition text;
begin
 for spec in select * from (values
  ($find$changed boolean:=authoring.review_baseline_changed(q,snap);
begin$find$,
   $new$changed boolean; details jsonb:='[]';
 verdict text:=(select decision from authoring.effective_review_decisions where change_id=q.id);
begin
 if q.kind='work' and q.arguments->>'action'='update' and verdict is null then
  select a.patch is null,a.conflict_fields into changed,details from authoring.analyze_work_review(q,snap,true) a;
  if details<>'[]' and (
   ((snap#>>'{state,visibility}')='PUBLIC') is distinct from
    (snap#>>'{work,status}' in ('PUBLISHED','ONGOING','PAUSED','COMPLETED'))
   or not exists(select from public.authors a join auth.users u on u.id=a.auth_user_id
      where a.id::text=snap#>>'{work,author_id}' and a.auth_user_id=q.user_id and a.status::text='APPROVED'
      and u.email_confirmed_at is not null and u.is_anonymous is not true and to_jsonb(u)->>'deleted_at' is null
      and (u.banned_until is null or u.banned_until<=now()))
   or exists(select from public.readers where auth_user_id=q.user_id and status::text is distinct from 'ACTIVE')
   or exists(select from public.admin_users where auth_user_id=q.user_id and is_active is distinct from true)
  ) then details:='[]';end if;
 else
  changed:=authoring.review_baseline_changed(q,snap);
 end if;$new$),
  ($find$'resolved',(select decision from authoring.effective_review_decisions where change_id=q.id)$find$,
   $new$'resolved',verdict,'conflictFields',details$new$)
 ) as patches(needle,replacement)
 loop
  definition:=replace(pg_get_functiondef('authoring.review_context(authoring.publication_changes)'::regprocedure),E'\r\n',E'\n');
  spec.needle:=replace(spec.needle,E'\r\n',E'\n');
  spec.replacement:=replace(spec.replacement,E'\r\n',E'\n');
  if strpos(definition,spec.replacement)>0 then continue;end if;
  if length(definition)-length(replace(definition,spec.needle,''))<>length(spec.needle) then
   raise exception 'Unexpected metadata detail contract at %',left(spec.needle,50);
  end if;
  execute replace(definition,spec.needle,spec.replacement);
 end loop;
end $patch$;
insert into authoring.migrations(version) values('launch-097') on conflict do nothing;
notify pgrst,'reload schema';
commit;
