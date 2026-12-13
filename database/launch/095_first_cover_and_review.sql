begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-091') then
  raise exception 'Reviewed launch-091 required';
 end if;
end $$;

-- Imported custom covers may predate the managed file store.
create or replace function authoring.has_registered_cover(file_id uuid,image_url text)
returns boolean language sql immutable set search_path='' as $$
 select file_id is not null or (nullif(btrim(image_url),'') is not null and
  split_part(split_part(btrim(image_url),'?',1),'#',1) <> '/images/cover-placeholder.png')
$$;
revoke all on function authoring.has_registered_cover(uuid,text) from public,anon,authenticated,service_role;

-- A cover approval only updates the active cover pointer and bumps the current
-- work version. All other decisions retain the full original baseline check.
create or replace function authoring.review_baseline_changed(q authoring.publication_changes,snap jsonb)
returns boolean language plpgsql stable set search_path='' as $$
begin
 if q.kind='file' and q.arguments->>'action'='commit' then
  return not coalesce(
   snap#>>'{work,id}'=q.work_id::text and q.baseline#>>'{work,id}'=q.work_id::text
   and snap#>>'{work,author_id}'=q.baseline#>>'{work,author_id}'
   and snap#>>'{state,moderation_state}'='CLEAR' and snap#>>'{state,trashed_at}' is null
   and (snap->'state') ? 'cover_file_id' and (q.baseline->'state') ? 'cover_file_id'
   and (snap->'work') ? 'cover_image' and (q.baseline->'work') ? 'cover_image'
   and snap#>'{state,cover_file_id}' is not distinct from q.baseline#>'{state,cover_file_id}'
   and snap#>'{work,cover_image}' is not distinct from q.baseline#>'{work,cover_image}'
   and exists(select from authoring.file_jobs j where j.user_id=q.user_id and j.work_id=q.work_id
    and j.id::text=q.arguments->>'id' and j.kind='COVER' and j.state='PREPARED'
    and j.derivative_id::text=q.candidate#>>'{after,state,cover_file_id}'),false);
 end if;
 return snap is distinct from (q.baseline-'draft');
end $$;
revoke all on function authoring.review_baseline_changed(authoring.publication_changes,jsonb)
 from public,anon,authenticated,service_role;

-- Preserve extensions installed after the original authoring RPCs.
do $patch$
declare spec record; definition text;
begin
 for spec in select * from (values
 ('authoring.creator_work_json(bigint)',
  $find$'cover_image',w.cover_image$find$,
  $new$'cover_image',w.cover_image,'hasRegisteredCover',authoring.has_registered_cover(s.cover_file_id,w.cover_image)$new$),
 ('authoring.review_change(text,uuid,bigint,jsonb,boolean)',
  $find$needs_review:=exists(select 1 from authoring.publication_history where work_id=w)
   and (k<>'file' or exists(select 1 from authoring.file_jobs where user_id=u and work_id=w
        and id=(args->>'id')::uuid and kind='COVER' and state<>'COMMITTED'));$find$,
  $new$if k='file' then
   needs_review:=exists(select from authoring.file_jobs j
     join public.works item on item.id=j.work_id join authoring.work_state s on s.work_id=item.id
     where j.user_id=u and j.work_id=w and j.id=(args->>'id')::uuid and j.kind='COVER' and j.state<>'COMMITTED'
      and (authoring.has_registered_cover(s.cover_file_id,item.cover_image) or exists(
       select from authoring.publication_changes c where c.user_id=u and c.work_id=w and c.kind='file'
       and c.arguments->>'action'='commit' and c.arguments->>'id'=args->>'id')));
  else
   needs_review:=exists(select from authoring.publication_history where work_id=w);
  end if;$new$),
 ('authoring.review_change(text,uuid,bigint,jsonb,boolean)',
  $find$if needs_review is not true or k not in$find$,
  $new$if (needs_review is not true and k<>'file') or k not in$new$),
 ('authoring.review_context(authoring.publication_changes)',
  $find$changed boolean:=snap is distinct from (q.baseline-'draft')$find$,
  $new$changed boolean:=authoring.review_baseline_changed(q,snap)$new$),
 ('public.admin_review_queue(uuid,bigint,boolean,integer)',
  $find$b.snapshot is distinct from (c.baseline-'draft')$find$,
  $new$authoring.review_baseline_changed(c,b.snapshot)$new$),
 ('public.admin_publication_changes(uuid,text,jsonb)',
  $find$authoring.change_baseline(q.work_id) is distinct from (q.baseline-'draft')$find$,
  $new$authoring.review_baseline_changed(q,authoring.change_baseline(q.work_id))$new$),
 ('public.admin_publication_changes(uuid,text,jsonb)',
  $find$result:=authoring.apply_change(q.kind,q.user_id,q.work_id,q.arguments);$find$,
  $new$if q.kind='file' and q.arguments->>'action'='commit' then
   perform set_config('webnovels.approved_cover_job',q.arguments->>'id',true);
  end if;
  result:=authoring.apply_change(q.kind,q.user_id,q.work_id,q.arguments);
  if q.kind='file' and q.arguments->>'action'='commit' then
   perform set_config('webnovels.approved_cover_job','',true);
  end if;$new$),
 ('authoring.review_original_files(uuid,text,bigint,uuid,jsonb)',
  $find$if j.payload->>'version' is distinct from s.version::text then$find$,
  $new$if j.payload->>'version' is distinct from s.version::text and
   (current_setting('webnovels.review_change_applying',true) is distinct from 'true' or
    current_setting('webnovels.approved_cover_job',true) is distinct from j.id::text) then$new$)
 ) as patches(signature,needle,replacement)
 loop
  definition:=replace(pg_get_functiondef(spec.signature::regprocedure),E'\r\n',E'\n');
  spec.needle:=replace(spec.needle,E'\r\n',E'\n');
  spec.replacement:=replace(spec.replacement,E'\r\n',E'\n');
  if strpos(definition,spec.replacement)>0 then continue;end if;
  if length(definition)-length(replace(definition,spec.needle,''))<>length(spec.needle) then
   raise exception 'Unexpected cover review contract % at %',spec.signature,left(spec.needle,55);
  end if;
  execute replace(definition,spec.needle,spec.replacement);
 end loop;
end $patch$;
insert into authoring.migrations(version) values('launch-095') on conflict do nothing;
notify pgrst,'reload schema';
commit;
