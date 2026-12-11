begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-092') then raise exception 'Reviewed launch-092 required'; end if;
end $$;

-- No reader identifier or browsing history is stored in the trend.
create table if not exists authoring.follow_coverage(
 singleton boolean primary key check(singleton), started_at timestamptz not null);
create table if not exists authoring.work_follow_counts(
 work_id bigint not null references public.works(id) on delete cascade, day date not null,
 opening bigint not null default 0, gained bigint not null default 0, lost bigint not null default 0,
 primary key(work_id,day));
alter table authoring.follow_coverage enable row level security;
alter table authoring.work_follow_counts enable row level security;
revoke all on authoring.follow_coverage,authoring.work_follow_counts from public,anon,authenticated,service_role;
lock table authoring.reader_favorites in share row exclusive mode;
with first_install as (insert into authoring.follow_coverage values(true,clock_timestamp())
 on conflict do nothing returning (started_at at time zone 'Asia/Seoul')::date as day)
insert into authoring.work_follow_counts(work_id,day,opening)
 select f.work_id,i.day,count(*) from first_install i cross join authoring.reader_favorites f
 join public.works w on w.id=f.work_id join public.authors a on a.id=w.author_id
 where f.user_id is distinct from a.auth_user_id group by f.work_id,i.day;
create or replace function authoring.count_work_follow() returns trigger
 language plpgsql security definer set search_path='' as $$
declare wid bigint; uid uuid;
begin
 if tg_op='INSERT' then wid:=new.work_id;uid:=new.user_id;else wid:=old.work_id;uid:=old.user_id;end if;
 if exists(select from public.works w join public.authors a on a.id=w.author_id
  where w.id=wid and a.auth_user_id is distinct from uid) then
  insert into authoring.work_follow_counts as c(work_id,day,gained,lost) values
  (wid,(clock_timestamp() at time zone 'Asia/Seoul')::date,(tg_op='INSERT')::int,(tg_op='DELETE')::int)
  on conflict(work_id,day) do update set gained=c.gained+excluded.gained,lost=c.lost+excluded.lost;
 end if;
 return null;
end $$;
revoke all on function authoring.count_work_follow() from public,anon,authenticated,service_role;
drop trigger if exists count_follow on authoring.reader_favorites;
create trigger count_follow after insert or delete on authoring.reader_favorites for each row execute function authoring.count_work_follow();

-- A rate is withheld if either side of the ratio would single out 1–4 people.
create or replace function authoring.serial_rate(n bigint,k bigint) returns numeric
 language sql immutable set search_path='' as $$
 select case when n>=5 and k not between 1 and 4 and n-k not between 1 and 4
  then round(100.0*k/nullif(n,0),1) end $$;
revoke all on function authoring.serial_rate(bigint,bigint) from public,anon,authenticated,service_role;

create or replace function public.creator_serial_report(p_user uuid,p_month text,p_work bigint,
 p_page int,p_episode_page int,p_measure boolean,p_finance boolean)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='Asia/Seoul' as $$
declare aid bigint; lo timestamptz; hi timestamptz; ym text:=coalesce(p_month,to_char(now(),'YYYY-MM'));
 income jsonb; works jsonb; wid bigint; work_total int; epn int; eps jsonb; rates jsonb:='{}'; returns_map jsonb:='{}'; trend jsonb;
 coverage timestamptz; reviews jsonb; settlement jsonb; paid jsonb; net bigint; s authoring.settlement_statements;
 measuring boolean:=coalesce(p_measure,false) and to_regclass('growth.preferences') is not null and
  to_regprocedure('growth.measurement_eligible(uuid,timestamp with time zone)') is not null;
begin
 if not authoring.review_owner_active(p_user) then return '{"error":"AUTHOR_REQUIRED","status":403}';end if;
 if ym !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' or ym>to_char(now(),'YYYY-MM')
 or p_page is null or p_episode_page is null or p_page not between 0 and 100000 or p_episode_page not between 0 and 100000
 then return '{"error":"INVALID_ANALYTICS_QUERY","status":400}';end if;
 select id into strict aid from public.authors where auth_user_id=p_user and status::text='APPROVED';
 if p_work is not null and not exists(select from public.works where id=p_work and author_id=aid)
 then return '{"error":"WORK_NOT_FOUND","status":404}';end if;
 lo:=(ym||'-01')::timestamptz;hi:=lo+interval '1 month';
 income:=public.author_wallet_income(p_user,'income',jsonb_build_object('periodYm',ym));
 if income?'error' then return income;end if;
 select count(*) into work_total from public.works where author_id=aid;
 with page as materialized (select id,title from public.works where author_id=aid order by id desc limit 10 offset 10*p_page),
 views as (select e.work_id,count(distinct(e.episode_id,e.user_id,e.bucket)) val from authoring.reader_events_v2 e
 join page p on p.id=e.work_id where e.created_at>=lo and e.created_at<hi and e.user_id<>p_user and e.event_type in ('OPEN','COMPLETE') group by 1),
 sales as (select e.work_id,count(*) val from authoring.episode_entitlements e join page p on p.id=e.work_id
 where e.revoked_at is null and e.source_type in ('SINGLE','UPGRADE_OWN') and e.points_paid>0 and e.granted_at>=lo and e.granted_at<hi group by 1
 union all select b.work_id,sum(cardinality(b.episode_ids)) from authoring.bundle_orders b join page p on p.id=b.work_id
 where b.paid_points>0 and b.created_at>=lo and b.created_at<hi group by 1)
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id::text,'title',p.title,'views',coalesce(v.val,0)::text,
 'purchases',coalesce((select sum(val) from sales where work_id=p.id),0)::text,
 'earned',i->>'authorPoints') order by p.id desc),'[]') into works from page p left join views v on v.work_id=p.id
 left join jsonb_array_elements(income->'works') i on i->>'id'=p.id::text;
 wid:=coalesce(p_work,(works->0->>'id')::bigint);
 select count(*) into epn from public.episodes e left join authoring.publication_heads h on h.episode_id=e.id where e.work_id=wid and (h.version_id is not null or e.status::text='PUBLISHED');
 select coalesce(jsonb_agg(to_jsonb(x) order by x.number),'[]') into eps from
  (select e.id::text id,e.episode_number number,coalesce(v.title,e.title) title from public.episodes e
   left join authoring.publication_heads h on h.episode_id=e.id left join authoring.publication_versions v on v.id=h.version_id
   where e.work_id=wid and (h.version_id is not null or e.status::text='PUBLISHED') order by e.episode_number,e.id limit 20 offset 20*p_episode_page) x;
 -- Editorial funnel. The next published episode must already exist when the cohort starts.
 with sequence as (select e.id,lead(e.id) over seq next_id,
  lead(coalesce(h.published_at,(to_jsonb(e)->>'published_at')::timestamptz)) over seq next_at
  from public.episodes e left join authoring.publication_heads h on h.episode_id=e.id
  where e.work_id=wid and (h.version_id is not null or e.status::text='PUBLISHED')
  window seq as (order by e.episode_number,e.id)), cohort as (
  select e.episode_id,e.user_id,min(e.created_at) t from authoring.reader_events_v2 e
  join jsonb_array_elements(eps) ep on (ep->>'id')::bigint=e.episode_id
  where e.work_id=wid and e.user_id<>p_user and e.event_type in ('OPEN','COMPLETE') and e.created_at>=lo and e.created_at<hi group by 1,2),
 totals as (select c.episode_id,count(*) n,count(*) filter(where not exists(select from authoring.reader_events_v2 later
  where later.episode_id=sq.next_id and later.work_id=wid and later.user_id=c.user_id
  and later.event_type in ('OPEN','COMPLETE') and later.created_at between c.t and c.t+interval '7 days')) k
  from cohort c join sequence sq on sq.id=c.episode_id where sq.next_at<=c.t and c.t+interval '7 days'<=now() group by 1)
 select coalesce(jsonb_object_agg(episode_id,authoring.serial_rate(n,k)),'{}') into rates from totals;
 if measuring and jsonb_array_length(eps)>0 then
  with starts as materialized (select e.episode_id,e.user_id,min(e.created_at) t
   from authoring.reader_events_v2 e join jsonb_array_elements(eps) ep on (ep->>'id')::bigint=e.episode_id
   join growth.preferences g on g.user_id=e.user_id
   where e.work_id=wid and e.user_id<>p_user and e.event_type in ('OPEN','COMPLETE') and e.created_at>=lo and e.created_at<hi
   and g.measurement_since<=lo and growth.measurement_eligible(e.user_id,now()) group by 1,2),
  observations as (select c.episode_id,c.user_id,
   bool_or(e.created_at::date>c.t::date) revisited
   from starts c join authoring.reader_events_v2 e on e.user_id=c.user_id and e.episode_id=c.episode_id and e.work_id=wid
   and e.event_type in ('OPEN','COMPLETE') and e.created_at between c.t and c.t+interval '7 days'
   where c.t+interval '7 days'<=now() group by 1,2),
  stats as (select episode_id,
   authoring.serial_rate(count(*),count(*) filter(where revisited)) revisit from observations group by 1)
  select coalesce(jsonb_object_agg(episode_id,revisit),'{}') into returns_map from stats;
 end if;
 select started_at into coverage from authoring.follow_coverage where singleton;
 with days as (select day::date d from generate_series(greatest(lo::date,coverage::date),
  least(hi::date-1,current_date),interval '1 day') day where wid is not null),
 series as (select d,coalesce(c.gained,0) up,coalesce(c.lost,0) down,
  coalesce((select sum(opening+gained-lost) from authoring.work_follow_counts where work_id=wid and day<greatest(lo::date,coverage::date)),0)
   +sum(coalesce(c.opening+c.gained-c.lost,0)) over(order by d) total
  from days left join authoring.work_follow_counts c on c.work_id=wid and c.day=d)
 select coalesce(jsonb_agg(jsonb_build_object('day',d,'joined',up,'left',down,'total',total) order by d),'[]') into trend from series;
 with decisions as materialized (select d.decision,d.reason,extract(epoch from d.created_at-c.created_at)/3600 as hours
  from authoring.publication_changes c join authoring.publication_change_decisions d on d.change_id=c.id
  where c.user_id=p_user and c.work_id=wid and d.created_at>=lo and d.created_at<hi and d.decision in ('APPROVE','REJECT')),
 reasons as (select lower(regexp_replace(btrim(reason),'[[:space:]]+',' ','g')) reason,count(*) times from decisions
  where decision='REJECT' and nullif(btrim(reason),'') is not null group by 1 having count(*)>=2 order by 2 desc,1 limit 5)
 select jsonb_build_object('count',count(*),'hours',round(avg(hours),1),'reasons',
 (select coalesce(jsonb_agg(to_jsonb(r) order by times desc,reason),'[]') from reasons r)) into reviews from decisions;
 if p_finance then
  select * into s from authoring.settlement_statements where author_id=aid and period_ym=ym;
  if s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then net:=s.net_payable_krw;
  else select t.net_payable_krw into net from authoring.stage45_compute_tax(greatest(0, (income->>'authorPoints')::numeric+
   coalesce((select sum(delta_krw) from authoring.settlement_reconciliations where author_id=aid and period_ym=ym),0))::bigint,
   coalesce((select tax_entity_type from authoring.settlement_tax_profiles where author_id=aid),'INDIVIDUAL')) t;end if;
  select coalesce(jsonb_agg(jsonb_build_object('month',period_ym,'paidAt',paid_at,'netKrw',net_payable_krw::text,
   'amountAtomic',stablecoin_transfer->>'amountAtomic','currency',payout_currency,'network',payout_network) order by paid_at desc),'[]')
   into paid from authoring.settlement_statements where author_id=aid and status='PAID' and paid_at>=lo and paid_at<hi;
  settlement:=jsonb_build_object('estimatedKrw',net::text,'quotedAtomic',case when s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then s.stablecoin_quote->>'amountAtomic' end,'currency',s.payout_currency,'paid',paid);
 end if;
 return jsonb_build_object('month',ym,'works',works,'workCount',work_total,'workId',wid::text,'episodes',eps,'episodeCount',epn,
  'measuring',measuring,'dropout',rates,'revisit',returns_map,'coverage',coverage,'trend',trend,'reviews',reviews,'settlement',settlement);
end $$;
revoke all on function public.creator_serial_report(uuid,text,bigint,int,int,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.creator_serial_report(uuid,text,bigint,int,int,boolean,boolean) to service_role;
insert into authoring.migrations(version) values('launch-093') on conflict do nothing;
notify pgrst,'reload schema';
commit;
