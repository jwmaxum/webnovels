-- CF-03. Authenticated notifications can only wake a bounded canonical scan.
begin;
set local lock_timeout='5s';

create table if not exists authoring.watch_hook_channels (
 network text primary key check(network in ('ETH','AVAX_C','SOLANA')),
 configured_at timestamptz, last_received timestamptz, last_candidate timestamptz, last_probe timestamptz
);
create table if not exists authoring.watch_hook_events (
 network text references authoring.watch_hook_channels(network),
 digest text not null check(digest ~ '^[0-9a-f]{64}$'),
 received_at timestamptz not null default now(),
 primary key(network,digest)
);
create index if not exists watch_hook_expiry on authoring.watch_hook_events(received_at);
alter table authoring.watch_hook_channels enable row level security;
alter table authoring.watch_hook_events enable row level security;
revoke all on authoring.watch_hook_channels,authoring.watch_hook_events from public,anon,authenticated,service_role;
insert into authoring.watch_hook_channels(network) values ('ETH'),('AVAX_C'),('SOLANA') on conflict do nothing;
create index if not exists crypto_detected_per_network on authoring.crypto_observations(network,created_at desc);

-- No addresses, transaction amounts, unverified hashes, payloads or keys stored.
create or replace function public.crypto_watch_signal(p_network text,p_digest text,p_kind text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_network is null or p_network not in ('ETH','AVAX_C','SOLANA') or
    p_kind is null or p_kind not in ('INBOUND','IGNORED','PROBE') or
    p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then raise exception 'Invalid signal'; end if;
 insert into authoring.watch_hook_events(network,digest) values(p_network,p_digest) on conflict do nothing;
 if not found then return false; end if;
 update authoring.watch_hook_channels set
   last_received=case when p_kind='PROBE' then last_received else greatest(last_received,now()) end,
   last_candidate=case when p_kind='INBOUND' then greatest(last_candidate,now()) else last_candidate end,
   last_probe=case when p_kind='PROBE' then greatest(last_probe,now()) else last_probe end
 where network=p_network;
 return p_kind='INBOUND';
end $$;

-- Cron and hooks share the existing lease and backoff. Warm scans cover delayed finality.
create or replace function public.crypto_watch_claim(p_worker text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item record; ticket uuid; target text;
begin
 if p_worker in ('HOOK_ETH','HOOK_AVAX_C','HOOK_SOLANA') then
  target:=substr(p_worker,6);
  p_worker:=case when target='SOLANA' then 'HISTORY' else target end;
 end if;
 if p_worker='BSC' then return null; end if;
 if p_worker is null or p_worker not in ('ETH','AVAX_C','HISTORY') then raise exception 'Invalid worker'; end if;
 if not pg_try_advisory_xact_lock(hashtextextended('watch-claim:'||p_worker,0)) then return null; end if;
 -- A killed isolate leaves an unfinished lease. Preserve it as an error, never as a successful scan.
 update authoring.crypto_watch_runs set outcome='INTERRUPTED',ended_at=now()
 where ended_at is null and started_at<=now()-interval '90 seconds';
 if p_worker='HISTORY' then delete from authoring.watch_hook_events where received_at<now()-interval '24 hours'; end if;
 delete from authoring.crypto_watch_runs where started_at<now()-interval '3 days';
 for item in
  with candidates as (
   select n.stream,c.position,c.updated_at,
    r.started_at,r.outcome,r.failures,r.retry_at,
    coalesce(h.last_candidate>now()-interval '5 minutes',false) as warm,
    coalesce(h.last_candidate>coalesce(r.started_at,'-infinity') and h.last_candidate>now()-interval '5 minutes',false) as wake,
    exists(select from authoring.crypto_deposit_orders o where o.network=n.stream
       and o.status in ('PENDING','EXPIRED')
       and o.expires_at>=coalesce(to_timestamp(coalesce(c.position->>'ms',c.position->>'blockTimeMs')::numeric/1000),'-infinity'::timestamptz)
    ) as focused
   from (values('ETH'),('AVAX_C'),('TRON'),('SOLANA')) n(stream)
   left join authoring.watch_hook_channels h on h.network=n.stream
   left join authoring.crypto_watch_cursors c on c.stream=n.stream
   left join lateral (select * from authoring.crypto_watch_runs w where w.stream=n.stream
     order by w.started_at desc limit 1) r on true
   where n.stream=p_worker or (p_worker='HISTORY' and n.stream in ('TRON','SOLANA'))
  )
  select * from candidates where
    (target is null or (stream=target and wake)) and
    (started_at is null or (outcome is not null and started_at<=now()-interval '45 seconds'))
    and (retry_at is null or retry_at<=now() or (focused and started_at<=now()-interval '110 seconds'))
    and (warm or focused or started_at is null or outcome<>'OK' or position ? 'end'
      or updated_at is null or started_at<=now()-case when stream='AVAX_C' then interval '105 seconds' else interval '225 seconds' end)
  -- One HISTORY run at a time. Reserve a turn for the other chain before its health gate expires.
  order by (started_at is null or started_at<=now()-interval '285 seconds') desc, focused desc, started_at nulls first, stream
  limit 1
 loop
  insert into authoring.crypto_watch_runs(stream,focused,failures) values(item.stream,item.focused or item.warm,coalesce(item.failures,0)) returning id into ticket;
  return jsonb_build_object('id',ticket,'network',item.stream,'position',item.position,'focused',item.focused or item.warm);
 end loop;
 return null;
end $$;

do $$ begin
 if to_regprocedure('authoring.admin_watch_with_ops(uuid)') is null then
  alter function public.admin_watch_alerts(uuid) rename to admin_watch_with_ops;
  alter function public.admin_watch_with_ops(uuid) set schema authoring;
 end if;
end $$;
-- Keep the CF-02 wrapper and its original access check private.
revoke all on function authoring.admin_watch_with_ops(uuid) from public,anon,authenticated,service_role;
create or replace function public.admin_watch_alerts(p_admin uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare base jsonb;
begin
 base:=authoring.admin_watch_with_ops(p_admin);
 if base is null or base ? 'error' then return base; end if;
 return base||jsonb_build_object('webhooks',(
  select jsonb_agg(jsonb_build_object(
    'network',n.name,'configuredAt',h.configured_at,'lastReceived',h.last_received,
    'lastCandidate',h.last_candidate,'lastProbe',h.last_probe,
    'lastDeposit',(select max(o.created_at) from authoring.crypto_observations o where o.network=n.name),
    'pending',coalesce(h.last_candidate>now()-interval '3 days' and not exists(
      select from authoring.crypto_watch_runs r where r.stream=n.name and r.started_at>=h.last_candidate and r.outcome='OK'),false)
  ) order by n.name)
  from (values ('ETH'),('AVAX_C'),('SOLANA'),('TRON')) n(name)
  left join authoring.watch_hook_channels h on h.network=n.name));
end $$;
revoke all on function public.crypto_watch_signal(text,text,text),public.crypto_watch_claim(text),public.admin_watch_alerts(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.crypto_watch_signal(text,text,text),public.crypto_watch_claim(text),public.admin_watch_alerts(uuid) to service_role;
insert into authoring.migrations(version) values('launch-103') on conflict do nothing;
notify pgrst,'reload schema';
commit;
