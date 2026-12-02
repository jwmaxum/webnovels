begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-018-site-display') then
  raise exception 'Reviewed launch-018-site-display prerequisite required';
 end if;
end $$;

create or replace function launch_recovery.site_display_exclusion_reason(p_work bigint)
returns text language sql stable set search_path='' as $$
 select coalesce((
  select case
   when s.trashed_at is not null then 'WORK_TRASHED'
   when s.moderation_state='RESTRICTED' then 'WORK_RESTRICTED'
   when w.status::text not in ('PUBLISHED','ONGOING','PAUSED','COMPLETED') then 'WORK_NOT_PUBLISHED'
   when s.visibility is distinct from 'PUBLIC' then 'WORK_PRIVATE'
   when w.published_at>now() then 'WORK_NOT_PUBLISHED'
   when authoring.stage18_work_visible(w.id)
    and not exists(select 1 from authoring.stage18_episode_rows(w.id,now())) then 'NO_PUBLIC_EPISODE'
   else 'NOT_PUBLICLY_ELIGIBLE'
  end
  from public.works w left join authoring.work_state s on s.work_id=w.id where w.id=p_work
 ),'WORK_NOT_FOUND')
$$;
revoke all on function launch_recovery.site_display_exclusion_reason(bigint) from public,anon,authenticated,service_role;

create or replace function launch_recovery.site_display_projection(d jsonb,p_at timestamptz,p_offset integer,p_type text,p_publication jsonb,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare catalog jsonb;s jsonb;card jsonb;items jsonb:='[]';featured jsonb:='[]';hero jsonb:='null';excluded jsonb:='[]';notices jsonb:='[]';reason text;total_no integer;page jsonb;
begin
 select coalesce(jsonb_object_agg(w.work_id::text,(w.item-array['is_top_recommended','is_popular_work','is_new_work'])||jsonb_build_object('author',coalesce(a.pen_name,w.item->>'author',''))),'{}')
 into catalog from authoring.stage18_work_rows(now()) w join public.works pw on pw.id=w.work_id left join public.authors a on a.id=pw.author_id where w.episode_count>0;
 for s in select value from jsonb_array_elements(d->'selections') loop
  reason:=null;
  if not(s->>'enabled')::boolean then reason:='DISABLED';
  elsif (s->>'startsAt')::timestamptz>p_at then reason:=case when p_limit=200 then 'STARTS_LATER' else 'OUTSIDE_WINDOW' end;
  elsif (s->>'endsAt')::timestamptz<=p_at then reason:=case when p_limit=200 then 'ENDED' else 'OUTSIDE_WINDOW' end;
  elsif not(catalog ? (s->>'workId')) then reason:=case when p_limit=200
    then launch_recovery.site_display_exclusion_reason((s->>'workId')::bigint) else 'NOT_PUBLICLY_ELIGIBLE' end;end if;
  if reason is not null then excluded:=excluded||jsonb_build_array(jsonb_build_object('selectionId',s->>'id','workId',s->>'workId','reason',reason));continue;end if;
  card:=catalog->(s->>'workId')||jsonb_build_object('selectionId',s->>'id','caption',s->>'caption');
  if s->>'home'='HERO' then hero:=card;elsif s->>'home'='FEATURED' then featured:=featured||jsonb_build_array(card);end if;
  if p_type='ALL' or card->>'content_type'=p_type then items:=items||jsonb_build_array(card);end if;
 end loop;
 for s in select value from jsonb_array_elements(d->'notices') loop
  if (s->>'enabled')::boolean and coalesce((s->>'startsAt')::timestamptz,'-infinity')<=p_at and coalesce((s->>'endsAt')::timestamptz,'infinity')>p_at then notices:=notices||jsonb_build_array(s);end if;
 end loop;
 total_no:=jsonb_array_length(items);
 select coalesce(jsonb_agg(value order by ord),'[]') into page from jsonb_array_elements(items) with ordinality t(value,ord) where ord>p_offset and ord<=p_offset+p_limit;
 return jsonb_build_object('ready',true,'revision',coalesce(p_publication->>'id','0'),'publication',p_publication,'items',page,'offset',p_offset,'limit',p_limit,'total',total_no,
  'hasMore',total_no>p_offset+p_limit,'nextOffset',case when total_no>p_offset+p_limit then p_offset+p_limit else null end,
  'home',jsonb_build_object('hero',hero,'featured',featured),'blocks',d->'blocks','notices',notices,'menus',d->'menus','footerNote',d->>'footerNote','excluded',excluded);
end $$;

-- Reader projections keep their 24-row limit. The private comparison projects
-- up to the full 200 selections from both documents in a single snapshot.
create or replace function launch_recovery.site_display_projection(d jsonb,p_at timestamptz,p_offset integer,p_type text,p_publication jsonb default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select launch_recovery.site_display_projection(d,p_at,p_offset,p_type,p_publication,24)
$$;
revoke all on function launch_recovery.site_display_projection(jsonb,timestamptz,integer,text,jsonb),
 launch_recovery.site_display_projection(jsonb,timestamptz,integer,text,jsonb,integer) from public,anon,authenticated,service_role;

create or replace function launch_recovery.site_display_latest_release()
returns launch_recovery.site_display_releases language sql stable set search_path='' as $$
 select v.* from launch_recovery.site_display_releases v where v.starts_at<=now() and not exists(select 1 from launch_recovery.site_display_actions a where a.release_id=v.id and a.action='CANCEL') order by v.starts_at desc,v.number desc limit 1
$$;
revoke all on function launch_recovery.site_display_latest_release() from public,anon,authenticated,service_role;

create or replace function public.site_display_public(p_data jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path='' set timezone='UTC' as $$
declare r launch_recovery.site_display_releases;d jsonb;publication jsonb;offset_no integer:=0;typ text:=coalesce(p_data->>'type','ALL');
begin
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) k where k not in ('offset','type'))
 or (p_data?'offset' and jsonb_typeof(p_data->'offset') is distinct from 'number') or (p_data?'type' and jsonb_typeof(p_data->'type') is distinct from 'string')
 or coalesce(p_data->>'offset','0') !~ '^(0|[1-9][0-9]{0,5})$' or coalesce(p_data->>'offset','0')::numeric>100000 or typ not in ('ALL','NOVEL','WEBTOON') then return jsonb_build_object('error','INVALID_DISPLAY_QUERY','status',400);end if;
 offset_no:=coalesce(p_data->>'offset','0')::integer;
 r:=launch_recovery.site_display_latest_release();
 if r.id is not null and (r.ends_at is null or r.ends_at>now()) and not exists(select 1 from launch_recovery.site_display_actions where release_id=r.id and action='STOP') then
  d:=r.document;publication:=jsonb_build_object('id',r.id,'startsAt',r.starts_at,'endsAt',r.ends_at);
 else d:=launch_recovery.site_display_default();publication:=null;end if;
 return launch_recovery.site_display_projection(d,now(),offset_no,typ,publication)-'excluded';
end $$;

create or replace function public.admin_site_display_compare(p_user uuid,p_revision text,p_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='UTC' as $$
declare
 account jsonb:=public.launch_account_actor(p_user);
 a jsonb:=account->'admin';
 d launch_recovery.site_display_draft;
 r launch_recovery.site_display_releases;
 preview jsonb;
 current_items jsonb:='[]';
begin
 if account?'error' then return account; end if;
 if a->>'is_active' is distinct from 'true' or not
  (a->>'role'='SUPER_ADMIN' or coalesce(a->'permissions','[]')?'CURATION_WRITE') then
  return jsonb_build_object('error','ADMIN_FORBIDDEN','status',403);
 end if;
 if p_revision is null or p_revision !~ '^(0|[1-9][0-9]{0,18})$' or p_at is null or not isfinite(p_at) then
  return jsonb_build_object('error','INVALID_DISPLAY_REQUEST','status',400);
 end if;
 select * into d from launch_recovery.site_display_draft where singleton;
 if not found then return jsonb_build_object('error','DISPLAY_NOT_READY','status',503); end if;
 if p_revision is distinct from d.revision::text then
  return jsonb_build_object('error','DISPLAY_CONFLICT','status',409);
 end if;
 r:=launch_recovery.site_display_latest_release();
 if r.id is not null and (r.ends_at is null or r.ends_at>now())
  and not exists(select 1 from launch_recovery.site_display_actions where release_id=r.id and action='STOP') then
  select coalesce(jsonb_agg(jsonb_build_object('id',item->>'id','title',item->>'title') order by pos),'[]')
   into current_items from jsonb_array_elements(
    launch_recovery.site_display_projection(r.document,now(),0,'ALL',null,200)->'items'
   ) with ordinality x(item,pos);
 end if;
 preview:=launch_recovery.site_display_projection(d.document,p_at,0,'ALL',null,200);
 return jsonb_build_object('revision',d.revision::text,'at',p_at,'asOf',now(),'current',current_items,
  'public',preview-'excluded','excluded',preview->'excluded');
end $$;
revoke all on function public.admin_site_display_compare(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.admin_site_display_compare(uuid,text,timestamptz) to service_role;

insert into authoring.migrations(version) values('launch-050') on conflict do nothing;
notify pgrst,'reload schema';
commit;
