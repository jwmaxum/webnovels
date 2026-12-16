-- Read-only public pen names and catalogs. Private activity always comes from the
-- caller's subscriptions and the same first-release ledger as the reader inbox.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or not exists(select from authoring.migrations where version='launch-111')
    or to_regprocedure('authoring.reader_releases(uuid)') is null then
  raise exception 'Reviewed launch-111 and release inbox required';
 end if;
end $$;

create or replace function authoring.followed_activity(u uuid,webtoon boolean,only_author bigint)
returns table(aid bigint,wid bigint,debut boolean,unread bigint,first_unread integer)
language sql stable set search_path='' as $$
 select w.author_id::bigint,w.id::bigint,bool_or(r.kind='NEW_WORK'),
   count(*) filter(where r.kind='NEW_EPISODE'),
   min(e.episode_number) filter(where r.kind='NEW_EPISODE')
 from authoring.reader_releases(u) r
 join public.works w on w.id=r.work_id
 join public.authors a on a.id=w.author_id and a.status::text='APPROVED'
 join authoring.reader_subscriptions s on s.user_id=u and s.author_id=a.id
 join public.episodes e on e.work_id=w.id and e.id=r.episode_id
 where u is not null and (only_author is null or a.id=only_author)
  and (webtoon or w.content_type='NOVEL')
  and not exists(select from authoring.reader_progress p where p.user_id=u and p.work_id=w.id
    and (r.kind='NEW_WORK' or p.episode_id=r.episode_id))
  and (r.kind='NEW_EPISODE' or r.released_at>=now()-interval '30 days')
  and exists(select from authoring.stage38_episode_rows(w.id,now(),authoring.stage41_adult_ok(u)) pub
    where pub.episode_id=e.id)
 group by w.author_id,w.id
$$;
revoke all on function authoring.followed_activity(uuid,boolean,bigint) from public,anon,authenticated,service_role;

create or replace function public.reader_following_updates(p_user uuid,p_webtoon boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then
  return '{"error":"AUTH_REQUIRED","status":401}';
 end if;
 return jsonb_build_object('updates',coalesce((select jsonb_agg(jsonb_build_object(
   'authorId',aid::text,'debuts',debuts,'unread',episodes) order by aid)
  from (select aid,count(*) filter(where debut) debuts,sum(unread) episodes
    from authoring.followed_activity(p_user,p_webtoon,null) group by aid) totals),'[]'::jsonb));
end $$;
revoke all on function public.reader_following_updates(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_following_updates(uuid,boolean) to service_role;

create or replace function public.reader_author_profile(p_user uuid,p_author bigint,p_webtoon boolean,
 p_filter text,p_before bigint,p_followed_only boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 result jsonb; following boolean; pen text; intro text; adult boolean;
 missing constant jsonb:='{"error":"AUTHOR_NOT_FOUND","status":404}';
begin
 if p_user is not null and not authoring.wallet_active_user(p_user) then
  return '{"error":"ACCOUNT_INACTIVE","status":403}';
 end if;
 if p_filter is null or p_filter not in ('all','new','ongoing','completed') then
  return '{"error":"INVALID_ENTITLEMENT_REQUEST","status":400}';
 end if;
 select a.pen_name,coalesce(a.bio,''),exists(select from authoring.reader_subscriptions s
    where s.user_id=p_user and s.author_id=a.id)
 into pen,intro,following from public.authors a
 where a.id=p_author and a.status::text='APPROVED';
 if not found or (p_followed_only and not following) then return missing; end if;
 adult:=coalesce(authoring.stage41_adult_ok(p_user),false);

 with visible as materialized (
  select w.id,w.title,w.content_type,w.cover_image,eps.n,
    coalesce(w.is_completed,false) or w.status::text='COMPLETED' finished,
    w.status::text='PAUSED' paused,
    least(w.published_at,eps.first_at,(select min(r.released_at) from authoring.collection_releases r
       where r.work_id=w.id)) >= now()-interval '30 days' fresh
  from public.works w
  cross join lateral (
    select count(*) n,min((pub.item->>'published_at')::timestamptz) first_at
    from authoring.stage38_episode_rows(w.id,now(),adult) pub
  ) eps
  where w.author_id=p_author and (p_webtoon or w.content_type='NOVEL')
    and authoring.library_visible(p_user,w.id,null) and eps.n>0
 ), counts as (
  select count(*) total,count(*) filter(where fresh) recent,
    count(*) filter(where not finished) ongoing,count(*) filter(where finished) completed from visible
 ), candidates as (
  select * from visible where (p_before is null or id<p_before) and
    (p_filter='all' or (p_filter='new' and fresh) or (p_filter='completed' and finished)
     or (p_filter='ongoing' and not finished))
  order by id desc limit 25
 ), page as (select * from candidates order by id desc limit 24),
 activity as (
  select * from authoring.followed_activity(p_user,p_webtoon,p_author) where following
 )
 select jsonb_build_object('id',p_author::text,'name',pen,'bio',intro,
   'counts',jsonb_build_object('all',total,'new',recent,'ongoing',ongoing,'completed',completed),
   'followWorkId',(select max(id)::text from visible),
   'works',coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id::text,'title',p.title,'cover_image',p.cover_image,'type',p.content_type,
      'finished',p.finished,'paused',p.paused,'fresh',p.fresh,'episodes',p.n)
      || case when a.wid is null then '{}'::jsonb else jsonb_build_object(
         'debut',a.debut,'unread',a.unread,'firstUnread',a.first_unread) end order by p.id desc)
     from page p left join activity a on a.wid=p.id),'[]'::jsonb),
   'next',case when (select count(*) from candidates)>24 then (select min(id)::text from page) end)
   || case when p_user is null then '{}'::jsonb else jsonb_build_object('following',following) end
 into result from counts where total>0;
 if result is null then
  if p_followed_only then return '{"works":[],"next":null}'; end if;
  return missing;
 end if;
 return result;
end $$;
revoke all on function public.reader_author_profile(uuid,bigint,boolean,text,bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_author_profile(uuid,bigint,boolean,text,bigint,boolean) to service_role;
insert into authoring.migrations(version) values ('launch-112') on conflict do nothing;
notify pgrst,'reload schema';
commit;
