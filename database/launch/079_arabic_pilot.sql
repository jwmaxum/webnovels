-- Apply after 033 and, where installed, 035. Keep budgets, consent and RPC ACLs.
begin;
set local lock_timeout='5s';
do $migration$
declare
  fn regprocedure;
  definition text;
  old_list constant text := $list$('en','ja','zh-Hans')$list$;
  new_list constant text := $list$('en','ja','zh-Hans','ar')$list$;
begin
  if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true' then
    raise exception 'Reviewed migration required';
  end if;
  alter table authoring.novel_translation_jobs
    drop constraint novel_translation_jobs_locale_check,
    add constraint novel_translation_jobs_locale_check check(locale in ('en','ja','zh-Hans','ar'));
  perform 'public.novel_translation_author(uuid,text,bigint,bigint,text,jsonb)'::regprocedure;
  for fn in select oid::regprocedure from pg_proc
    where pronamespace='public'::regnamespace and proname in ('novel_translation_author','stage48_novel_translation_author')
  loop
    definition := pg_get_functiondef(fn);
    if strpos(definition,old_list)>0 then
      execute replace(definition,old_list,new_list);
    elsif strpos(definition,new_list)=0 then
      raise exception 'Unexpected locale guard in %',fn;
    end if;
    if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
      or not has_function_privilege('service_role',fn,'execute') then
      raise exception 'Unexpected translation privileges';
    end if;
  end loop;
end $migration$;
commit;
