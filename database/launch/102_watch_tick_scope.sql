-- PostgREST enforces safe updates on the production API role. Keep the guard enabled.
begin;
set local lock_timeout='5s';

create or replace function public.watch_ops_tick(p_mail boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s authoring.watch_ops; receipt jsonb; due jsonb; delayed text[];
begin
 select * into strict s from authoring.watch_ops where singleton for update;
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
   audit=s.audit,audit_key=s.audit_key,audited_at=s.audited_at where singleton returning tick into s.tick;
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
    analytics_error=coalesce(p_analytics_error,analytics_error) where singleton and tick=p_ticket;
 return found;
end $$;

revoke all on function public.watch_ops_tick(boolean),public.watch_ops_finish(uuid,uuid,boolean,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.watch_ops_tick(boolean),public.watch_ops_finish(uuid,uuid,boolean,text,boolean) to service_role;
insert into authoring.migrations(version) values('launch-102') on conflict do nothing;
notify pgrst,'reload schema';
commit;
