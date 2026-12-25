-- QA-04. Only change scheduling. The ledger, evidence and cursor CAS stay untouched.
begin;
set local lock_timeout='5s';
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
    and (warm or focused or started_at is null or outcome<>'OK' or position ? 'end' or position ? 'catchUp'
      or updated_at is null or updated_at<=now()-interval '5 minutes'
      -- Leave room for cron jitter, history sharing and retries before the 8 minute health gate.
      or started_at<=now()-case stream when 'AVAX_C' then interval '165 seconds'
        when 'TRON' then interval '225 seconds' else interval '285 seconds' end)
  -- One HISTORY run at a time. Reserve a turn for the other chain before its health gate expires.
  order by (started_at is null or started_at<=now()-interval '285 seconds') desc,
    wake desc, focused desc, warm desc, started_at nulls first, stream
  limit 1
 loop
  insert into authoring.crypto_watch_runs(stream,focused,failures) values(item.stream,item.focused or item.warm,coalesce(item.failures,0)) returning id into ticket;
  return jsonb_build_object('id',ticket,'network',item.stream,'position',item.position,'focused',item.focused or item.warm);
 end loop;
 return null;
end $$;
revoke all on function public.crypto_watch_claim(text) from public,anon,authenticated,service_role;
grant execute on function public.crypto_watch_claim(text) to service_role;
insert into authoring.migrations(version) values('launch-118') on conflict do nothing;
notify pgrst,'reload schema';
commit;
