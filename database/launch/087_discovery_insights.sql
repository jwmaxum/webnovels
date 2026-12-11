begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select from authoring.migrations where version='launch-086') then raise exception 'Reviewed launch-086 required'; end if;
end $$;

-- A read-only snapshot. No new tracking, impressions, identifiers or individual reading histories are returned.
create or replace function public.admin_discovery_insights(p_user uuid,p_measure boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb; display jsonb; catalog jsonb; retention jsonb:='{"status":"off"}'; base int; returned int;
begin
 a:=public.launch_account_actor(p_user)->'admin';
 if a->>'is_active' is distinct from 'true' or not coalesce(a->>'role'='SUPER_ADMIN' or a->'permissions'?'CURATION_WRITE',false)
 then return '{"error":"ADMIN_FORBIDDEN","status":403}'; end if;
 display:=public.site_display_public('{}');
 with works as materialized (
 select r.work_id,w.author_id,r.ranking_readers,r.first_published_at,r.last_published_at from authoring.stage18_work_rows(now()) r
 join public.works w on w.id=r.work_id where r.episode_count>0
 ), slots as (
 select distinct j->>'id' id from jsonb_array_elements(coalesce(display->'home'->'featured','[]')) j
 where exists(select from jsonb_array_elements(display->'blocks') b where b->>'key'='recommendations' and (b->>'enabled')::boolean)
 union select display->'home'->'hero'->>'id' where exists(select from jsonb_array_elements(display->'blocks') b where b->>'key'='hero' and (b->>'enabled')::boolean)
 ), authors as (select author_id,count(*) n from works join slots on work_id::text=id group by author_id)
 select jsonb_build_object('works',count(*),'ranked',count(*) filter(where ranking_readers>=5),
 'newWorks',count(*) filter(where first_published_at>now()-interval '7 days'),
 'priorNew',count(*) filter(where first_published_at>now()-interval '14 days' and first_published_at<=now()-interval '7 days'),
 'updated',count(*) filter(where last_published_at>now()-interval '7 days'),
 'picks',(select coalesce(sum(n),0) from authors),'authors',(select count(*) from authors),
 'topShare',(select round(100.0*max(n)/nullif(sum(n),0)) from authors)) into catalog from works;
 if p_measure and to_regprocedure('growth.measurement_eligible(uuid,timestamp with time zone)') is not null
   and to_regclass('growth.preferences') is not null then
  with activity as (
   select e.user_id,bool_or(e.created_at<now()-interval '7 days') prev,bool_or(e.created_at>=now()-interval '7 days') cur
   from authoring.reader_events_v2 e join growth.preferences p on p.user_id=e.user_id
   join public.works w on w.id=e.work_id
   where e.created_at>=now()-interval '14 days' and e.created_at<=now() and e.event_type in ('OPEN','COMPLETE')
    and p.measurement_since<=now()-interval '14 days' and growth.measurement_eligible(e.user_id,now())
    and not exists(select from public.authors a2 where a2.id=w.author_id and a2.auth_user_id=e.user_id)
   group by e.user_id)
  select count(*) filter(where prev),count(*) filter(where prev and cur) into base,returned from activity;
  retention:=case when base<5 or returned between 1 and 4 or base-returned between 1 and 4 then '{"status":"small"}'::jsonb else
   jsonb_build_object('status','ready','previous',base,'returned',returned,'percent',round(100.0*returned/nullif(base,0))) end;
 end if;
 return jsonb_build_object('asOf',now(),'catalog',catalog,'retention',retention);
end $$;
revoke all on function public.admin_discovery_insights(uuid,boolean) from public,anon,authenticated;
grant execute on function public.admin_discovery_insights(uuid,boolean) to service_role;
insert into authoring.migrations(version) values('launch-087') on conflict do nothing;
notify pgrst,'reload schema';
commit;
