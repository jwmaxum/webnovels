begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-062') then raise exception 'Reviewed launch-062 required';end if;
end $$;

-- Keep immutable release documents intact. Ignore stale completion overrides on every projection.
create or replace function launch_recovery.home_candidates(d jsonb) returns table(
 wid bigint,card jsonb,rank_no bigint,new_no bigint,done_no bigint,auto_new boolean,auto_done boolean,flags jsonb,recommended boolean)
language sql stable set search_path='' as $$
 with catalog as materialized (
 select w.work_id id,w.item||jsonb_build_object('author',coalesce(a.pen_name,w.item->>'author','')) item,
 w.first_published_at first_at,w.last_published_at last_at,w.ranking_readers readers,
 coalesce(w.item->>'status'='COMPLETED' or w.item->>'is_completed'='true',false) done,
 coalesce(d->'shelves'->w.work_id::text,'{}') f
 from authoring.stage18_work_rows(now()) w join public.works pw on pw.id=w.work_id left join public.authors a on a.id=pw.author_id
 where w.episode_count>0
 ), ordered as (
 select *,row_number() over(order by readers desc nulls last,id desc) r,
 row_number() over(order by first_at desc nulls last,id desc) n,
 row_number() over(order by done desc,last_at desc nulls last,id desc) c,
 (f->>'new')::boolean fn,(f->>'completed')::boolean fc from catalog
 )
 select id,item,case when readers>=5 then r end,
 case when fn is not false then row_number() over(order by (fn is not false) desc,(fn is true) desc,n) end,
 case when (done and fc is not false) then row_number() over(order by (done and fc is not false) desc,(fc is true) desc,c) end,
 n<=8,done and c<=8,case when done then f else f-'completed' end,exists(select 1 from jsonb_array_elements(d->'selections') s where s->>'workId'=id::text and (s->>'enabled')::boolean
 and coalesce((s->>'startsAt')::timestamptz,'-infinity')<=now() and coalesce((s->>'endsAt')::timestamptz,'infinity')>now())
 from ordered
$$;

create or replace function public.admin_home_choices(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare ordering jsonb:=coalesce(p_data->'order','{}');preview jsonb;ids jsonb;k text;
 a jsonb;draft launch_recovery.site_display_draft;r launch_recovery.site_display_releases;d jsonb;pending jsonb;
 changes jsonb:=p_data->'changes';q text:=lower(trim(coalesce(p_data->>'q','')));skip_no int:=coalesce((p_data->>'offset')::int,0);
 result jsonb;release_key uuid:=gen_random_uuid();msg text:='추천·신작·완결 바로 반영';live text;
begin
 perform 1 from auth.users where id=p_user for share;
 perform 1 from public.admin_users where auth_user_id=p_user for share;
 a:=public.launch_account_actor(p_user)->'admin';
 if a->>'is_active' is distinct from 'true' or not coalesce(a->>'role'='SUPER_ADMIN' or a->'permissions'?'CURATION_WRITE',false)
 then return '{"error":"ADMIN_FORBIDDEN","status":403}';end if;
 select * into draft from launch_recovery.site_display_draft where singleton for update;
 r:=launch_recovery.site_display_latest_release();
 if r.id is null or r.ends_at<=now() or exists(select 1 from launch_recovery.site_display_actions where release_id=r.id) then
  d:=launch_recovery.site_display_default();live:='0';r.ends_at:=null;
 else d:=r.document;live:=r.id::text;end if;
 if changes is null then
  with matches as (
   select *,count(*) over() total from launch_recovery.home_candidates(d)
   where (q='' or strpos(lower(card->>'title'),q)>0 or strpos(lower(card->>'author'),q)>0 or wid::text=q)
   and (coalesce(p_data->>'type','ALL')='ALL' or card->>'content_type'=p_data->>'type')
   and case p_data->>'section' when 'rank' then rank_no is not null when 'recommended' then recommended
    when 'new' then new_no<=8 or flags->>'new'='true' when 'completed' then done_no<=8 or flags->>'completed'='true'
    when 'manual' then flags<>'{}' or recommended else true end
   order by rank_no nulls last,new_no nulls last,wid desc limit 30 offset skip_no
  ) select jsonb_build_object('revision',draft.revision::text,'live',live,'total',coalesce(max(total),0),
   'items',coalesce(jsonb_agg(jsonb_build_object('id',wid::text,'title',card->>'title','author',card->>'author','type',card->>'content_type',
   'canComplete',coalesce(card->>'status'='COMPLETED' or card->>'is_completed'='true',false),'rank',rank_no,'autoNew',auto_new,'autoCompleted',auto_done,'flags',flags,'recommended',recommended,
   'new',coalesce(new_no<=8 or flags->>'new'='true',false),'completed',coalesce(done_no<=8 or flags->>'completed'='true',false))
   order by rank_no nulls last,new_no nulls last,wid desc),'[]')) into result from matches;
  return result;
 end if;
 if p_data->>'revision' is distinct from draft.revision::text or p_data->>'live' is distinct from live then return '{"error":"DISPLAY_CONFLICT","status":409}';end if;
 if not launch_recovery.valid_home_order(ordering) or jsonb_typeof(changes)<>'array'
 or (changes='[]' and ordering='{}' and p_data->'preview' is distinct from 'true'::jsonb)
 or jsonb_array_length(changes)>100 or exists(select 1 from jsonb_array_elements(changes) x
 where x-array['id','new','completed','recommended']<>'{}' or (x?'recommended' and jsonb_typeof(x->'recommended')<>'boolean'))
 then return '{"error":"INVALID_DISPLAY_REQUEST","status":400}';end if;
 if (select count(*) from authoring.stage18_work_rows(now()) w where w.episode_count>0 and w.work_id::text in
 (select x->>'id' from jsonb_array_elements(changes) x))<>jsonb_array_length(changes) then return '{"error":"DISPLAY_CONFLICT","status":409}';end if;

 -- Recheck even when the editor was opened before the series resumed.
 if exists(select 1 from jsonb_array_elements(changes) x
   where x->'completed'='true'::jsonb and not exists(
     select 1 from authoring.stage18_work_rows(now()) w where w.work_id::text=x->>'id' and w.episode_count>0
       and (w.item->>'status'='COMPLETED' or w.item->>'is_completed'='true')))
 then return '{"error":"DISPLAY_CONFLICT","status":409}';end if;
 if changes<>'[]' then
  pending:=launch_recovery.apply_home_choices(draft.document,changes);
  d:=launch_recovery.apply_home_choices(d,changes);
 else pending:=draft.document;end if;
 if ordering<>'{}' or p_data->'preview'='true' then
  preview:=launch_recovery.site_display_projection(d,now(),0,'ALL',null);
  for k in select jsonb_object_keys(ordering) loop
   if k='layout' then continue;end if;
   if k<>'featured' and ordering->k='[]' then continue;end if;
   select coalesce(jsonb_agg(x->'id'),'[]') into ids from jsonb_array_elements(preview->'home'->k) x;
   if not (ids @> (ordering->k) and ids <@ (ordering->k)) then return '{"error":"DISPLAY_CONFLICT","status":409}';end if;
  end loop;
  pending:=launch_recovery.set_home_order(pending,ordering);
  d:=launch_recovery.set_home_order(d,ordering);
  msg:='홈 영역·작품 전시 순서 반영';
 end if;
 if not launch_recovery.site_display_document_valid(d) or not launch_recovery.site_display_document_valid(pending)
 then return '{"error":"INVALID_DISPLAY_DOCUMENT","status":400}';end if;
 if p_data->'preview'='true' then
  if ordering<>'{}' then preview:=launch_recovery.site_display_projection(d,now(),0,'ALL',null);end if;
  return preview-'excluded';
 end if;
 update launch_recovery.site_display_draft set revision=revision+1,document=pending,updated_by=p_user,updated_at=now() where singleton;
 insert into launch_recovery.site_display_releases(id,number,document,draft_revision,starts_at,ends_at,actor_id,reason)
 select release_key,coalesce(max(number),0)+1,d,draft.revision+1,now(),r.ends_at,p_user,msg from launch_recovery.site_display_releases;
 insert into launch_recovery.site_display_audit(actor_id,action,reason,draft_revision,release_id) values(p_user,'publish',msg,draft.revision+1,release_key);
 return launch_recovery.site_display_admin_state()||'{"saved":true}'::jsonb;
end $$;

revoke all on function launch_recovery.home_candidates(jsonb) from public,anon,authenticated;
revoke all on function public.admin_home_choices(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_home_choices(uuid,jsonb) to service_role;

-- Anonymous discovery eligibility only. Never join drafts, identity data or episode bodies.
create or replace function public.public_search_metadata(p_data jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
 with visible as (
   select work_id, (work_id-1)/1000 bucket, item, last_published_at
   from authoring.stage18_work_rows(now())
   where episode_count>0 and work_id>0 and item->>'rating' in ('ALL','AGE_15')
     and (item->>'content_type'='NOVEL' or
          (item->>'content_type'='WEBTOON' and p_data->'webtoon'='true'::jsonb))
     and (not (p_data?'workId') or work_id::text=p_data->>'workId')
     and (not (p_data?'bucket') or ((work_id-1)/1000)::text=p_data->>'bucket')
 )
 select case when p_data ?| array['workId','bucket'] then
   jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
     'id',work_id::text,'title',left(item->>'title',200),'description',left(item->>'description',200),
     'cover',item->>'cover_image','lastModified',last_published_at
   ) order by work_id),'[]'::jsonb))
 else jsonb_build_object('partitions',coalesce(jsonb_agg(distinct bucket::text order by bucket::text),'[]'::jsonb)) end
 from visible
$$;
revoke all on function public.public_search_metadata(jsonb) from public,anon,authenticated;
grant execute on function public.public_search_metadata(jsonb) to service_role;
insert into authoring.migrations(version) values('launch-083') on conflict do nothing;
notify pgrst,'reload schema';
commit;
