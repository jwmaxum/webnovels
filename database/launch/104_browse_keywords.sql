begin;
set local lock_timeout='5s';

-- Keep authors' labels intact. A crossover can belong to more than one shelf.
create or replace function authoring.browse_genres(label text)
returns text[] language sql immutable strict set search_path=pg_catalog as $$
 select case
  when g=any(array['romance','로맨스','ロマンス','言情','رومانسية']) then array['romance']
  when g=any(array['romancefantasy','romanticfantasy','로맨스판타지','로판']) then array['romance','fantasy']
  when g=any(array['fantasy','판타지','ファンタジー','奇幻','فانتازيا','현대판타지','현판','modernfantasy','sf','scifi','sciencefiction']) then array['fantasy']
  when g=any(array['sliceoflife','일상','일상물','日常','الحياةاليومية','힐링','healing']) then array['slice of life']
  when g=any(array['adventure','모험','冒険','冒险','مغامرة','무협','무협지','martialarts','액션','action']) then array['adventure']
  when g=any(array['mystery','미스터리','미스테리','추리','ミステリー','悬疑','غموض']) then array['mystery']
  when g=any(array['horror','호러','공포','ホラー','恐怖','رعب']) then array['horror']
  else array[]::text[] end
 from (select translate(lower(normalize(btrim(label),NFKC)), ' -_', '') g) normalized
$$;

create or replace function authoring.browse_genre_matches(label text, wanted text)
returns boolean language sql immutable strict set search_path=pg_catalog as $$
 select label=wanted or (wanted in ('로맨스','판타지','일상','모험','미스터리','호러')
    and authoring.browse_genres(label) && authoring.browse_genres(wanted))
$$;

create or replace function authoring.browse_keyword(item jsonb, query_text text)
returns boolean language sql immutable strict set search_path=pg_catalog as $$
 with labels as (
  select btrim(label) label from jsonb_array_elements_text(
    (case when jsonb_typeof(item->'tags')='array' then item->'tags' else jsonb_build_array(item->'tags') end) ||
    (case when jsonb_typeof(item->'genre')='array' then item->'genre' else jsonb_build_array(item->'genre') end)
  ) label
 ), needle as (
  select lower(btrim(ltrim(normalize(query_text,NFKC),'#'))) term
 )
 select exists(select 1 from labels cross join needle where term<>'' and (
    strpos(lower(normalize(label,NFKC)),term)>0
    or strpos(replace(authoring.stage16_tag(label),'-',' '),replace(term,'-',' '))>0
    or authoring.stage16_tag(label)=authoring.stage16_tag(term)
    or authoring.browse_genres(label) && authoring.browse_genres(term)))
$$;
revoke all on function authoring.browse_genres(text), authoring.browse_genre_matches(text,text),
 authoring.browse_keyword(jsonb,text) from public,anon,authenticated,service_role;

-- Change predicates before pagination in every catalog generation, keeping the
-- installed visibility, adult, localization, cursor and EXECUTE rules in place.
do $migration$
declare
 spec record;
 routine regprocedure;
 definition text;
begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or to_regprocedure('public.stage18_catalog(text,jsonb)') is null then
  raise exception 'Reviewed catalog required';
 end if;
 for spec in select * from (values
  ('public.stage16_catalog(text,jsonb)','c.item','c.item->>''title'' ilike v_pattern','g=p_query->>''genre'''),
  ('public.stage18_catalog(text,jsonb)','c.item','c.item->>''title'' ilike v_pattern','g=p_query->>''genre'''),
  ('public.stage38_catalog(uuid,text,jsonb)','c.item','c.item->>''title'' ilike v_pattern','g=p_query->>''genre'''),
  ('public.reader_catalog_localized_search(text,jsonb,boolean)','c.item','exists(select 1 from unnest(array[c.item->>''title''','g=p_query->>''genre'''),
  ('public.stage43_discover_v2(uuid,jsonb)','b.item','b.title ilike v_pattern','g=v_genre')
 ) as catalogs(signature,row_expr,search_anchor,genre_anchor)
 loop
  routine:=to_regprocedure(spec.signature);
  if routine is null then continue; end if;
  definition:=pg_get_functiondef(routine);
  if strpos(definition,'/* browse-keyword */')>0 then continue; end if;
  if array_length(string_to_array(definition,spec.search_anchor),1)<>2
     or array_length(string_to_array(definition,spec.genre_anchor),1)<>2 then
    raise exception 'Unexpected catalog definition for %',routine;
  end if;
  definition:=replace(definition,spec.search_anchor,
    '/* browse-keyword */ authoring.browse_keyword('||spec.row_expr||',p_query->>''q'') or '||spec.search_anchor);
  definition:=replace(definition,spec.genre_anchor,
    'authoring.browse_genre_matches(g,'||substr(spec.genre_anchor,3)||')');
  execute definition;
 end loop;
end $migration$;
insert into authoring.migrations(version) values ('launch-104') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
