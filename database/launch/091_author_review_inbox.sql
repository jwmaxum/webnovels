begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-090') then
  raise exception 'Reviewed launch-090 required';end if;
end $$;

-- A receipt acknowledges the state actually seen, never a later verdict.
create table if not exists authoring.review_receipts(
 change_id uuid primary key references authoring.publication_changes(id) on delete cascade,
 user_id uuid not null,
 seen_status text not null check(seen_status in ('pending','approved','rejected','resubmitted','resolved')),
 seen_at timestamptz not null default clock_timestamp()
);
alter table authoring.review_receipts enable row level security;
revoke all on authoring.review_receipts from public,anon,authenticated,service_role;
create index if not exists review_inbox_owner on authoring.publication_changes(user_id,work_id,created_at desc);
create index if not exists review_inbox_draft on authoring.publication_changes(user_id,work_id,(arguments->>'draft'),created_at desc)
 where kind='publication';

-- Only the tip of a chain belongs in the inbox. Original decisions remain in work history.
create or replace view authoring.review_inbox as
 select c.id,c.user_id,c.work_id,w.title,c.kind,c.arguments->>'action' as action,
 c.arguments->>'reviewOf' as parent_id,c.arguments#>>'{data,episodeNumber}' as episode_number,
 coalesce(d.created_at,c.created_at) as event_at,d.reason,
 case when d.decision='APPROVE' then 'approved' when d.decision='REJECT' then 'rejected'
      when d.decision is not null then 'resolved'
      when c.arguments ? 'reviewOf' then 'resubmitted' else 'pending' end as status,
 s.moderation_state='CLEAR' and (s.trashed_at is null or c.arguments->>'action'='restore') as editable
 from authoring.publication_changes c
 join public.works w on w.id=c.work_id
 join authoring.work_state s on s.work_id=w.id and s.author_id=w.author_id
 join public.authors a on a.id=w.author_id and a.auth_user_id=c.user_id
 left join authoring.effective_review_decisions d on d.change_id=c.id
 where not exists(select from authoring.publication_changes n where n.user_id=c.user_id and n.work_id=c.work_id
  and n.arguments ? 'reviewOf' and n.arguments->>'reviewOf'=c.id::text);
revoke all on authoring.review_inbox from public,anon,authenticated,service_role;

create or replace function public.creator_review_dashboard(p_user_id uuid,p_filter text default 'all',
 p_offset integer default 0,p_seen jsonb default '[]')
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not exists(select from public.authors a join auth.users u on u.id=a.auth_user_id
  where u.id=p_user_id and a.status::text='APPROVED' and u.email_confirmed_at is not null
  and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now()))
 or exists(select from public.readers where auth_user_id=p_user_id and status::text<>'ACTIVE')
 or exists(select from public.admin_users where auth_user_id=p_user_id and is_active is distinct from true)
 then return '{"error":"AUTHOR_REQUIRED","status":403}'::jsonb;end if;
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
 with inbox as materialized (
   select i.*,r.seen_status is distinct from i.status as unread from authoring.review_inbox i
   left join authoring.review_receipts r on r.change_id=i.id and r.user_id=i.user_id where i.user_id=p_user_id
 ), filtered as materialized (
   select * from inbox where p_filter='all' or status=p_filter or (p_filter='unread' and unread)
 ), page as (
   select * from filtered order by event_at desc,id desc limit 8 offset p_offset
 )
 select jsonb_build_object('counts',(select jsonb_build_object('all',count(*),'unread',count(*) filter(where unread),
   'pending',count(*) filter(where status='pending'),'approved',count(*) filter(where status='approved'),
   'rejected',count(*) filter(where status='rejected'),'resubmitted',count(*) filter(where status='resubmitted'),
   'resolved',count(*) filter(where status='resolved')) from inbox),
   'total',(select count(*) from filtered),'items',coalesce((select jsonb_agg(jsonb_build_object(
    'id',p.id,'workId',p.work_id::text,'title',p.title,'kind',p.kind,'status',p.status,'unread',p.unread,
    'reviewOf',p.parent_id,'episodeNumber',p.episode_number,'eventAt',p.event_at,'reason',p.reason,
    'edit',case when t.retry is not null then jsonb_build_object('action',p.action,
      'draftId',t.retry#>>'{fields,draftId}','fixed',p.action in ('trash','restore','withdraw','restore-episode')
        or (t.retry#>>'{fields,visibility}') is not distinct from 'PRIVATE') end)
    order by p.event_at desc,p.id desc) from page p join authoring.publication_changes c on c.id=p.id
    cross join lateral (select case when p.editable and p.status='rejected' then authoring.review_retry_fields(c) end retry offset 0) t),'[]'::jsonb))
 into result;
 return result;
end $$;
revoke all on function public.creator_review_dashboard(uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.creator_review_dashboard(uuid,text,integer,jsonb) to service_role;

-- Keep canonical authorization and rehearsal. Prefer the requested review even outside the recent 20.
-- A new cover job explicitly identifies its parent. Episode edits already have a stable draft UUID.
do $patch$
declare def text; spec record;
begin
 for spec in select * from (values
 ('authoring.first_registration_original_works(uuid,text,bigint,jsonb,uuid,text,bigint)',
  $find$order by c.created_at desc,c.id limit 20$find$,
  $new$order by (c.id::text=p_data->>'reviewId') desc,c.created_at desc,c.id limit 20$new$),
 ('authoring.review_change(text,uuid,bigint,jsonb,boolean)',
  $find$k not in ('work','operation','distribution')$find$,
  $new$k not in ('work','operation','distribution','file')$new$),
 ('authoring.review_change(text,uuid,bigint,jsonb,boolean)',
  $find$if args->'data' ? 'reviewOf' then$find$,
  $new$if k='publication' and needs_review and args->>'action'='publish' and args->>'draft' is not null then
   declare parent text;
   begin
    perform 1 from public.authors where auth_user_id=u for update;
    select c.arguments->>'reviewOf' into parent from authoring.publication_changes c
     where c.user_id=u and c.work_id=w and c.kind=k and c.arguments->>'key'=args->>'key';
    if not found then
     select case when d.decision='REJECT' then c.id::text end into parent
     from authoring.publication_changes c left join authoring.publication_change_decisions d on d.change_id=c.id
     where c.user_id=u and c.work_id=w and c.kind='publication' and c.arguments->>'draft'=args->>'draft'
     order by c.created_at desc,c.id desc limit 1;
    end if;
    if parent is not null then args:=args||jsonb_build_object('reviewOf',parent);end if;
   end;
  end if;
  if args->'data' ? 'reviewOf' then$new$)
 ) as patches(signature,needle,replacement)
 loop
  def:=pg_get_functiondef(spec.signature::regprocedure);
  if strpos(def,spec.replacement)>0 then continue;end if;
  if (length(def)-length(replace(def,spec.needle,'')))<>length(spec.needle) then raise exception 'Unexpected review contract %',spec.signature;end if;
  execute replace(def,spec.needle,spec.replacement);
 end loop;
end $patch$;
insert into authoring.migrations(version) values('launch-091') on conflict do nothing;
notify pgrst,'reload schema';
commit;
