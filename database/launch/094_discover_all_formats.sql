begin;
set local lock_timeout='5s';
-- Extend only the format predicate in the deployed catalog functions. Their existing
-- release, audience, search, sort and keyset pagination requirements remain in force.
do $migration$
declare
 spec record;
 routine regprocedure;
 definition text;
begin
 if current_setting('webnovels.authoring_apply_verified', true) is distinct from 'true'
    or to_regprocedure('public.stage18_catalog(text,jsonb)') is null then
  raise exception 'Reviewed webtoon catalog required';
 end if;
 for spec in select * from (values
  ('public.stage18_catalog(text,jsonb)', 'coalesce(p_query->>''type'',''NOVEL'')', 'c.item->>''content_type''=coalesce(p_query->>''type'',''NOVEL'')'),
  ('public.stage38_catalog(uuid,text,jsonb)', 'coalesce(p_query->>''type'',''NOVEL'')', 'c.item->>''content_type''=coalesce(p_query->>''type'',''NOVEL'')'),
  ('public.reader_catalog_localized_search(text,jsonb,boolean)', 'coalesce(p_query->>''type'','''')', 'c.item->>''content_type''=p_query->>''type'''),
  ('public.stage43_discover_v2(uuid,jsonb)', 'v_type', 'w.content_type=v_type')
 ) as formats(signature,format_expr,predicate)
 loop
  routine := to_regprocedure(spec.signature);
  if routine is null then continue; end if;
  definition := pg_get_functiondef(routine);
  if strpos(definition, '/* discover-all-formats */') > 0 then continue; end if;
  if strpos(definition, spec.format_expr || ' not in (''NOVEL'',''WEBTOON'')') = 0
     or strpos(definition, spec.predicate) = 0 then
   raise exception 'Unexpected catalog definition for %', routine;
  end if;
  definition := replace(definition, spec.format_expr || ' not in (''NOVEL'',''WEBTOON'')',
                                    spec.format_expr || ' not in (''ALL'',''NOVEL'',''WEBTOON'')');
  definition := replace(definition, spec.predicate,
    '(/* discover-all-formats */ ' || spec.format_expr || '=''ALL'' or ' || spec.predicate || ')');
  execute definition;
 end loop;
end $migration$;
insert into authoring.migrations(version) values ('launch-094') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
