-- Add per-work reading state without exposing history on public or shelf requests.
begin;
set local lock_timeout='5s';
do $migration$
declare
 routine regprocedure:=to_regprocedure('public.reader_collection(uuid,bigint,bigint)');
 definition text;
 fragment text:=$history$
 -- work-reading-v1
 if p_user is not null and p_work is not null then
  with readable as (
   select e.episode_number n,p.progress,p.last_read_at
   from authoring.reader_progress p
   join public.episodes e on e.id=p.episode_id and e.work_id=p.work_id
   where p.user_id=p_user and p.work_id=p_work
     and authoring.stage49_can_read(p_user,p_work,p.episode_id)
  )
  select result || jsonb_build_object('reading',jsonb_build_object(
    'resume',(array_agg(n order by last_read_at desc nulls last,n desc))[1],
    'read',coalesce(jsonb_agg(n order by n) filter(where progress>=90),'[]'::jsonb)
  )) into result from readable;
 end if;
 return result;
$history$;
begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or routine is null or to_regprocedure('authoring.stage49_can_read(uuid,bigint,bigint)') is null
    or not exists(select from authoring.migrations where version='launch-071') then
   raise exception 'Reviewed reader collection and paid reading checks required';
 end if;
 definition:=pg_get_functiondef(routine);
 if strpos(definition,'-- work-reading-v1')=0 then
  if strpos(definition,'authoring.wallet_active_user(p_user)')=0
     or array_length(string_to_array(definition,'return result;'),1)<>2 then
    raise exception 'Unexpected reader collection definition';
  end if;
  execute replace(definition,'return result;',fragment);
 end if;
end $migration$;
revoke all on function public.reader_collection(uuid,bigint,bigint) from public,anon,authenticated;
grant execute on function public.reader_collection(uuid,bigint,bigint) to service_role;
insert into authoring.migrations(version) values ('launch-105') on conflict do nothing;
notify pgrst,'reload schema';
commit;
