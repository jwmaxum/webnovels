-- PF-03. Keep the collection and episode visibility rules shared with the existing catalog.
begin;
set local lock_timeout='4s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or not exists(select from authoring.migrations where version='launch-112') then
  raise exception 'Verified launch-112 required';
 end if;
end $$;

-- Cover the per-work seven-day reader count, including paid releases.
create index if not exists reader_work_rank_recent on authoring.reader_events_v2
 (work_id,created_at desc,user_id) where event_type in ('OPEN','COMPLETE');

-- The work check is constant for an episode page. The episode check must still run on each row.
do $scope$
declare sig regprocedure; old_call text; new_call text; src text;
begin
 for sig,old_call,new_call in values
  ('authoring.stage18_episode_rows(bigint,timestamptz)'::regprocedure,
    'authoring.stage18_work_visible(e.work_id)','(select authoring.stage18_work_visible(p_work))'),
  ('authoring.stage38_episode_rows(bigint,timestamptz,boolean)'::regprocedure,
    'authoring.stage38_work_visible(e.work_id,p_allow_adult)','(select authoring.stage38_work_visible(p_work,p_allow_adult))')
 loop
  src:=pg_get_functiondef(sig);
  if position('e.work_id=p_work' in src)=0 or position('authoring.stage8_visible(e.work_id,e.id)' in src)=0 then
   raise exception 'Unexpected episode scope %',sig;
  end if;
  if position(new_call in src)=0 then
   if position(old_call in src)=0 then raise exception 'Unknown work guard %',sig; end if;
   execute replace(src,old_call,new_call);
  end if;
 end loop;
end $scope$;

-- Push the requested ID inside the function boundary, before the episode and ranking aggregates.
-- NULL adult mode uses stage 18. Stage 38 always receives an explicit boolean.
create or replace function authoring.reader_work_rows_at(p_asof timestamptz,p_adult boolean,p_work bigint)
returns table(work_id bigint,item jsonb,episode_count bigint,first_published_at timestamptz,
 last_published_at timestamptz,ranking_readers bigint)
language sql stable set search_path='' as $$
 select w.id,jsonb_build_object(
  'id',w.id::text,'title',w.title,'author',w.author,'author_id',w.author_id::text,'genre',w.genre,'tags',w.tags,
  'description',w.description,'cover_image',w.cover_image,'view_count',w.view_count,'like_count',w.like_count,
  'created_at',w.created_at,'status',w.status::text,'content_type',w.content_type,'is_completed',w.is_completed,
  'is_top_recommended',w.is_top_recommended,'is_popular_work',w.is_popular_work,'is_new_work',w.is_new_work,
  'rating',w.rating,'ai_usage_type',w.ai_usage_type,'published_at',w.published_at,
  'episode_count',eps.n,'first_published_at',coalesce(w.published_at,eps.first_at),
  'last_published_at',eps.last_at,'ranking_readers',case when ranking.n>=5 then ranking.n else null end,
  'firstEpisodeNumber',eps.first_number,
  'distribution',case when d.mode='NON_EXCLUSIVE' and eps.n>0 then
    jsonb_build_object('mode','NON_EXCLUSIVE','externalLinks',d.external_links) else null end),
  eps.n,coalesce(w.published_at,eps.first_at),eps.last_at,case when ranking.n>=5 then ranking.n else null end
 from public.works w
 left join authoring.work_distribution d on d.work_id=w.id
 cross join lateral(select count(*) n,min((ep.item->>'published_at')::timestamptz) first_at,
  max((ep.item->>'published_at')::timestamptz) last_at,min(ep.episode_number) first_number
  from (
    select * from authoring.stage18_episode_rows(w.id,p_asof) where p_adult is null
    union all
    select * from authoring.stage38_episode_rows(w.id,p_asof,p_adult) where p_adult is not null
   ) ep) eps
 cross join lateral(select count(distinct ev.user_id) n from authoring.reader_events_v2 ev
  join public.readers r on r.auth_user_id=ev.user_id and r.status::text='ACTIVE'
  join auth.users u on u.id=ev.user_id and u.email_confirmed_at is not null and u.is_anonymous is not true
   and (u.banned_until is null or u.banned_until<=p_asof)
  where ev.work_id=w.id and ev.created_at>p_asof-interval '7 days' and ev.created_at<=p_asof
   and ev.event_type in ('OPEN','COMPLETE')
   and not exists(select 1 from public.authors a where a.id=w.author_id and a.auth_user_id=ev.user_id)) ranking
 where (p_work is null or w.id=p_work) and (w.published_at is null or w.published_at<=p_asof)
 and case when p_adult is null then authoring.stage18_work_visible(w.id)
          else authoring.stage38_work_visible(w.id,p_adult) end
$$;
revoke all on function authoring.reader_work_rows_at(timestamptz,boolean,bigint) from public,anon,authenticated,service_role;

create or replace function authoring.stage18_work_rows(p_asof timestamptz)
returns table(work_id bigint,item jsonb,episode_count bigint,first_published_at timestamptz,
 last_published_at timestamptz,ranking_readers bigint)
language sql stable set search_path='' as $$
 select * from authoring.reader_work_rows_at(p_asof,null,null)
$$;
create or replace function authoring.stage38_work_rows(p_asof timestamptz,p_allow_adult boolean default false)
returns table(work_id bigint,item jsonb,episode_count bigint,first_published_at timestamptz,
 last_published_at timestamptz,ranking_readers bigint)
language sql stable set search_path='' as $$
 select * from authoring.reader_work_rows_at(p_asof,coalesce(p_allow_adult,false),null)
$$;

-- Patch only the single-work branches. Keep the installed search, paging, ranking and adult checks.
do $catalog$
declare sig regprocedure; old_call text; new_call text; src text;
begin
 for sig,old_call,new_call in values
  ('public.stage18_catalog(text,jsonb)'::regprocedure,
    'authoring.stage18_work_rows(v_asof) where work_id=v_work',
    'authoring.reader_work_rows_at(v_asof,null,v_work) where work_id=v_work'),
  ('public.stage38_catalog(uuid,text,jsonb)'::regprocedure,
    'authoring.stage38_work_rows(v_asof,v_adult) where work_id=v_work',
    'authoring.reader_work_rows_at(v_asof,coalesce(v_adult,false),v_work) where work_id=v_work')
 loop
  src:=pg_get_functiondef(sig);
  if position(new_call in src)=0 then
   if position(old_call in src)=0 then raise exception 'Unknown catalog shape %',sig; end if;
   execute replace(src,old_call,new_call);
  end if;
 end loop;
end $catalog$;

create or replace function public.public_search_metadata(p_data jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
 with visible as (
   select work_id, (work_id-1)/1000 bucket, item, last_published_at
   from authoring.reader_work_rows_at(now(),null,case when p_data->>'workId' ~ '^[1-9][0-9]{0,18}$'
     then case when (p_data->>'workId')::numeric<=9223372036854775807 then (p_data->>'workId')::bigint end end)
   where episode_count>0 and work_id>0 and item->>'rating' in ('ALL','AGE_15')
     and (item->>'content_type'='NOVEL' or
          (item->>'content_type'='WEBTOON' and p_data->'webtoon'='true'::jsonb))
     and (not (p_data?'workId') or work_id::text=p_data->>'workId')
     and (not (p_data?'bucket') or ((work_id-1)/1000)::text=p_data->>'bucket')
 )
 select case when p_data ?| array['workId','bucket'] then
   jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
     'id',work_id::text,'title',left(item->>'title',200),'description',left(item->>'description',200),
     'cover',item->>'cover_image','lastModified',last_published_at
   ) order by work_id),'[]'::jsonb))
 else jsonb_build_object('partitions',coalesce(jsonb_agg(distinct bucket::text order by bucket::text),'[]'::jsonb)) end
 from visible
$$;
revoke all on function public.public_search_metadata(jsonb) from public,anon,authenticated;
grant execute on function public.public_search_metadata(jsonb) to service_role;

-- The edge may only reuse an anonymous card after this live publication check.
-- No stored revision or triggers. The token depends on current row versions and visible heads.
create or replace function public.reader_public_revision(p_work bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rev text;
begin
 if not public.new_serials_ready() then return jsonb_build_object('ready',false); end if;
 select md5(jsonb_build_array(w.xmin::text,d.xmin::text,
   (select jsonb_agg(ep.item order by ep.episode_id) from authoring.stage18_episode_rows(w.id,now()) ep))::text)
 into rev from public.works w left join authoring.work_distribution d on d.work_id=w.id
 where w.id=p_work and (w.published_at is null or w.published_at<=now())
   and authoring.stage18_work_visible(w.id) and authoring.stage38_work_visible(w.id,false);
 return jsonb_build_object('ready',true,'revision',rev);
end $$;
revoke all on function public.reader_public_revision(bigint) from public,anon,authenticated;
grant execute on function public.reader_public_revision(bigint) to service_role;

insert into authoring.migrations(version) values ('launch-113') on conflict do nothing;
notify pgrst,'reload schema';
commit;
