begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-072') then raise exception 'Reviewed launch-072 required';end if;
end $$;


-- Folder names belong to a reader. Removing a favorite clears only its filing.
create table if not exists authoring.favorite_filing(
 user_id uuid not null,work_id bigint not null,
 folder text not null check(length(folder) between 1 and 40 and folder=btrim(folder) and folder !~ '[[:cntrl:]]'),
 primary key(user_id,work_id),
 foreign key(user_id,work_id) references authoring.reader_favorites(user_id,work_id) on delete cascade
);
create index if not exists favorite_folder on authoring.favorite_filing(user_id,folder);
alter table authoring.favorite_filing enable row level security;
revoke all on authoring.favorite_filing from public,anon,authenticated,service_role;

create or replace function public.file_favorite(p_user uuid,p_work bigint,p_folder text,p_previous text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_folder is null or length(p_folder)>40 or p_folder<>btrim(p_folder) or p_folder~'[[:cntrl:]]'
 or (p_work is null)<>(p_previous is not null) or p_previous='' then return '{"error":"INVALID_FOLDER","status":400}';end if;
 if p_work is null then
  -- Rename, merge, or empty a folder. Never delete a favorite or purchase.
  if p_folder='' then delete from authoring.favorite_filing where user_id=p_user and folder=p_previous;
  else update authoring.favorite_filing set folder=p_folder where user_id=p_user and folder=p_previous;end if;
  if not found then return '{"error":"FOLDER_NOT_FOUND","status":404}';end if;
 else
  perform 1 from authoring.reader_favorites where user_id=p_user and work_id=p_work for update;
  if not found or not authoring.library_visible(p_user,p_work,null) then return '{"error":"NOT_FAVORITE","status":404}';end if;
  if p_folder='' then delete from authoring.favorite_filing where user_id=p_user and work_id=p_work;
  else insert into authoring.favorite_filing(user_id,work_id,folder) values(p_user,p_work,p_folder)
   on conflict(user_id,work_id) do update set folder=excluded.folder;end if;
 end if;
 return jsonb_build_object('folder',p_folder);
end $$;
revoke all on function public.file_favorite(uuid,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function public.file_favorite(uuid,bigint,text,text) to service_role;

-- One start time per work even when a reader both follows and owns it.
create or replace function authoring.followed_since(u uuid)
returns table(work_id bigint,since timestamptz) language sql stable set search_path='' as $$
 select x.work_id,min(x.started) from (
  select f.work_id,f.created_at started from authoring.reader_favorites f where f.user_id=u
  union all
  select g.work_id,g.granted_at from authoring.episode_entitlements g
   where g.auth_user_id=u and g.grant_type='OWN' and g.revoked_at is null
    and authoring.stage41_active_grant(u,g.episode_id)->>'grantType'='OWN'
 ) x group by x.work_id
$$;
revoke all on function authoring.followed_since(uuid) from public,anon,authenticated,service_role;
create or replace function public.reader_alert_setting(p_user uuid,p_work bigint,p_enabled boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_enabled is null or not exists(select from authoring.followed_since(p_user) f where f.work_id=p_work)
 then return '{"error":"NOT_FOLLOWED","status":403}';end if;
 perform authoring.sync_collection_notices(p_user);
 insert into authoring.reader_alert_settings as s(user_id,work_id,enabled) values(p_user,p_work,p_enabled)
 on conflict(user_id,work_id) do update set enabled=excluded.enabled,changed_at=now() where s.enabled<>excluded.enabled;
 return jsonb_build_object('enabled',p_enabled);
end $$;
revoke all on function public.reader_alert_setting(uuid,bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reader_alert_setting(uuid,bigint,boolean) to service_role;

create or replace function authoring.sync_collection_notices(u uuid) returns void
language sql set search_path='' as $$
 with owners as (select * from authoring.followed_since(u))
 insert into authoring.reader_notifications(auth_user_id,kind,work_id,episode_id,title,body,link_path,created_at,collection_release)
 select u,'NEW_EPISODE',r.work_id,r.episode_id,left(w.title,140),left('#'||e.episode_number||' · '||coalesce(e.title,''),500),
  '/read/'||r.work_id||'/'||e.episode_number,r.released_at,true
 from owners o join authoring.collection_releases r on r.work_id=o.work_id and r.released_at>o.since
 join public.episodes e on e.id=r.episode_id join public.works w on w.id=r.work_id
 left join authoring.reader_alert_settings s on s.user_id=u and s.work_id=r.work_id
 where (s.user_id is null or (s.enabled and r.released_at>s.changed_at)) and r.released_at<=now() and not exists(select from authoring.reader_notifications n
   where n.auth_user_id=u and n.episode_id=r.episode_id and n.kind='NEW_EPISODE')
  and authoring.library_visible(u,r.work_id,r.episode_id)
 on conflict do nothing
$$;
revoke all on function authoring.sync_collection_notices(uuid) from public,anon,authenticated,service_role;
create or replace function public.subscription_shelf(p_user uuid,p_filter text,p_before bigint,p_search text,p_sort text,p_folder text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_user is null or not authoring.wallet_active_user(p_user) then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if coalesce(p_filter,'') not in ('all','complete','partial','reading','finished','restricted','favorites','updates','alerts') then
  return '{"error":"INVALID_FILTER","status":400}';
 end if;
 with owned as materialized (
  select distinct g.work_id,g.episode_id from authoring.episode_entitlements g
  where g.auth_user_id=p_user and g.grant_type='OWN' and g.revoked_at is null
   and authoring.stage41_active_grant(p_user,g.episode_id)->>'grantType'='OWN'
 ), candidates as (
  select work_id from owned
  union select work_id from authoring.reader_favorites where user_id=p_user
  union
  select work_id from authoring.reader_progress where user_id=p_user and p_filter in ('reading','finished')
 ), visible as materialized (
  select e.work_id,e.episode_number n,o.episode_id is not null bought,p.progress,p.last_read_at,
   case when p.last_read_at is not null then authoring.stage49_can_read(p_user,e.work_id,e.id) else false end resumable,
   (rel.released_at>sub.since and rel.released_at<=now() and p.episode_id is null) fresh,
   case when e.episode_number>2 and o.episode_id is null then authoring.stage41_active_grant(p_user,e.id) is null else false end missing
  from candidates c join public.episodes e on e.work_id=c.work_id
  join authoring.publication_heads h on h.episode_id=e.id
  left join authoring.collection_releases rel on rel.episode_id=e.id and rel.work_id=e.work_id
  left join authoring.followed_since(p_user) sub on sub.work_id=e.work_id
  left join owned o on o.work_id=e.work_id and o.episode_id=e.id
  left join authoring.reader_progress p on p.user_id=p_user and p.episode_id=e.id and p.work_id=e.work_id
  where authoring.library_visible(p_user,e.work_id,e.id)
 ), stats as (
  select work_id,max(n) latest,count(*) filter(where fresh) unread,min(n) filter(where fresh) first_new,
   (array_agg(n order by last_read_at desc,n desc) filter(where resumable))[1] resume,
   (array_agg(progress order by last_read_at desc,n desc) filter(where resumable))[1] pct,count(*) total,count(*) filter(where n>2) paid,count(*) filter(where bought) owned,
   min(n) filter(where bought) first_owned,min(n) filter(where missing) first_missing,count(*) filter(where missing) missing,
   count(progress)>0 started,count(*) filter(where progress>=90) finished_count
  from visible group by work_id
 ), books as (
  select c.work_id id,s.latest,s.first_new,s.resume,s.pct,coalesce(s.unread,0) unread,f.work_id is not null favorite,ff.folder,coalesce(pref.enabled,true) alerts,case when s.total>0 then a.pen_name end pen,case when s.total>0 then w.title end title,coalesce(s.total,0) total,
   coalesce(s.paid,0) paid,coalesce(s.owned,0) owned,s.first_owned,s.first_missing,coalesce(s.missing,0) missing,
   coalesce(o.n,0)-coalesce(s.owned,0) restricted,coalesce(s.finished_count,0) finished_count,
   coalesce(s.started,false) started,
   coalesce((w.is_completed or w.status::text='COMPLETED') and s.paid>0 and s.owned=s.paid and o.n=s.owned,false) complete,
   coalesce((w.is_completed or w.status::text='COMPLETED') and s.total=s.finished_count and coalesce(o.n,0)=s.owned,false) finished
  from candidates c left join public.works w on w.id=c.work_id left join stats s on s.work_id=c.work_id
  left join authoring.reader_favorites f on f.user_id=p_user and f.work_id=c.work_id
  left join authoring.favorite_filing ff on ff.user_id=p_user and ff.work_id=c.work_id
  left join public.authors a on a.id=w.author_id left join authoring.reader_alert_settings pref on pref.user_id=p_user and pref.work_id=c.work_id
  left join (select work_id,count(*) n from owned group by work_id) o on o.work_id=c.work_id
 ), filtered as (
  select *,row_number() over(order by case when p_sort='title' then lower(title) end,
   case when p_sort='owned' then owned end desc,id desc) pos from books
  where (coalesce(p_search,'')='' or strpos(lower(title),lower(p_search))>0 or strpos(lower(pen),lower(p_search))>0) and (p_folder is null or coalesce(folder,'')=p_folder)
   and case p_filter when 'favorites' then favorite and total>0 when 'updates' then unread>0
   when 'alerts' then total+restricted>0 when 'complete' then complete when 'partial' then owned>0 and not complete
   when 'reading' then started and not finished when 'finished' then finished when 'restricted' then restricted>0
   else owned+restricted>0 end
 ), batch as (select * from filtered where p_before is null or pos>(select pos from filtered where id=p_before) order by pos limit 21),
 page as (select * from batch order by pos limit 20)
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,'author',pen,'alerts',alerts,'favorite',favorite,'folder',folder,'unread',unread,'firstNew',first_new,'resume',resume,'percent',pct,'latest',latest,'paid',paid,
  'owned',owned,'firstOwned',first_owned,'firstMissing',first_missing,'missing',missing,'restricted',restricted,
  'complete',complete,'finished',finished,'read',finished_count,'total',total) order by pos),'[]'),
  'unreadTotal',coalesce((select sum(unread) from books),0),
  'folders',coalesce((select jsonb_agg(distinct folder order by folder) from authoring.favorite_filing where user_id=p_user),'[]'),
  'next',case when (select count(*) from batch)>20 then (select id::text from page order by pos desc limit 1) end) into result from page;
 return result;
end $$;
revoke all on function public.subscription_shelf(uuid,text,bigint,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.subscription_shelf(uuid,text,bigint,text,text,text) to service_role;


create or replace function public.dashboard_suggestions(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with signals as (
  select work_id,4 weight from authoring.reader_favorites where user_id=p_user
  union all select distinct work_id,3 from authoring.episode_entitlements where auth_user_id=p_user and revoked_at is null
  union all select work_id,case when max(last_read_at)>now()-interval '30 days' then 2 else 1 end
   from authoring.reader_progress where user_id=p_user group by work_id
 ), seen as (select work_id,max(weight) weight from signals group by work_id),
 interests as (
  select tag,sum(weight) score from seen join public.works w on w.id=work_id cross join lateral unnest(w.genre) tag
  where authoring.library_visible(p_user,w.id,null) group by tag
 ), picks as (
  select w.id,w.title,(array_agg(i.tag order by i.score desc,i.tag))[1] genre,sum(i.score) score
  from public.works w join interests i on i.tag=any(w.genre)
  where authoring.wallet_active_user(p_user) and not exists(select from seen where work_id=w.id)
   and authoring.library_visible(p_user,w.id,null)
  group by w.id,w.title order by score desc,w.id desc limit 4
 )
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'title',title,'genre',genre) order by score desc,id desc),'[]')) from picks
$$;
revoke all on function public.dashboard_suggestions(uuid) from public,anon,authenticated,service_role;
grant execute on function public.dashboard_suggestions(uuid) to service_role;
insert into authoring.migrations(version) values('launch-073') on conflict do nothing;
notify pgrst,'reload schema';
commit;
