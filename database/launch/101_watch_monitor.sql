-- CF-02. Isolated operational state. The polling role can never edit a payment through these functions.
begin;
set local lock_timeout='5s';

create table if not exists authoring.watch_ops (
 singleton boolean primary key default true check(singleton),
 tick uuid, checked_at timestamptz, finished_at timestamptz,
 audit_key text, audit text, audited_at timestamptz,
 metrics jsonb, sample jsonb, analytics_error boolean default false,
 mail_enabled boolean default false, last_mail timestamptz
);
create table if not exists authoring.watch_incidents (
 network text primary key check(network in ('ETH','AVAX_C','TRON','SOLANA')),
 incident uuid not null default gen_random_uuid(),
 started_at timestamptz not null default now(), sent_at timestamptz, failed_at timestamptz
);
alter table authoring.watch_ops enable row level security;
alter table authoring.watch_incidents enable row level security;
revoke all on authoring.watch_ops,authoring.watch_incidents from public,anon,authenticated,service_role;
insert into authoring.watch_ops(singleton) values(true) on conflict do nothing;

-- A read-only projection. Never expose payment evidence to the admin health API.
create or replace function authoring.watch_first_receipt() returns jsonb
language sql stable set search_path='' as $$
 select case when not ledger_matches then jsonb_build_object('state',
    case when order_id is not null or credits>0 then 'MISMATCH' when observations>0 then 'OBSERVED' else 'WAITING' end)
 else jsonb_build_object('state','PENDING','order',order_id,'asset',asset_code,'hash',tx_hash,
     'units',received_units::text,'sender',from_address,'recipient',to_address,'points',total_points) end
 from authoring.first_crypto_topup_audit
$$;
revoke all on function authoring.watch_first_receipt() from public,anon,authenticated,service_role;

create or replace function public.watch_ops_tick(p_mail boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s authoring.watch_ops; receipt jsonb; due jsonb; delayed text[];
begin
 select * into strict s from authoring.watch_ops for update;
 if s.checked_at>now()-interval '3 minutes' then return null; end if;
 delayed:=array(select n from authoring.delayed_wallet_networks() n where n<>'BSC'
   union select 'ETH' where not authoring.eth_native_watch_ready());
 delete from authoring.watch_incidents where not(network=any(delayed))
   or (sent_at is null and s.checked_at<now()-interval '12 minutes');
 insert into authoring.watch_incidents(network) select unnest(delayed) on conflict do nothing;
 -- One message per persistent incident, max one message per hour across all chains.
 if p_mail and (s.last_mail is null or s.last_mail<=now()-interval '1 hour') then
  select jsonb_build_object('id',incident,'network',network,'since',started_at) into due
   from authoring.watch_incidents where sent_at is null and started_at<=now()-interval '10 minutes'
    and (failed_at is null or failed_at<=now()-interval '15 minutes') order by started_at,network limit 1;
 end if;

 receipt:=authoring.watch_first_receipt();
 if receipt->>'state'<>'PENDING' then
  s.audit:=receipt->>'state';s.audited_at:=now();s.audit_key:=null;receipt:=null;
 elsif s.audit_key is distinct from md5(receipt::text) then
  s.audit_key:=md5(receipt::text);s.audit:='PENDING';s.audited_at:=null;
 elsif s.audit='MATCHED' or (s.audit='MISMATCH' and s.audited_at>now()-interval '1 hour') then
  receipt:=null;
 end if;
 update authoring.watch_ops set tick=gen_random_uuid(),checked_at=now(),mail_enabled=coalesce(p_mail,false),
   audit=s.audit,audit_key=s.audit_key,audited_at=s.audited_at returning tick into s.tick;
 return jsonb_build_object('ticket',s.tick,'incident',due,'receipt',receipt,
   'needsMetrics',s.metrics is null or (s.metrics->>'end')::timestamptz<now()-interval '1 hour');
end $$;

create or replace function public.watch_ops_finish(p_ticket uuid,p_incident uuid,p_sent boolean,p_audit text,p_analytics_error boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare s authoring.watch_ops;
begin
 select * into s from authoring.watch_ops where tick=p_ticket and checked_at>now()-interval '3 minutes' for update;
 if not found then return false; end if;
 if p_incident is not null then
  update authoring.watch_incidents set sent_at=case when p_sent then now() end,
    failed_at=case when p_sent then null else now() end
    where incident=p_incident and sent_at is null and started_at<=now()-interval '10 minutes';
  if found and p_sent then s.last_mail:=now(); end if;
 end if;
 if p_audit in ('MATCHED','MISMATCH','RETRY') and s.audit_key=md5(authoring.watch_first_receipt()::text) then
  s.audit:=p_audit;s.audited_at:=now();
 end if;
 update authoring.watch_ops set tick=null,finished_at=now(),audit=s.audit,audited_at=s.audited_at,last_mail=s.last_mail,
    analytics_error=coalesce(p_analytics_error,analytics_error);
 return true;
end $$;

-- Store only approved aggregate counters. Private requests and account identifiers never enter the snapshot.
create or replace function public.watch_ops_metrics(p_kind text,p_report jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare r jsonb; stamp timestamptz; labels text[]; clean jsonb:='[]'; row_name text;
begin
 if p_kind='cpu' then labels:=array['song-food','webnovels-wallet-eth','webnovels-wallet-avax-c','webnovels-wallet-bsc','webnovels-wallet-history','webnovels-wallet-ops','webnovels-authoring-scheduler','webnovels-image-processor','pages-worker--webnovels-production'];
 elsif p_kind='sample' then labels:=array['mutation','platform','framework','missing','home','catalogue','page'];
 else raise exception 'Unknown report'; end if;
 stamp:=(p_report->>'end')::timestamptz;
 if stamp is null or stamp not between now()-interval '20 minutes' and now()+interval '1 minute'
  or jsonb_typeof(p_report->'rows') is distinct from 'array' or jsonb_array_length(p_report->'rows') not between 1 and cardinality(labels)
 then raise exception 'Invalid report'; end if;
 for r in select value from jsonb_array_elements(p_report->'rows') loop
  row_name:=r->>'name';
  if row_name is null or not(row_name=any(labels)) or clean @> jsonb_build_array(jsonb_build_object('name',row_name))
   or not (r ?& array['requests','exceeded','p50','p99'])
   or jsonb_typeof(r->'requests')<>'number' or jsonb_typeof(r->'exceeded')<>'number'
   or jsonb_typeof(r->'p50')<>'number' or jsonb_typeof(r->'p99')<>'number'
   or (r->>'requests')::bigint<1 or (r->>'exceeded')::bigint not between 0 and (r->>'requests')::bigint
   or (r->>'p50')::numeric<0 or (r->>'p99')::numeric<(r->>'p50')::numeric
  then raise exception 'Invalid counters'; end if;
  clean:=clean||jsonb_build_object('name',row_name,'requests',r->'requests','exceeded',r->'exceeded','p50',r->'p50','p99',r->'p99');
 end loop;
 if p_kind='cpu' then
  update authoring.watch_ops set metrics=jsonb_build_object('end',stamp,'rows',clean),analytics_error=false
   where metrics is null or (metrics->>'end')::timestamptz<stamp;
 else
  update authoring.watch_ops set sample=jsonb_build_object('end',stamp,'rows',clean)
   where sample is null or (sample->>'end')::timestamptz<stamp;
 end if;
 return found;
end $$;

-- Keep the existing API and its server-side SUPER_ADMIN check.
do $$ begin
 if to_regprocedure('authoring.admin_watch_alerts(uuid)') is null then
  alter function public.admin_watch_alerts(uuid) set schema authoring;
 end if;
end $$;
revoke all on function authoring.admin_watch_alerts(uuid) from public,anon,authenticated,service_role;
create or replace function public.admin_watch_alerts(p_admin uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare base jsonb;
begin
 base:=authoring.admin_watch_alerts(p_admin);
 if base is null or base ? 'error' then return base; end if;
 return base||jsonb_build_object('operations',(select jsonb_build_object(
  'checkedAt',finished_at,'audit',audit,'auditedAt',audited_at,'metrics',metrics,'sample',sample,
  'analyticsError',analytics_error,'mailEnabled',mail_enabled,'lastMail',last_mail,
  'incidents',coalesce((select jsonb_agg(jsonb_build_object('network',network,'since',started_at,
   'sent',sent_at,'failed',failed_at)) from authoring.watch_incidents),'[]'::jsonb)
 ) from authoring.watch_ops));
end $$;
revoke all on function public.watch_ops_tick(boolean),public.watch_ops_finish(uuid,uuid,boolean,text,boolean),
 public.watch_ops_metrics(text,jsonb),public.admin_watch_alerts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.watch_ops_tick(boolean),public.watch_ops_finish(uuid,uuid,boolean,text,boolean),
 public.watch_ops_metrics(text,jsonb),public.admin_watch_alerts(uuid) to service_role;
insert into authoring.migrations(version) values('launch-101') on conflict do nothing;
notify pgrst,'reload schema';
commit;
