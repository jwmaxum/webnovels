-- Only active public versions. Never resolve an anchor from a draft or a private account.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or not exists(select from authoring.migrations where version='launch-110')
    or to_regprocedure('authoring.stage38_episode_rows(bigint,timestamptz,boolean)') is null then
  raise exception 'Reviewed launch-110 and public episode rows required';
 end if;
end $$;

create or replace function public.reader_episode_index(
 p_user uuid,p_work bigint,p_webtoon boolean,p_query text,p_filter text,p_locale text,
 p_anchor integer,p_after integer,p_before integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 result jsonb; finished boolean; own_work boolean; adult boolean;
 translated bigint[]:='{}';
 needle text:=lower(btrim(p_query));
begin
 if p_user is not null and not authoring.wallet_active_user(p_user) then
  return '{"error":"ACCOUNT_INACTIVE","status":403}';
 end if;
 if p_user is null and p_filter<>'all' then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if p_filter not in ('all','unread','unowned') or p_filter is null or p_query is null
    or char_length(p_query)>100 or p_query~'[[:cntrl:]]'
    or num_nonnulls(p_after,p_before,p_anchor)>1 or least(p_anchor,p_after,p_before)<=0 then
  return '{"error":"INVALID_ENTITLEMENT_REQUEST","status":400}';
 end if;
 select coalesce(w.is_completed,false) or w.status::text='COMPLETED',
  exists(select from public.authors a where a.id=w.author_id and a.auth_user_id=p_user and a.status::text='APPROVED')
 into finished,own_work from public.works w where w.id=p_work and (p_webtoon or w.content_type='NOVEL')
  and authoring.library_visible(p_user,w.id,null);
 if not found then return '{"error":"WORK_NOT_FOUND","status":404}'; end if;
 adult:=coalesce(authoring.stage41_adult_ok(p_user),false);

 -- Metadata translations are an independent rollout. Do not require or enable them.
 if needle<>'' and p_locale in ('en','ja','zh-Hans')
    and to_regclass('authoring.reader_episode_translations') is not null
    and (case when p_webtoon then authoring.stage18_work_visible(p_work) else authoring.stage16_work_visible(p_work) end) then
  select coalesce(array_agg(t.episode_id),'{}') into translated
   from authoring.reader_episode_translations t
   join public.episodes e on e.id=t.episode_id and e.work_id=p_work
   join authoring.publication_heads h on h.episode_id=e.id and h.version_id=t.version_id
   where t.locale=p_locale and t.approved_at<=now() and strpos(lower(t.title),needle)>0;
 end if;
 with visible as materialized (
  select r.episode_id id,r.episode_number n,r.item
  from authoring.stage38_episode_rows(p_work,now(),adult) r
 ), matches as materialized (
  select v.* from visible v
  where (case when needle~'^#?[0-9]+$' then v.n::text=ltrim(needle,'#0')
   else needle='' or strpos(lower(v.item->>'title'),needle)>0
   or v.id=any(translated) end)
   and case p_filter
    when 'unread' then not exists(select from authoring.reader_progress p
     where p.user_id=p_user and p.work_id=p_work and p.episode_id=v.id and authoring.stage49_can_read(p_user,p_work,v.id))
    when 'unowned' then not own_work and v.n>2 and (authoring.stage41_active_grant(p_user,v.id)->>'grantType') is distinct from 'OWN'
    else true end
 ), page as (
  select * from matches
  where (p_after is null or n>p_after) and (p_before is null or n<p_before)
   and (p_anchor is null or n>=p_anchor)
  order by case when p_before is null then n else -n end limit 24
 )
 select jsonb_build_object('episodes',coalesce(jsonb_agg(item order by n),'[]'::jsonb),
  'total',(select count(*) from matches),
  'previous',case when min(n)>(select min(n) from matches) then min(n) end,
  'next',case when max(n)<(select max(n) from matches) then max(n) end,
  'final',case when finished then (select max(n) from visible) end)
 into result from page;
 return result;
end $$;
revoke all on function public.reader_episode_index(uuid,bigint,boolean,text,text,text,integer,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.reader_episode_index(uuid,bigint,boolean,text,text,text,integer,integer,integer) to service_role;

-- A pen name is display text. Check the exact subscription and paginate across both formats.
create or replace function public.reader_followed_works(p_user uuid,p_author bigint,p_webtoon boolean,p_before bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_user is null then return '{"error":"AUTH_REQUIRED","status":401}';end if;
 if not authoring.wallet_active_user(p_user) then return '{"error":"ACCOUNT_INACTIVE","status":403}';end if;
 if not exists(select from authoring.reader_subscriptions s join public.authors a on a.id=s.author_id
    where s.user_id=p_user and s.author_id=p_author and a.status::text='APPROVED') then
  return '{"error":"AUTHOR_NOT_FOUND","status":404}';
 end if;
 with candidates as (
  select w.id,w.title,w.cover_image,w.content_type,
    coalesce(w.is_completed,false) or w.status::text='COMPLETED' finished
  from public.works w
  where w.author_id=p_author and (p_before is null or w.id<p_before)
    and (w.content_type='NOVEL' or (p_webtoon and w.content_type='WEBTOON'))
    and authoring.library_visible(p_user,w.id,null)
    and exists(select from authoring.stage38_episode_rows(w.id,now(),authoring.stage41_adult_ok(p_user)))
  order by w.id desc limit 25
 ), page as (select * from candidates order by id desc limit 24)
 select jsonb_build_object('works',coalesce(jsonb_agg(jsonb_build_object(
   'id',id::text,'title',title,'type',content_type,'finished',finished,'cover_image',cover_image)
   order by id desc),'[]'::jsonb),
   'next',case when (select count(*) from candidates)>24 then min(id)::text end)
 into result from page;
 return result;
end $$;
revoke all on function public.reader_followed_works(uuid,bigint,boolean,bigint) from public,anon,authenticated,service_role;
grant execute on function public.reader_followed_works(uuid,bigint,boolean,bigint) to service_role;
insert into authoring.migrations(version) values ('launch-111') on conflict do nothing;
notify pgrst,'reload schema';
commit;
