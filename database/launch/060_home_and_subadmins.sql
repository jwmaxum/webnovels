begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or not exists(select 1 from authoring.migrations where version='launch-050') then raise exception 'Reviewed launch-050 required';end if;
end $$;

-- Register only an existing verified member. The confirmation binds the exact account.
create or replace function public.admin_register_operator(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb;target uuid;profile uuid:=gen_random_uuid();email_key text:=lower(trim(p_data->>'email'));
 nick text:=trim(p_data->>'nickname');reason text:=trim(p_data->>'reason');snapshot jsonb;ref text:='operator-registration/'||profile;
begin
 perform 1 from auth.users where id=p_user for share;
 perform 1 from public.admin_users where auth_user_id=p_user for share;
 actor:=public.launch_account_actor(p_user);
 if actor#>>'{admin,role}' is distinct from 'SUPER_ADMIN' or actor#>>'{admin,is_active}' is distinct from 'true' then
  return '{"error":"ADMIN_FORBIDDEN","status":403}';end if;
 select id into target from auth.users where lower(email)=email_key and email_confirmed_at is not null
  and deleted_at is null and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=now()) for update;
 if target is null or target=p_user or exists(select 1 from launch_recovery.virtual_accounts where auth_user_id=target)
 or public.launch_account_actor(target)->>'userId' is distinct from target::text then
  return '{"error":"MEMBER_NOT_ELIGIBLE","status":409}';end if;
 if exists(select 1 from public.admin_users where auth_user_id=target or lower(email)=email_key)
 or exists(select 1 from launch_recovery.account_links where kind='admin' and auth_user_id=target) then
  return '{"error":"ADMIN_ALREADY_EXISTS","status":409}';end if;
 if p_data->>'mode'='lookup' then return jsonb_build_object('userId',target);end if;
 if p_data->>'mode' is distinct from 'register' or p_data->>'userId' is distinct from target::text
 or coalesce(length(nick),0) not between 1 and 30 or coalesce(length(reason),0) not between 3 and 450 then
  return '{"error":"INVALID_PERMISSIONS","status":400}';end if;
 insert into public.admin_users(id,email,username,nickname,role,permissions,is_active)
 values(profile,email_key,'sub_'||left(replace(profile::text,'-',''),16),nick,'SUB_ADMIN','[]',true);
 perform authoring.link_verified_identity('admin',profile::text,target,p_user,ref);
 -- For a newly created profile the retained registration snapshot is the linkage evidence.
 snapshot:=jsonb_build_object('action','register','profile',profile,'userId',target,'role','SUB_ADMIN','permissions','[]'::jsonb);
 insert into launch_recovery.admin_permission_audit(actor_id,target_id,reason,before_value,after_value)
 values(p_user,profile,'서브관리자 등록 · '||reason,'{}',snapshot);
 insert into launch_recovery.account_links(kind,profile_id,auth_user_id,evidence_ref,operator_ref,backup_sha256)
 values('admin',profile::text,target,ref,p_user::text,encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'));
 if public.launch_account_actor(target)#>>'{admin,id}' is distinct from profile::text then raise exception 'Registration linkage failed';end if;
 return jsonb_build_object('id',profile);
end $$;

-- Shelf exceptions travel with the existing immutable release and its editable draft.
do $$ begin
 if to_regprocedure('launch_recovery.display_base_valid(jsonb)') is null then
  alter function launch_recovery.site_display_document_valid(jsonb) rename to display_base_valid;
 end if;
end $$;
create or replace function launch_recovery.site_display_document_valid(d jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare k text;v jsonb;n int:=0;
begin
 if not coalesce(launch_recovery.display_base_valid(d-'shelves'),false) or coalesce(jsonb_typeof(d->'shelves'),'object')<>'object' then return false;end if;
 for k,v in select * from jsonb_each(d->'shelves') loop
  n:=n+1;
  if n>500 or k!~'^[1-9][0-9]{0,18}$' or jsonb_typeof(v)<>'object' then return false;end if;
  if v-array['new','completed']<>'{}' or (v?'new' and jsonb_typeof(v->'new')<>'boolean')
   or (v?'completed' and jsonb_typeof(v->'completed')<>'boolean') then return false;end if;
 end loop;
 return true;
end $$;

-- One eligibility source for the CMS and the public shelves. Manual inclusions
-- precede automatic picks. Exclusions let the next eligible title take its place.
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
 case when coalesce(fc,done) then row_number() over(order by coalesce(fc,done) desc,(fc is true) desc,c) end,
 n<=8,done and c<=8,f,exists(select 1 from jsonb_array_elements(d->'selections') s where s->>'workId'=id::text and (s->>'enabled')::boolean
 and coalesce((s->>'startsAt')::timestamptz,'-infinity')<=now() and coalesce((s->>'endsAt')::timestamptz,'infinity')>now())
 from ordered
$$;

create or replace function launch_recovery.site_display_projection(d jsonb,p_at timestamptz,p_offset integer,p_type text,p_publication jsonb default null)
returns jsonb language sql stable security definer set search_path='' as $$
 with base as (select launch_recovery.site_display_projection(d,p_at,p_offset,p_type,p_publication,24) b),
 shelves as (select coalesce(jsonb_agg(card order by new_no) filter(where new_no<=8 or flags->>'new'='true'),'[]') fresh,
 coalesce(jsonb_agg(card order by done_no) filter(where done_no<=8 or flags->>'completed'='true'),'[]') finished
 from launch_recovery.home_candidates(d) where p_offset=0 and p_type='ALL')
 select jsonb_set(b,'{home}',(b->'home')||jsonb_build_object('new',fresh,'completed',finished)) from base,shelves
$$;

create or replace function launch_recovery.apply_home_choices(d jsonb,changes jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare change jsonb;k text;v jsonb;key text;items jsonb:=d->'selections';s jsonb;slot text;
begin
 d:=jsonb_set(d,'{shelves}',coalesce(d->'shelves','{}'));
 for change in select value from jsonb_array_elements(changes) loop
  k:=change->>'id';v:=coalesce(d->'shelves'->k,'{}');
  foreach key in array array['new','completed'] loop
   if change?key then
    if change->key='null' then v:=v-key;else v:=jsonb_set(v,array[key],change->key);end if;
   end if;
  end loop;
  if v='{}' then d:=d#-array['shelves',k];else d:=jsonb_set(d,array['shelves',k],v);end if;
  if change?'recommended' then
   select value into s from jsonb_array_elements(items) where value->>'workId'=k;
   if change->>'recommended'='true' then
    slot:=case when s->>'home'='HERO' then 'HERO' when
     (select count(*) from jsonb_array_elements(items) x where x->>'workId'<>k and x->>'home'='FEATURED' and x->>'enabled'='true')<8 then 'FEATURED' else 'NONE' end;
    s:=jsonb_build_object('id',coalesce(s->>'id',gen_random_uuid()::text),'workId',k,'home',slot,'enabled',true,
      'caption',coalesce(s->>'caption',''),'startsAt',null,'endsAt',null);
    if not exists(select 1 from jsonb_array_elements(items) x where x->>'workId'=k) then items:=items||jsonb_build_array(s);end if;
    select jsonb_agg(case when x->>'workId'=k then s else x end order by ord) into items from jsonb_array_elements(items) with ordinality t(x,ord);
    d:=jsonb_set(d,'{blocks}',(select jsonb_agg(case when x->>'key'='recommendations' then x||'{"enabled":true}' else x end order by ord) from jsonb_array_elements(d->'blocks') with ordinality t(x,ord)));
    d:=jsonb_set(d,'{menus}',(select jsonb_agg(case when x->>'key'='recommendations' then x||'{"visible":true}' else x end order by ord) from jsonb_array_elements(d->'menus') with ordinality t(x,ord)));
   else
    select coalesce(jsonb_agg(x order by ord),'[]') into items from jsonb_array_elements(items) with ordinality t(x,ord) where x->>'workId'<>k;
   end if;
  end if;
 end loop;
 return jsonb_set(d,'{selections}',items);
end $$;

create or replace function public.admin_home_choices(p_user uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare a jsonb;draft launch_recovery.site_display_draft;r launch_recovery.site_display_releases;d jsonb;pending jsonb;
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
 if jsonb_array_length(changes) not between 1 and 100 or exists(select 1 from jsonb_array_elements(changes) x
 where x-array['id','new','completed','recommended']<>'{}' or (x?'recommended' and jsonb_typeof(x->'recommended')<>'boolean'))
 then return '{"error":"INVALID_DISPLAY_REQUEST","status":400}';end if;
 if (select count(*) from authoring.stage18_work_rows(now()) w where w.episode_count>0 and w.work_id::text in
 (select x->>'id' from jsonb_array_elements(changes) x))<>jsonb_array_length(changes) then return '{"error":"DISPLAY_CONFLICT","status":409}';end if;
 pending:=launch_recovery.apply_home_choices(draft.document,changes);
 d:=launch_recovery.apply_home_choices(d,changes);
 if not launch_recovery.site_display_document_valid(d) or not launch_recovery.site_display_document_valid(pending)
 then return '{"error":"INVALID_DISPLAY_DOCUMENT","status":400}';end if;
 update launch_recovery.site_display_draft set revision=revision+1,document=pending,updated_by=p_user,updated_at=now() where singleton;
 insert into launch_recovery.site_display_releases(id,number,document,draft_revision,starts_at,ends_at,actor_id,reason)
 select release_key,coalesce(max(number),0)+1,d,draft.revision+1,now(),r.ends_at,p_user,msg from launch_recovery.site_display_releases;
 insert into launch_recovery.site_display_audit(actor_id,action,reason,draft_revision,release_id) values(p_user,'publish',msg,draft.revision+1,release_key);
 return launch_recovery.site_display_admin_state()||'{"saved":true}'::jsonb;
end $$;
revoke all on function launch_recovery.home_candidates(jsonb),launch_recovery.apply_home_choices(jsonb,jsonb),
 launch_recovery.site_display_document_valid(jsonb),launch_recovery.display_base_valid(jsonb) from public,anon,authenticated,service_role;
revoke all on function public.admin_home_choices(uuid,jsonb),public.admin_register_operator(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_home_choices(uuid,jsonb),public.admin_register_operator(uuid,jsonb) to service_role;
insert into authoring.migrations(version) values('launch-060') on conflict do nothing;
commit;
