begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-060') then raise exception 'Reviewed launch-060 required';end if;
 if to_regprocedure('launch_recovery.display_shelves_valid(jsonb)') is null then
  alter function launch_recovery.site_display_document_valid(jsonb) rename to display_shelves_valid;
 end if;
end $$;

create or replace function launch_recovery.valid_home_order(o jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare ids jsonb;
begin
 if jsonb_typeof(o) is distinct from 'object' or o-array['featured','new','completed']<>'{}' then return false;end if;
 for ids in select value from jsonb_each(o) loop
  if jsonb_typeof(ids)<>'array' then return false;end if;
  if jsonb_array_length(ids)>508 or exists(select 1 from jsonb_array_elements(ids) x
    where jsonb_typeof(x)<>'string' or (x#>>'{}')!~'^[1-9][0-9]{0,18}$')
    or (select count(distinct x) from jsonb_array_elements(ids) x)<>jsonb_array_length(ids) then return false;end if;
 end loop;
 return true;
end $$;

create or replace function launch_recovery.site_display_document_valid(d jsonb) returns boolean
language sql immutable set search_path='' as $$
 select launch_recovery.display_shelves_valid(d-'homeOrder')
 and launch_recovery.valid_home_order(coalesce(d->'homeOrder','{}')) and not coalesce(d->'homeOrder'?'featured',false)
$$;

-- Sort only eligible cards. Newly eligible titles retain their original relative order.
create or replace function launch_recovery.ordered_cards(cards jsonb,ids jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(c.item order by i.pos nulls last,c.pos),'[]')
 from jsonb_array_elements(cards) with ordinality c(item,pos)
 left join jsonb_array_elements_text(ids) with ordinality i(id,pos) on i.id=c.item->>'id'
$$;

create or replace function launch_recovery.site_display_projection(d jsonb,p_at timestamptz,p_offset integer,p_type text,p_publication jsonb default null)
returns jsonb language sql stable security definer set search_path='' as $$
 with base as (select launch_recovery.site_display_projection(d,p_at,p_offset,p_type,p_publication,24) b),
 shelves as (select coalesce(jsonb_agg(card order by new_no) filter(where new_no<=8 or flags->>'new'='true'),'[]') fresh,
 coalesce(jsonb_agg(card order by done_no) filter(where done_no<=8 or flags->>'completed'='true'),'[]') finished
 from launch_recovery.home_candidates(d) where p_offset=0 and p_type='ALL')
 select jsonb_set(b,'{home}',(b->'home')||jsonb_build_object(
  'new',launch_recovery.ordered_cards(fresh,d#>'{homeOrder,new}'),
  'completed',launch_recovery.ordered_cards(finished,d#>'{homeOrder,completed}'))) from base,shelves
$$;

-- Reorder only the visible featured slots. Preserve hero, scheduled and draft-only entries.
create or replace function launch_recovery.set_home_order(d jsonb,o jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare k text;items jsonb;stored jsonb:=coalesce(d->'homeOrder','{}');
begin
 if o?'featured' then
  with slots as (
   select x,pos,i.n from jsonb_array_elements(d->'selections') with ordinality t(x,pos)
   left join jsonb_array_elements_text(o->'featured') with ordinality i(id,n)
    on i.id=x->>'workId' and x->>'home'='FEATURED'
  ), numbered as (select *,count(n) over(order by pos) dest from slots),
  sorted as (select x,row_number() over(order by n) src from slots where n is not null)
  select coalesce(jsonb_agg(coalesce(s.x,t.x) order by t.pos),'[]') into items
  from numbered t left join sorted s on t.n is not null and t.dest=s.src;
  d:=jsonb_set(d,'{selections}',items);
 end if;
 foreach k in array array['new','completed'] loop
  if o->k='[]' then stored:=stored-k;
  elsif o?k then stored:=jsonb_set(stored,array[k],o->k);end if;
 end loop;
 if stored='{}' then return d-'homeOrder';end if;
 return jsonb_set(d,'{homeOrder}',stored);
end $$;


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
   'rank',rank_no,'autoNew',auto_new,'autoCompleted',auto_done,'flags',flags,'recommended',recommended,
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
 if changes<>'[]' then
  pending:=launch_recovery.apply_home_choices(draft.document,changes);
  d:=launch_recovery.apply_home_choices(d,changes);
 else pending:=draft.document;end if;
 if ordering<>'{}' or p_data->'preview'='true' then
  preview:=launch_recovery.site_display_projection(d,now(),0,'ALL',null);
  for k in select jsonb_object_keys(ordering) loop
   if k<>'featured' and ordering->k='[]' then continue;end if;
   select coalesce(jsonb_agg(x->'id'),'[]') into ids from jsonb_array_elements(preview->'home'->k) x;
   if not (ids @> (ordering->k) and ids <@ (ordering->k)) then return '{"error":"DISPLAY_CONFLICT","status":409}';end if;
  end loop;
  pending:=launch_recovery.set_home_order(pending,ordering);
  d:=launch_recovery.set_home_order(d,ordering);
  msg:='홈 전시 구성·표지 순서 반영';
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

revoke all on function launch_recovery.valid_home_order(jsonb),launch_recovery.display_shelves_valid(jsonb),
 launch_recovery.site_display_document_valid(jsonb),launch_recovery.ordered_cards(jsonb,jsonb),
 launch_recovery.set_home_order(jsonb,jsonb),launch_recovery.site_display_projection(jsonb,timestamptz,integer,text,jsonb)
 from public,anon,authenticated,service_role;
revoke all on function public.admin_home_choices(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_home_choices(uuid,jsonb) to service_role;
-- A dedicated endpoint fails closed if a deployment ever lacks preview support.
create or replace function public.admin_preview_home(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.admin_home_choices(p_user,p_data||'{"preview":true}'::jsonb);
 if result?'error' then return result;end if;
 if result?'saved' or jsonb_typeof(result->'home') is distinct from 'object' then
  raise exception 'HOME_PREVIEW_UNAVAILABLE';
 end if;
 return result;
end $$;
revoke all on function public.admin_preview_home(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_preview_home(uuid,jsonb) to service_role;

insert into authoring.migrations(version) values('launch-061') on conflict do nothing;
commit;
