-- CF-01. Only operational outcomes live here. Orders, observations, cursors and ledgers are unchanged.
begin;
set local lock_timeout='5s';
create table if not exists authoring.crypto_watch_runs (
 id uuid primary key default gen_random_uuid(),
 stream text not null check(stream in ('ETH','AVAX_C','TRON','SOLANA')),
 started_at timestamptz not null default now(),
 ended_at timestamptz,
 focused boolean not null,
 outcome text check(outcome in ('OK','LIMIT','DENIED','TIMEOUT','PROVIDER','INVALID','INTERRUPTED','DB','BUDGET')),
 retry_at timestamptz,
 failures integer not null default 0 check(failures between 0 and 4)
);
create index if not exists crypto_watch_runs_stream_time on authoring.crypto_watch_runs(stream,started_at desc);
create index if not exists crypto_watch_runs_time on authoring.crypto_watch_runs(started_at);
create index if not exists crypto_watch_open_orders on authoring.crypto_deposit_orders(network,expires_at)
 where status in ('PENDING','EXPIRED');
alter table authoring.crypto_watch_runs enable row level security;
-- No direct access, including service_role. RPCs below are the only entry points.
revoke all on authoring.crypto_watch_runs from public,anon,authenticated,service_role;

create or replace function public.crypto_watch_claim(p_worker text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item record; ticket uuid;
begin
 if p_worker='BSC' then return null; end if;
 if p_worker is null or p_worker not in ('ETH','AVAX_C','HISTORY') then raise exception 'Invalid worker'; end if;
 if not pg_try_advisory_xact_lock(hashtextextended('watch-claim:'||p_worker,0)) then return null; end if;
 -- A killed isolate leaves an unfinished lease. Preserve it as an error, never as a successful scan.
 update authoring.crypto_watch_runs set outcome='INTERRUPTED',ended_at=now()
 where ended_at is null and started_at<=now()-interval '90 seconds';
 delete from authoring.crypto_watch_runs where started_at<now()-interval '3 days';
 for item in
  with candidates as (
   select n.stream,c.position,c.updated_at,
    r.started_at,r.outcome,r.failures,r.retry_at,
    exists(select from authoring.crypto_deposit_orders o where o.network=n.stream
       and o.status in ('PENDING','EXPIRED')
       and o.expires_at>=coalesce(to_timestamp(coalesce(c.position->>'ms',c.position->>'blockTimeMs')::numeric/1000),'-infinity'::timestamptz)
    ) as focused
   from (values('ETH'),('AVAX_C'),('TRON'),('SOLANA')) n(stream)
   left join authoring.crypto_watch_cursors c on c.stream=n.stream
   left join lateral (select * from authoring.crypto_watch_runs w where w.stream=n.stream
     order by w.started_at desc limit 1) r on true
   where n.stream=p_worker or (p_worker='HISTORY' and n.stream in ('TRON','SOLANA'))
  )
  select * from candidates where
    (started_at is null or (outcome is not null and started_at<=now()-interval '45 seconds'))
    and (retry_at is null or retry_at<=now() or (focused and started_at<=now()-interval '110 seconds'))
    and (focused or started_at is null or outcome<>'OK' or position ? 'end'
      or updated_at is null or started_at<=now()-case when stream='AVAX_C' then interval '105 seconds' else interval '225 seconds' end)
  -- One HISTORY run at a time. Reserve a turn for the other chain before its health gate expires.
  order by (started_at is null or started_at<=now()-interval '285 seconds') desc, focused desc, started_at nulls first, stream
  limit 1
 loop
  insert into authoring.crypto_watch_runs(stream,focused,failures) values(item.stream,item.focused,coalesce(item.failures,0)) returning id into ticket;
  return jsonb_build_object('id',ticket,'network',item.stream,'position',item.position,'focused',item.focused);
 end loop;
 return null;
end $$;

create or replace function public.crypto_watch_finish(p_id uuid,p_outcome text,p_retry_seconds integer default 0)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_outcome is null then raise exception 'Missing outcome'; end if;
 update authoring.crypto_watch_runs set ended_at=now(),outcome=p_outcome,
  retry_at=case when p_outcome<>'OK' then now()+make_interval(secs=>greatest(0,least(240,p_retry_seconds),
     case when failures=0 then 45 when failures=1 then 105 else 225 end)) end,
  failures=case when p_outcome='OK' then 0 else least(4,failures+1) end
 where id=p_id and ended_at is null;
 return found;
end $$;
revoke all on function public.crypto_watch_claim(text),public.crypto_watch_finish(uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.crypto_watch_claim(text),public.crypto_watch_finish(uuid,text,integer) to service_role;

create or replace function public.admin_watch_alerts(p_admin uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if (authoring.admin_queue_actor(p_admin)).role::text is distinct from 'SUPER_ADMIN' then
   return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 with latest as (
   select *,coalesce(outcome,case when started_at<=now()-interval '90 seconds' then 'INTERRUPTED' end) as state
   from authoring.crypto_watch_runs where started_at>=now()-interval '24 hours'
 ), stats as (
   select stream,count(state) as attempts,count(state) filter(where state<>'OK') as errors,
    (array_agg(state order by started_at desc) filter(where state is not null))[1] as last_result,
    max(ended_at) filter(where state='OK') as last_ok,
    (array_agg(retry_at order by started_at desc))[1] as retry_at
   from latest group by stream
 ), delayed as (
   select n from authoring.delayed_wallet_networks() n where n<>'BSC'
   union select 'ETH' where not authoring.eth_native_watch_ready()
 ), details as (
   select n.network,n.network='BSC' as paused,n.network in (select * from delayed) as delayed,
     coalesce(s.attempts,0) as attempts,coalesce(s.errors,0) as errors,
     s.last_result as "lastResult",coalesce(s.last_ok,c.updated_at) as "lastSuccess",
     case when s.retry_at>now() then s.retry_at end as "retryAt",
     case when c.stream is not null then greatest(0,floor(extract(epoch from now())-coalesce(c.position->>'ms',c.position->>'blockTimeMs')::numeric/1000)) end as "lagSeconds"
   from (values ('ETH'),('AVAX_C'),('TRON'),('SOLANA'),('BSC')) n(network)
   left join authoring.crypto_watch_cursors c on c.stream=n.network
   left join stats s on s.stream=n.network
 )
 select jsonb_build_object('checkedAt',now(),'delayed',array(select n from delayed order by n),
   'workers',(select jsonb_agg(d) from details d)) into result;
 return result;
end $$;
revoke all on function public.admin_watch_alerts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_watch_alerts(uuid) to service_role;
insert into authoring.migrations(version) values('launch-100') on conflict do nothing;
notify pgrst,'reload schema';
commit;
