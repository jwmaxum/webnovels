-- QA-03. A shared card list is only reusable after checking current public heads.
begin;
set local lock_timeout='4s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
    or not exists(select from authoring.migrations where version='launch-113') then
  raise exception 'Verified launch-113 required';
 end if;
end $$;

create or replace function public.qa03_public_home(p_stage38 boolean,p_display boolean,p_revision text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rev text; catalog jsonb; display_doc jsonb; managed boolean:=false;
begin
 if public.new_serials_ready() is not true then return jsonb_build_object('ready',false); end if;
 -- The live visibility predicates include restrictions, author state and takedowns.
 -- Cover, title, distribution and episode changes invalidate a cached projection.
 select md5(jsonb_build_array(p_stage38,jsonb_agg(jsonb_build_array(w.id,w.xmin::text,d.xmin::text,
   case when p_stage38 then (select jsonb_agg(e.item order by e.episode_id)
      from authoring.stage38_episode_rows(w.id,now(),false) e)
   else (select jsonb_agg(e.item order by e.episode_id)
      from authoring.stage18_episode_rows(w.id,now()) e) end) order by w.id))::text)
 into rev from public.works w left join authoring.work_distribution d on d.work_id=w.id
 where (w.published_at is null or w.published_at<=now())
   and case when p_stage38 then authoring.stage38_work_visible(w.id,false)
            else authoring.stage18_work_visible(w.id) end;
 if rev is distinct from p_revision then
  catalog:=case when p_stage38 then public.stage38_catalog(null,'home','{}'::jsonb)
                else public.stage18_catalog('home','{}'::jsonb) end;
 end if;
 -- CMS schedules and editorial overrides are never cached.
 if p_display then
  managed:=public.site_display_ready() is true;
  if managed then display_doc:=public.site_display_public('{"offset":0,"type":"ALL"}'::jsonb); end if;
 end if;
 return jsonb_build_object('ready',true,'revision',rev,'catalog',catalog,'managed',managed,'display',display_doc);
end $$;
revoke all on function public.qa03_public_home(boolean,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.qa03_public_home(boolean,boolean,text) to service_role;
insert into authoring.migrations(version) values('launch-117') on conflict do nothing;
notify pgrst,'reload schema';
commit;
