-- Allow AGE_19 (19+) works to publish and run scheduled publishes once Stage 38 (authoring-035) adult self-attestation is installed.
-- Uses surgical pg_get_functiondef patching (same pattern as authoring-028) to preserve all existing ownership, moderation,
-- metadata, lock-order, idempotency, SECURITY DEFINER, and explicit grant contracts.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='authoring-035')
  or to_regprocedure('authoring.review_original_publications(uuid,text,bigint,uuid,bigint,jsonb,uuid)') is null
  or to_regprocedure('public.run_creator_schedules_v18(integer)') is null
  or to_regprocedure('public.run_creator_schedules(integer)') is null then
  raise exception 'Reviewed authoring-035 and publication/schedule function prerequisites required for authoring-039';
 end if;
end $$;

do $$
declare
 fn regprocedure;
 definition text;
 matches integer;
 patched_matches integer;
 old_fragment text := $old$w.rating not in ('ALL','AGE_15')$old$;
 new_fragment text := $new$w.rating not in ('ALL','AGE_15','AGE_19')$new$;
begin
 foreach fn in array array[
  'authoring.review_original_publications(uuid,text,bigint,uuid,bigint,jsonb,uuid)'::regprocedure,
  'public.run_creator_schedules_v18(integer)'::regprocedure,
  'public.run_creator_schedules(integer)'::regprocedure
 ] loop
  definition := pg_get_functiondef(fn);
  matches := (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment);
  patched_matches := (length(definition) - length(replace(definition, new_fragment, ''))) / length(new_fragment);
  if matches = 1 and patched_matches = 0 then
   execute replace(definition, old_fragment, new_fragment);
  elsif matches <> 0 or patched_matches <> 1 then
   raise exception 'Unexpected rating gate definition in %; review before applying authoring-039', fn;
  end if;
 end loop;
end $$;

revoke all on function authoring.review_original_publications(uuid,text,bigint,uuid,bigint,jsonb,uuid)
 from public,anon,authenticated,service_role;
revoke all on function public.run_creator_schedules_v18(integer)
 from public,anon,authenticated;
grant execute on function public.run_creator_schedules_v18(integer)
 to service_role;
revoke all on function public.run_creator_schedules(integer)
 from public,anon,authenticated;
grant execute on function public.run_creator_schedules(integer)
 to service_role;

insert into authoring.migrations(version) values('authoring-039') on conflict do nothing;
notify pgrst,'reload schema';
commit;
