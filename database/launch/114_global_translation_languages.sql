-- GT-01. Extend the reviewed device-only pilot without enabling a provider or changing quotas.
begin;
set local lock_timeout='5s';
do $migration$
declare
  fn regprocedure;
  src text;
  original text;
  targets constant text := $a$('en','ja','zh-Hans','ar')$a$;
  sources constant text := $a$('ko','en','ja','zh-Hans','ar')$a$;
  supported constant text := $a$('ko','en','ja','zh-Hans','ar','es','id')$a$;
begin
  if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true' then
    raise exception 'Reviewed migration required';
  end if;
  perform 'public.novel_translation_author(uuid,text,bigint,bigint,text,jsonb)'::regprocedure;
  perform 'public.device_terms(uuid,bigint,text,jsonb)'::regprocedure;
  perform 'public.author_translation_review(uuid,bigint,boolean,jsonb)'::regprocedure;
  alter table authoring.novel_translation_jobs drop constraint novel_translation_jobs_locale_check,
    add constraint novel_translation_jobs_locale_check check(locale in ('ko','en','ja','zh-Hans','ar','es','id'));
  alter table authoring.work_languages drop constraint work_languages_source_locale_check,
    add constraint work_languages_source_locale_check check(source_locale in ('ko','en','ja','zh-Hans','ar','es','id'));

  -- Preserve the optional stage 48 contract, ownership checks, pinned versions and grants.
  for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
      and proname in ('novel_translation_author','stage48_novel_translation_author','device_terms','author_translation_review')
  loop
    original:=pg_get_functiondef(fn);
    src:=replace(replace(original,targets,supported),sources,supported);
    if strpos(src,supported)=0 then raise exception 'Unexpected locale guard in %',fn; end if;
    if strpos(src,'p_locale not in '||supported)>0 then
      src:=replace(src,'p_locale not in '||supported,
        'p_locale not in '||supported||' or p_locale=authoring.source_language(p_work)');
      if strpos(original,'p_locale=authoring.source_language(p_work)')>0 then src:=original;end if;
    elsif strpos(src,'author_translation_review')=0 then
      raise exception 'Unexpected target guard in %',fn;
    end if;
    if original<>src then execute src; end if;
    if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
       or not has_function_privilege('service_role',fn,'execute') then
      raise exception 'Unexpected translation privileges';
    end if;
  end loop;
  fn:='authoring.pilot_progress(boolean)'::regprocedure;
  src:=pg_get_functiondef(fn);
  if strpos(src,'l.lang<>authoring.source_language(w.id)')=0 then
    src:=replace(src,$a$array['en','ja','zh-Hans','ar']$a$,$a$array['ko','en','ja','zh-Hans','ar','es','id']$a$);
    src:=replace(src,$a$where p.selected and w.content_type='NOVEL'$a$,
      $a$where p.selected and w.content_type='NOVEL' and l.lang<>authoring.source_language(w.id)$a$);
    if strpos(src,'l.lang<>authoring.source_language(w.id)')=0 or strpos(src,$a$'es','id'$a$)=0 then
      raise exception 'Unexpected translation report';
    end if;
    execute src;
  end if;
end $migration$;

-- Keep the Korean default only for legacy pilot works without a declared language.
create or replace function authoring.source_language(wid bigint) returns text
language plpgsql stable set search_path='' as $$
declare reviewed text;
begin
 -- The optional localized metadata catalog is not installed on every deployment.
 if to_regclass('authoring.reader_work_translations') is not null then
  execute 'select min(t.source_locale) from authoring.reader_work_translations t join public.works w on w.id=t.work_id
   where w.id=$1 and t.source_title=w.title and t.source_description is not distinct from w.description
   and t.approved_at<=now() having count(distinct t.source_locale)=1' into reviewed using wid;
 end if;
 return coalesce(reviewed,(select source_locale from authoring.work_languages where work_id=wid),
    case when exists(select from authoring.novel_translation_works where work_id=wid and selected) then 'ko' end);
end
$$;
revoke all on function authoring.source_language(bigint) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
