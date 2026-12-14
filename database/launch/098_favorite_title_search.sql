begin;
set local lock_timeout = '5s';
do $$ begin
  if current_setting('webnovels.authoring_apply_verified', true) is distinct from 'true'
     or to_regprocedure('authoring.stage16_work_visible(bigint)') is null
     or to_regprocedure('authoring.stage18_work_visible(bigint)') is null then
    raise exception 'Reviewed reader catalog required';
  end if;
end $$;

create or replace function public.search_reader_favorites(
  p_user uuid, p_query text, p_locale text, p_offset integer, p_webtoon boolean
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  needle text := lower(normalize(btrim(p_query), NFKC));
  result jsonb;
  translation_rows text := 'select null::bigint work_id, null::text locale, null::text source_locale,
    null::text source_title, null::text source_description, null::text title where false';
begin
  if not exists (
    select from public.readers r join auth.users u on u.id = r.auth_user_id
    where u.id = p_user and r.status::text = 'ACTIVE' and u.email_confirmed_at is not null
      and u.is_anonymous is not true and (u.banned_until is null or u.banned_until <= now())
  ) then return '{"error":"READER_REQUIRED","status":403}'::jsonb; end if;
  if needle is null or char_length(btrim(p_query)) not between 1 and 100
     or needle = '' or p_query ~ '[[:cntrl:]]' or p_offset is null or p_offset < 0
     or (p_locale is not null and p_locale not in ('en','ja','zh-Hans')) then
    return '{"error":"INVALID_QUERY","status":400}'::jsonb;
  end if;
  -- Approved metadata is an independent rollout. Select one of two fixed relations;
  -- account, query, locale and paging values remain bound parameters in both cases.
  if p_locale is not null and to_regclass('authoring.reader_work_translations') is not null then
    translation_rows := 'select work_id, locale, source_locale, source_title, source_description, title
      from authoring.reader_work_translations where locale = $3 and approved_at <= now()';
  end if;
  execute format($search$
    with batch as (
      select w.id, w.title, t.locale, t.source_locale, t.title as translated_title
      from authoring.reader_favorites f join public.works w on w.id = f.work_id
      left join (%s) t on t.work_id = w.id
        and t.source_title = w.title and t.source_description is not distinct from w.description
      where f.user_id = $1 and (w.published_at is null or w.published_at <= now())
        and case when $5 then authoring.stage18_work_visible(w.id) else authoring.stage16_work_visible(w.id) end
        and (strpos(lower(normalize(w.title, NFKC)), $2) > 0 or
             strpos(lower(normalize(t.title, NFKC)), $2) > 0)
      order by w.id desc limit 21 offset $4
    ), page as (select * from batch order by id desc limit 20)
    select jsonb_build_object('hasMore', (select count(*) > 20 from batch),
      'works', coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', id::text, 'title', title, 'localization', case when locale is not null then
          jsonb_build_object('locale', locale, 'sourceLocale', source_locale, 'title', translated_title) end
      )) order by id desc), '[]'::jsonb)) from page
  $search$, translation_rows) into result using p_user, needle, p_locale, p_offset, p_webtoon;
  return result;
end $$;
revoke all on function public.search_reader_favorites(uuid,text,text,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.search_reader_favorites(uuid,text,text,integer,boolean) to service_role;
insert into authoring.migrations(version) values ('launch-098') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
