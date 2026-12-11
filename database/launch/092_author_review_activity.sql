begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-091') then
  raise exception 'Reviewed launch-091 required';end if;
end $$;

-- Publish only invalidations. No manuscript, verdict or work identifier leaves the private API.
create table if not exists public.author_review_signals(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid unique not null references auth.users(id) on delete cascade,
 revision uuid not null default gen_random_uuid()
);
alter table public.author_review_signals enable row level security;
revoke all on public.author_review_signals from public,anon,authenticated,service_role;
grant select on public.author_review_signals to authenticated;
drop policy if exists review_signal_owner on public.author_review_signals;
create policy review_signal_owner on public.author_review_signals for select to authenticated
 using (owner_id=(select auth.uid()));

create or replace function authoring.signal_review_update() returns trigger
 language plpgsql security definer set search_path='' as $$
declare uid uuid;
begin
 if tg_table_name='publication_changes' then uid:=new.user_id;
 else select user_id into uid from authoring.publication_changes where id=new.change_id;end if;
 if uid is not null then
  insert into public.author_review_signals(owner_id) values(uid)
  on conflict(owner_id) do update set revision=gen_random_uuid();
 end if;
 return null;
end $$;
revoke all on function authoring.signal_review_update() from public,anon,authenticated,service_role;
do $$
declare t text;
begin
 foreach t in array array['publication_changes','publication_change_decisions','satisfied_serial_reviews','review_receipts'] loop
  execute format('drop trigger if exists signal_review_update on authoring.%I',t);
  execute format('create trigger signal_review_update after insert %s on authoring.%I for each row execute function authoring.signal_review_update()',
   case when t='review_receipts' then 'or update' else '' end,t);
 end loop;
 if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables)
 and not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='author_review_signals')
 then alter publication supabase_realtime add table public.author_review_signals;end if;
end $$;

create or replace function authoring.review_owner_active(uid uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select from public.authors a join auth.users u on u.id=a.auth_user_id
  where u.id=uid and a.status::text='APPROVED' and u.email_confirmed_at is not null
  and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now()))
 and not exists(select from public.readers where auth_user_id=uid and status::text<>'ACTIVE')
 and not exists(select from public.admin_users where auth_user_id=uid and is_active is distinct from true)
$$;
revoke all on function authoring.review_owner_active(uuid) from public,anon,authenticated,service_role;

-- Keep the previous RPC signature usable by in-flight clients.
create or replace function public.creator_review_feed(p_user_id uuid,p_filter text default 'all',
 p_offset integer default 0,p_seen jsonb default '[]',p_query text default '',p_episode integer default null,
 p_days integer default null,p_summary boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; summary jsonb;
begin
 if not authoring.review_owner_active(p_user_id) then return '{"error":"AUTHOR_REQUIRED","status":403}'::jsonb;end if;
 if p_query is null or length(p_query)>100 or p_query ~ '[[:cntrl:]]' or p_episode not between 1 and 999999999
  or p_days not in (0,1,3,7,14,30) or (p_summary and p_seen<>'[]'::jsonb)
 then return '{"error":"INVALID_FILTER","status":400}'::jsonb;end if;
 if p_filter is null or p_filter not in ('all','pending','approved','rejected','resubmitted','resolved','unread')
  or p_offset is null or p_offset<0 or p_offset%8<>0 or jsonb_typeof(p_seen) is distinct from 'array'
 then return '{"error":"INVALID_FILTER","status":400}'::jsonb;end if;
 if jsonb_array_length(p_seen)>8 then return '{"error":"INVALID_FIELD","status":400}'::jsonb;end if;
 if jsonb_array_length(p_seen)>0 then
  insert into authoring.review_receipts(change_id,user_id,seen_status)
  select i.id,i.user_id,i.status from authoring.review_inbox i
   where i.user_id=p_user_id and exists(select from jsonb_array_elements(p_seen) item
     where item->>'id'=i.id::text and item->>'status'=i.status)
  on conflict(change_id) do update set seen_status=excluded.seen_status,seen_at=clock_timestamp()
   where review_receipts.user_id=excluded.user_id and review_receipts.seen_status<>excluded.seen_status
    and review_receipts.seen_status in ('pending','resubmitted');
 end if;
 with activity as materialized (
  select i.id,r.seen_status is distinct from i.status unread
  from authoring.review_inbox i left join authoring.review_receipts r on r.change_id=i.id and r.user_id=i.user_id
  where i.user_id=p_user_id
 )
 select jsonb_build_object(
  'unread',(select count(*) from activity where unread),
  'revision',(select revision from public.author_review_signals where owner_id=p_user_id),
  -- Retrying a declined item must not make an older decision look new.
  'latest',(select jsonb_build_object('id',c.id,'status',case when d.decision='APPROVE' then 'approved' else 'rejected' end,
    'title',w.title,'unread',coalesce(i.unread,false),'decidedAt',d.created_at)
    from authoring.publication_changes c join authoring.publication_change_decisions d on d.change_id=c.id
    join public.works w on w.id=c.work_id join public.authors a on a.id=w.author_id and a.auth_user_id=c.user_id
    join authoring.work_state s on s.work_id=w.id and s.author_id=a.id left join activity i on i.id=c.id
    where c.user_id=p_user_id order by d.created_at desc,c.id desc limit 1)
 ) into summary;
 if p_summary then return summary;end if;
 with candidates as (
   select i.*,r.seen_status is distinct from i.status as unread,
     coalesce(i.episode_number,ep.episode_number::text) as number,
     coalesce(c.candidate#>>'{draft,title}',ep.title) as episode_title,
     c.candidate#>>'{after,work,title}' proposed_title,ep.title live_episode
   from authoring.review_inbox i join authoring.publication_changes c on c.id=i.id
   left join public.episodes ep on ep.work_id=c.work_id and ep.id::text=coalesce(c.candidate#>>'{draft,episodeId}',c.arguments#>>'{data,episodeId}')
   left join authoring.review_receipts r on r.change_id=i.id and r.user_id=i.user_id
   where i.user_id=p_user_id and (p_days is null or (i.status in ('pending','resubmitted')
     and i.event_at<=statement_timestamp()-make_interval(hours=>p_days*24)))
 ), inbox as materialized (
   select * from candidates where (p_episode is null or number=p_episode::text)
    and (p_query='' or strpos(lower(title),lower(p_query))>0 or strpos(lower(proposed_title),lower(p_query))>0
     or strpos(lower(episode_title),lower(p_query))>0 or strpos(lower(live_episode),lower(p_query))>0)
 ), filtered as materialized (
   select * from inbox where p_filter='all' or status=p_filter or (p_filter='unread' and unread)
 ), page as (
   select * from filtered order by event_at desc,id desc limit 8 offset p_offset
 )
 select jsonb_build_object('summary',summary,'counts',(select jsonb_build_object('all',count(*),'unread',count(*) filter(where unread),
   'pending',count(*) filter(where status='pending'),'approved',count(*) filter(where status='approved'),
   'rejected',count(*) filter(where status='rejected'),'resubmitted',count(*) filter(where status='resubmitted'),
   'resolved',count(*) filter(where status='resolved')) from inbox),
   'total',(select count(*) from filtered),'items',coalesce((select jsonb_agg(jsonb_build_object(
    'id',p.id,'workId',p.work_id::text,'title',p.title,'kind',p.kind,'status',p.status,'unread',p.unread,
    'reviewOf',p.parent_id,'episodeNumber',p.number,'episodeTitle',p.episode_title,'eventAt',p.event_at,'reason',p.reason,
    'edit',case when t.retry is not null then jsonb_build_object('action',p.action,
      'draftId',t.retry#>>'{fields,draftId}','fixed',p.action in ('trash','restore','withdraw','restore-episode')
        or (t.retry#>>'{fields,visibility}') is not distinct from 'PRIVATE') end)
    order by p.event_at desc,p.id desc) from page p join authoring.publication_changes c on c.id=p.id
    cross join lateral (select case when p.editable and p.status='rejected' then authoring.review_retry_fields(c) end retry offset 0) t),'[]'::jsonb))
 into result;
 return result;
end $$;
revoke all on function public.creator_review_feed(uuid,text,integer,jsonb,text,integer,integer,boolean) from public,anon,authenticated;
grant execute on function public.creator_review_feed(uuid,text,integer,jsonb,text,integer,integer,boolean) to service_role;

create or replace function public.creator_review_dashboard(p_user_id uuid,p_filter text default 'all',
 p_offset integer default 0,p_seen jsonb default '[]')
returns jsonb language sql security definer set search_path='' as $$
 select public.creator_review_feed(p_user_id,p_filter,p_offset,p_seen)
$$;
revoke all on function public.creator_review_dashboard(uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.creator_review_dashboard(uuid,text,integer,jsonb) to service_role;

-- Only the owner can compare a linked pair. Neither the current draft nor request payloads are returned.
create or replace function authoring.review_submission(c authoring.publication_changes)
returns jsonb language plpgsql stable set search_path='' as $$
declare data jsonb:=c.arguments->'data'; snapshot jsonb:=c.candidate->'draft'; fields jsonb;
begin
 if c.kind='work' then
  select jsonb_object_agg(key,value) into fields from jsonb_each(data)
   where key in ('title','description','genre','rating','tags','ai_usage_type','visibility','serial_state');
 elsif c.kind='publication' then
  select jsonb_object_agg(key,value) into fields from jsonb_each(snapshot) where key in ('title','content','authorComment','contentDocument');
  if jsonb_typeof(snapshot#>'{webtoon,assetIds}')='array' then
   fields:=fields||jsonb_build_object('credits',snapshot#>'{webtoon,credits}',
    'thumbnail',(select ord from jsonb_array_elements_text(snapshot#>'{webtoon,assetIds}') with ordinality a(id,ord)
      where a.id=snapshot#>>'{webtoon,thumbnailAssetId}' limit 1),
    'panels',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'assetId',a.id,'width',p.width,'height',p.height)
      order by ids.ord,p.part),'[]') from jsonb_array_elements_text(snapshot#>'{webtoon,assetIds}') with ordinality ids(id,ord)
      join authoring.webtoon_assets a on a.id::text=ids.id and a.state='READY' and a.work_id=c.work_id
      join authoring.webtoon_panels p on p.asset_id=a.id));
  end if;
 elsif c.kind='file' then
  select jsonb_build_object('filename',j.payload->>'filename') into fields from authoring.file_jobs j
   where j.user_id=c.user_id and j.work_id=c.work_id and j.kind='COVER' and j.id::text=c.arguments->>'id';
 elsif c.kind='distribution' then fields:=jsonb_build_object('mode',data->'mode','externalLinks',data->'externalLinks');
 elsif c.kind='operation' then
  select jsonb_object_agg(key,value) into fields from jsonb_each(data) where key in ('serialState','schedulePolicy','episodeId');
 end if;
 return jsonb_build_object('submittedAt',c.created_at,'fields',coalesce(fields,'{}'));
end $$;
revoke all on function authoring.review_submission(authoring.publication_changes) from public,anon,authenticated,service_role;

create or replace function public.creator_review_compare(p_user_id uuid,p_change uuid,p_side text default null,p_panel uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old_request authoring.publication_changes; new_request authoring.publication_changes;
 chosen authoring.publication_changes; reason text; image jsonb;
begin
 if not authoring.review_owner_active(p_user_id) then return '{"error":"AUTHOR_REQUIRED","status":403}'::jsonb;end if;
 select c.* into new_request from authoring.publication_changes c
 join public.works w on w.id=c.work_id join public.authors a on a.id=w.author_id and a.auth_user_id=c.user_id
 join authoring.work_state s on s.work_id=w.id and s.author_id=a.id
 where c.id=p_change and c.user_id=p_user_id and c.arguments ? 'reviewOf';
 select c.* into old_request from authoring.publication_changes c
 join authoring.publication_change_decisions d on d.change_id=c.id and d.decision='REJECT'
 where c.id::text=new_request.arguments->>'reviewOf' and c.user_id=p_user_id
  and c.work_id=new_request.work_id and c.kind=new_request.kind and c.arguments->>'action'=new_request.arguments->>'action';
 if not found then return '{"error":"CHANGE_NOT_FOUND","status":404}'::jsonb;end if;
 if p_side is null and p_panel is null then
  select d.reason into reason from authoring.publication_change_decisions d where d.change_id=old_request.id;
  return jsonb_build_object('kind',new_request.kind,'reason',reason,'before',authoring.review_submission(old_request),
    'after',authoring.review_submission(new_request));
 end if;
 if p_side='before' then chosen:=old_request;
 elsif p_side='after' then chosen:=new_request;
 else return '{"error":"INVALID_FIELD","status":400}'::jsonb;end if;
 if chosen.kind='file' and p_panel is null then
  select jsonb_build_object('bucket',f.bucket_id,'key',f.object_key,'mime','image/jpeg') into image
   from authoring.files f join authoring.file_jobs j on j.derivative_id=f.id and j.work_id=f.work_id
   where f.work_id=chosen.work_id and f.purpose='COVER_DERIVATIVE' and f.bucket_id='authoring-covers'
   and j.user_id=p_user_id and j.id::text=chosen.arguments->>'id' and f.id::text=chosen.candidate#>>'{after,state,cover_file_id}';
 elsif chosen.kind='publication' and p_panel is not null then
  select jsonb_build_object('bucket','authoring-webtoons','mime','image/png',
    'key','webtoon/'||chosen.work_id||'/'||p.asset_id||'/'||p.part||'/'||p.png_sha||'.png') into image
  from authoring.webtoon_panels p join authoring.webtoon_assets a on a.id=p.asset_id
  where p.id=p_panel and a.work_id=chosen.work_id and a.state='READY' and chosen.candidate#>'{draft,webtoon,assetIds}' ? p.asset_id::text;
 end if;
 return coalesce(image,'{"error":"FILE_NOT_FOUND","status":404}'::jsonb);
end $$;
revoke all on function public.creator_review_compare(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.creator_review_compare(uuid,uuid,text,uuid) to service_role;

insert into authoring.migrations(version) values('launch-092') on conflict do nothing;
notify pgrst,'reload schema';
commit;
