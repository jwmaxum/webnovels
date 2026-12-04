begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or to_regprocedure('authoring.stablecoin_contract(text,text)') is null then raise exception 'Reviewed wallet settlement required';end if;
end $$;

-- Existing submitted, approved and paid statements keep their original snapshots.
alter table authoring.settlement_tax_profiles alter column author_share_bps set default 7500;
update authoring.settlement_tax_profiles set author_share_bps=7500 where author_share_bps<>7500;
do $$ declare f regprocedure;src text;begin
 foreach f in array array['public.stage45_generate_statement(uuid,text,uuid,bigint)'::regprocedure,
                          'public.stage45_tax_profile(uuid,text,jsonb)'::regprocedure] loop
  src:=pg_get_functiondef(f);
  if position('coalesce(v_profile.author_share_bps,6250)' in src)>0 then
   execute replace(src,'coalesce(v_profile.author_share_bps,6250)','coalesce(v_profile.author_share_bps,7500)');
  elsif position('coalesce(v_profile.author_share_bps,7500)' in src)=0 then raise exception 'Review share calculation';end if;
 end loop;
end $$;

create table if not exists authoring.wallet_payout_previews(
 id uuid primary key default gen_random_uuid(),user_id uuid not null,statement_id uuid not null,
 request_data jsonb not null, snapshot jsonb not null, expires_at timestamptz not null, confirmed_at timestamptz
);
create index if not exists wallet_preview_expiry on authoring.wallet_payout_previews(expires_at);
alter table authoring.wallet_payout_previews enable row level security;
revoke all on authoring.wallet_payout_previews from public,anon,authenticated,service_role;

create or replace function public.author_wallet_income(p_user uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' set timezone='Asia/Seoul' as $$
declare a bigint; ym text:=p_data->>'periodYm'; start_at timestamptz; result jsonb; args jsonb;
 q authoring.wallet_payout_previews; s authoring.settlement_statements; share integer:=7500; snap jsonb;
begin
 if not authoring.stage45_active_user(p_user) then return '{"error":"ACCOUNT_INACTIVE","status":403}';end if;
 select id into a from public.authors where auth_user_id=p_user and status::text='APPROVED';
 if a is null then return '{"error":"AUTHOR_REQUIRED","status":403}';end if;
 if p_action='income' then
  if coalesce(ym,'') !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then return '{"error":"INVALID_STATEMENT_PERIOD","status":400}';end if;
  start_at:=(ym||'-01')::timestamptz;
  select * into s from authoring.settlement_statements where author_id=a and period_ym=ym;
  if s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then share:=s.author_share_bps;end if;
  -- Allocate remaining whole points by largest fractional share so the sum equals the monthly floor.
  with sales as (
   select e.work_id,e.points_paid points from authoring.episode_entitlements e join public.works w on w.id=e.work_id
    where w.author_id=a and e.revoked_at is null and e.source_type in ('SINGLE','UPGRADE_OWN')
     and e.granted_at>=start_at and e.granted_at<start_at+interval '1 month'
   union all
   select b.work_id,b.paid_points from authoring.bundle_orders b join public.works w on w.id=b.work_id
    where w.author_id=a and b.created_at>=start_at and b.created_at<start_at+interval '1 month'
  ), totals as (
   select w.id,w.title,coalesce(sum(points),0)::numeric gross from public.works w left join sales on work_id=w.id
    where w.author_id=a group by w.id,w.title
  ), split as (
   select *,floor(gross*share/10000) base,mod(gross*share,10000) fraction from totals
  ), amounts as (
   select *,base+case when row_number() over(order by fraction desc,id)<=floor(sum(fraction) over()/10000) then 1 else 0 end earned from split
  )
  select jsonb_build_object('periodYm',ym,'shareBps',share,'grossPoints',coalesce(sum(gross),0)::text,
   'authorPoints',coalesce(sum(earned),0)::text,'works',coalesce(jsonb_agg(jsonb_build_object(
    'id',id::text,'title',title,'grossPoints',gross::text,'authorPoints',earned::text) order by gross desc,id),'[]'))
   into result from amounts;
  return result;
 end if;
 if coalesce(p_action,'') not in ('quote','confirm') then return '{"error":"INVALID_PAYOUT_STATE","status":400}';end if;
 perform authoring.stage45_lock_author(a);
 if p_action='confirm' then
  select * into q from authoring.wallet_payout_previews where id::text=p_data->>'quoteId' and user_id=p_user for update;
  if not found or q.statement_id::text is distinct from p_data->>'statementId' then return '{"error":"QUOTE_CHANGED","status":409}';end if;
  args:=q.request_data;
 else
  args:=p_data;
 end if;
 select * into s from authoring.settlement_statements where author_id=a and id::text=args->>'statementId' for update;
 if not found then return '{"error":"STATEMENT_NOT_FOUND","status":404}';end if;
 if q.confirmed_at is not null then
  if s.stablecoin_quote=q.snapshot->'stablecoin' and s.status in ('PAYOUT_REQUESTED','APPROVED','PAID') then
   return jsonb_build_object('statement',authoring.stage45_statement_json(s),'replayed',true);
  end if;
  return '{"error":"QUOTE_CHANGED","status":409}';
 end if;
 if s.status not in ('ISSUED','CANCELLED') or s.payout_method<>'CRYPTO_WALLET' then return '{"error":"PAYOUT_REISSUE_REQUIRED","status":409}';end if;
 if p_action='confirm' and q.expires_at<=clock_timestamp() then return '{"error":"QUOTE_EXPIRED","status":409}';end if;
 if p_action='quote' then
  -- Refresh an editable statement first, including late sales and changes to the registered wallet.
  result:=public.stage45_generate_statement(p_user,s.period_ym,s.idempotency_key);
  if result?'error' then return result;end if;
  -- Rehearse the exact wallet, tax, minimum and price checks. Roll back the request
  -- and audit write together. The local result survives the PL/pgSQL subtransaction.
  begin
   result:=public.stage45_payout_workflow(p_user,'request',args);
   raise exception using errcode='P6501';
  exception when sqlstate 'P6501' then null;
  end;
 else
  result:=public.stage45_payout_workflow(p_user,'request',args);
 end if;
 if result?'error' then return result;end if;
 snap:=result->'statement';
 if snap->>'status' is distinct from 'PAYOUT_REQUESTED' or snap#>>'{stablecoin,amountAtomic}' is null then raise exception 'Invalid payout snapshot';end if;
 -- Request timestamps may change. All financial fields and the exact recipient must match.
 snap:=jsonb_build_object('stablecoin',snap->'stablecoin','grossPoints',snap->'grossPoints','grossKrw',snap->'grossKrw',
  'share',snap->'authorShareBps','tax',snap->'taxEntityType','income',snap->'incomeTaxKrw','local',snap->'localTaxKrw','vat',snap->'vatKrw');
 if p_action='quote' then
  delete from authoring.wallet_payout_previews where expires_at<now()-interval '1 day' or
   (user_id=p_user and statement_id=s.id and confirmed_at is null);
  insert into authoring.wallet_payout_previews(user_id,statement_id,request_data,snapshot,expires_at)
   values(p_user,s.id,args,snap,(args->>'quotedAt')::timestamptz+interval '5 minutes') returning * into q;
  return jsonb_build_object('quoteId',q.id,'expiresAt',q.expires_at,'stablecoin',snap->'stablecoin','statementId',s.id,'breakdown',snap-'stablecoin');
 end if;
 if snap is distinct from q.snapshot or q.expires_at<=clock_timestamp() then raise exception using errcode='P6502';end if;
 update authoring.wallet_payout_previews set confirmed_at=now() where id=q.id;
 return result;
exception when sqlstate 'P6502' then
 -- A different wallet, amount or expired preview must never leave a submitted request.
 return '{"error":"QUOTE_CHANGED","status":409}';
end $$;
revoke all on function public.author_wallet_income(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.author_wallet_income(uuid,text,jsonb) to service_role;
insert into authoring.migrations(version) values('launch-065') on conflict do nothing;
commit;
