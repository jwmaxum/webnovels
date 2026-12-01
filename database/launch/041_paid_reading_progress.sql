-- Continue reading and paragraph comments use the same paid rights as the episode body.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-039') then
  raise exception 'Reviewed launch-039 prerequisite required for launch-041';
 end if;
end $$;

create or replace function authoring.stage49_can_read(p_user uuid,p_work bigint,p_episode bigint)
returns boolean language sql stable set search_path='' as $$
 select exists(
  select 1 from public.episodes e join public.works w on w.id=e.work_id
   join authoring.publication_heads h on h.episode_id=e.id
  where e.id=p_episode and w.id=p_work and authoring.wallet_active_user(p_user)
   and authoring.stage8_visible(p_work,p_episode)
   and (not authoring.stage41_is_adult_work(w.rating::text,to_jsonb(w.genre)) or authoring.stage41_adult_ok(p_user))
   and (e.episode_number between 1 and 2 or authoring.stage41_active_grant(p_user,e.id) is not null
    or exists(select 1 from public.authors a where a.id=w.author_id and a.auth_user_id=p_user and a.status::text='APPROVED'))
 )
$$;
revoke all on function authoring.stage49_can_read(uuid,bigint,bigint) from public,anon,authenticated,service_role;

create or replace function public.stage8_reader(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare r public.readers; w public.works; ep public.episodes; h authoring.publication_heads;
 policy authoring.comment_policies; c public.comments; v authoring.publication_versions;
 v_work_id bigint; v_episode_id bigint; idx integer; snippet text; content text;
 parent uuid; v_progress integer; enabled boolean; result jsonb;
begin
 select * into r from public.readers where auth_user_id=p_user and status::text='ACTIVE';
 if not found or not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null
   and is_anonymous is not true and (banned_until is null or banned_until<=now())) then
   return jsonb_build_object('error','READER_REQUIRED','status',403); end if;
 if p_action='activity' then
   return jsonb_build_object(
    'readingHistory',coalesce((select jsonb_agg(x order by x.last_read_at desc) from
      (select q.work_id::text "workId",e.episode_number "episodeNumber",q.progress,q.last_read_at
       from authoring.reader_progress q join public.episodes e on e.id=q.episode_id
       where q.user_id=p_user and authoring.stage49_can_read(p_user,q.work_id,q.episode_id)
       order by q.last_read_at desc limit 100) x),'[]'::jsonb),
    'favorites',coalesce((select jsonb_agg(f.work_id::text) from authoring.reader_favorites f
      where f.user_id=p_user and authoring.stage8_visible(f.work_id)),'[]'::jsonb),
    'subscriptions',coalesce((select jsonb_agg(jsonb_build_object('authorId',s.author_id::text,'name',a.pen_name))
      from authoring.reader_subscriptions s join public.authors a on a.id=s.author_id
      where s.user_id=p_user),'[]'::jsonb),
    'preferences',coalesce((select settings from authoring.reader_preferences where user_id=p_user),'{}'::jsonb));
 end if;
 if p_action='preferences' then
   if p_data ? 'settings' and jsonb_typeof(p_data->'settings')='object'
     and length((p_data->'settings')::text)<2000
     and (select count(*)=6 and bool_and(key in ('theme','fontFamily','fontSize',
       'lineHeight','paddingX','paragraphGap')) from jsonb_object_keys(p_data->'settings') key)
     and p_data->'settings'->>'theme' in ('theme-dark','theme-oled','theme-sepia','theme-light')
     and p_data->'settings'->>'fontFamily' in ('serif','sans')
     and jsonb_typeof(p_data->'settings'->'fontSize')='number'
     and p_data->'settings'->>'fontSize' ~ '^(1[4-9]|2[0-6])$'
     and jsonb_typeof(p_data->'settings'->'lineHeight')='number'
     and p_data->'settings'->>'lineHeight' in ('1.5','1.8','2.2')
     and jsonb_typeof(p_data->'settings'->'paddingX')='number'
     and p_data->'settings'->>'paddingX' in ('12','20','36')
     and jsonb_typeof(p_data->'settings'->'paragraphGap')='number'
     and p_data->'settings'->>'paragraphGap' in ('0.8','1.2','1.6') then
     insert into authoring.reader_preferences(user_id,settings) values(p_user,p_data->'settings')
       on conflict(user_id) do update set settings=excluded.settings,updated_at=now();
     return jsonb_build_object('preferences',p_data->'settings');
   end if;
   return jsonb_build_object('error','INVALID_PREFERENCES','status',400);
 end if;
 if coalesce(p_data->>'workId','') !~ '^[1-9][0-9]{0,18}$' then
   return jsonb_build_object('error','INVALID_WORK_ID','status',400); end if;
 v_work_id:=(p_data->>'workId')::bigint;
 select * into w from public.works where id=v_work_id;
 if not found or not authoring.stage8_visible(v_work_id) then
   return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 if p_action in ('favorite','subscribe') then
   if jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then
     return jsonb_build_object('error','INVALID_FIELD','status',400); end if;
   enabled:=(p_data->>'enabled')::boolean;
   if p_action='favorite' then
     if enabled then insert into authoring.reader_favorites(user_id,work_id) values(p_user,v_work_id)
       on conflict do nothing;
     else delete from authoring.reader_favorites where user_id=p_user and work_id=v_work_id; end if;
   else
     if enabled then insert into authoring.reader_subscriptions(user_id,author_id) values(p_user,w.author_id)
       on conflict do nothing;
     else delete from authoring.reader_subscriptions where user_id=p_user and author_id=w.author_id; end if;
   end if;
   return jsonb_build_object('enabled',enabled);
 end if;
 if coalesce(p_data->>'episodeId','') !~ '^[1-9][0-9]{0,18}$' then
   return jsonb_build_object('error','INVALID_EPISODE_ID','status',400); end if;
 v_episode_id:=(p_data->>'episodeId')::bigint;
 select * into ep from public.episodes where id=v_episode_id and work_id=v_work_id;
 if not found or not authoring.stage8_visible(v_work_id,v_episode_id) then
   return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404); end if;
 if p_action in ('progress','comment','comments') and not authoring.stage49_can_read(p_user,v_work_id,v_episode_id) then
   return jsonb_build_object('error','EPISODE_LOCKED','status',403); end if;
 if p_action='like' then
   begin parent:=(p_data->>'commentId')::uuid; exception when others then
     return jsonb_build_object('error','INVALID_COMMENT_ID','status',400); end;
   select * into c from public.comments where id=parent and work_id=v_work_id
     and episode_id=v_episode_id and not is_deleted and not is_blocked and not is_hidden_by_author;
   if not found then return jsonb_build_object('error','COMMENT_NOT_FOUND','status',404); end if;
   if exists(select 1 from authoring.comment_likes where comment_id=parent and user_id=p_user) then
     delete from authoring.comment_likes where comment_id=parent and user_id=p_user;
     enabled:=false;
   else
     insert into authoring.comment_likes(comment_id,user_id) values(parent,p_user);
     enabled:=true;
   end if;
   return jsonb_build_object('liked',enabled,'likes',c.likes_count+
     (select count(*) from authoring.comment_likes where comment_id=parent));
 end if;
 if p_action='progress' then
   if coalesce(p_data->>'progress','') !~ '^(100|[0-9]|[1-9][0-9])$' then
     return jsonb_build_object('error','INVALID_PROGRESS','status',400); end if;
   v_progress:=(p_data->>'progress')::integer;
   insert into authoring.reader_progress(user_id,work_id,episode_id,progress)
    values(p_user,v_work_id,v_episode_id,v_progress)
    on conflict(user_id,episode_id) do update
      set progress=greatest(authoring.reader_progress.progress,excluded.progress),last_read_at=now();
   if w.author_id is distinct from (select id from public.authors where auth_user_id=p_user) then
     insert into authoring.reader_events_v2(user_id,work_id,episode_id,event_type,bucket)
       values(p_user,v_work_id,v_episode_id,case when v_progress>=90 then 'COMPLETE' else 'OPEN' end,
         date_trunc('hour',now()))
       on conflict do nothing;
   end if;
   return jsonb_build_object('saved',true);
 end if;
 if p_action='comments' then
   return jsonb_build_object('comments',coalesce((select jsonb_agg(row_to_json(x) order by x.created_at)
    from (select c.id,c.parent_id,c.content,c.nickname_snapshot nickname,
      c.likes_count+(select count(*) from authoring.comment_likes l where l.comment_id=c.id) likes_count,
      c.quote_text,c.anchor_paragraph,c.anchor_version_id,c.anchor_hash,c.is_spoiler,c.created_at,
      case when c.user_id::text=p_user::text then true else false end "mine"
      from public.comments c where c.episode_id=v_episode_id and c.work_id=v_work_id
      and not c.is_deleted and not c.is_blocked and not c.is_hidden_by_author
      order by c.created_at limit 200) x),'[]'::jsonb),
    'versionId',(select version_id from authoring.publication_heads where episode_id=v_episode_id));
 end if;
 if p_action<>'comment' then return jsonb_build_object('error','INVALID_ACTION','status',400); end if;
 select * into policy from authoring.comment_policies where work_id=v_work_id;
 if policy.comments_enabled is false then return jsonb_build_object('error','COMMENTS_DISABLED','status',403); end if;
 if exists(select 1 from authoring.comment_blocks where work_id=v_work_id and reader_user_id=p_user) then
   return jsonb_build_object('error','COMMENT_BLOCKED','status',403); end if;
 if coalesce(policy.min_read_episodes,0) >
   (select count(*) from authoring.reader_progress where user_id=p_user and work_id=v_work_id and progress>=90) then
   return jsonb_build_object('error','READ_REQUIREMENT','status',403); end if;
 content:=btrim(p_data->>'content');
 if content is null or length(content) not between 1 and 2000 then
   return jsonb_build_object('error','INVALID_COMMENT','status',400); end if;
 if exists(select 1 from unnest(coalesce(policy.blocked_terms,'{}')) term
   where length(term)>0 and position(lower(term) in lower(content))>0) then
   return jsonb_build_object('error','BLOCKED_TERM','status',403); end if;
 if p_data ? 'parentId' then
   begin parent:=(p_data->>'parentId')::uuid; exception when others then
     return jsonb_build_object('error','INVALID_PARENT','status',400); end;
   select * into c from public.comments where id=parent and episode_id=v_episode_id and work_id=v_work_id
     and parent_id is null and not is_deleted and not is_blocked and not is_hidden_by_author;
   if not found then return jsonb_build_object('error','INVALID_PARENT','status',400); end if;
 end if;
 if p_data ? 'anchorIndex' then
   if p_data->>'anchorIndex' !~ '^(0|[1-9][0-9]{0,5})$' then
     return jsonb_build_object('error','INVALID_ANCHOR','status',400); end if;
   idx:=(p_data->>'anchorIndex')::integer;
   select * into h from authoring.publication_heads where episode_id=v_episode_id;
   if not found or h.version_id::text is distinct from p_data->>'versionId' then
     return jsonb_build_object('error','ANCHOR_VERSION_CHANGED','status',409); end if;
   select * into v from authoring.publication_versions where id=h.version_id;
   snippet:=split_part(replace(replace(v.content,E'\r\n',E'\n'),E'\r',E'\n'),E'\n\n',idx+1);
   if snippet='' or encode(sha256(convert_to(snippet,'UTF8')),'hex') is distinct from p_data->>'anchorHash' then
     return jsonb_build_object('error','ANCHOR_CHANGED','status',409); end if;
 end if;
 insert into public.comments(user_id,nickname_snapshot,work_id,episode_id,parent_id,content,
   anchor_version_id,anchor_paragraph,anchor_hash,quote_text,is_spoiler)
 values(p_user,coalesce(nullif(r.nickname,''),nullif(r.username,''),'독자'),v_work_id,v_episode_id,parent,
   content,h.version_id,idx,case when idx is null then null else p_data->>'anchorHash' end,
   case when idx is null then null else left(snippet,300) end,
   coalesce((p_data->>'isSpoiler')::boolean,false)) returning * into c;
 return jsonb_build_object('commentId',c.id);
end $$;
revoke all on function public.stage8_reader(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage8_reader(uuid,text,jsonb) to service_role;

create or replace function authoring.stage49_reader_position(p_user uuid,p_action text,p_data jsonb,p_webtoon boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; position jsonb; v_work bigint; v_episode bigint; w public.works; e public.episodes;
 h authoring.publication_heads; v authoring.publication_versions; idx integer; part_count integer; v_offset numeric; index_key text;
begin
 if p_action not in ('activity','progress') or p_data is null or jsonb_typeof(p_data)<>'object' then
  return jsonb_build_object('error','INVALID_ACTION','status',400); end if;
 if p_action='activity' then
  if p_data<>'{}'::jsonb then return jsonb_build_object('error','INVALID_QUERY','status',400); end if;
  result:=public.stage8_reader(p_user,'activity','{}');
  if result ? 'error' then return result; end if;
  return result||jsonb_build_object('readingHistory',coalesce((select jsonb_agg(x.item order by x.last_read_at desc) from(
   select q.last_read_at,jsonb_build_object('workId',q.work_id::text,'episodeId',q.episode_id::text,
    'episodeNumber',ep.episode_number,'progress',q.progress,'last_read_at',q.last_read_at,
    'position',case when q.position_version_id=current_head.version_id then jsonb_build_object(
     'versionId',q.position_version_id,case when q.position_kind='PANEL' then 'panelIndex' else 'paragraphIndex' end,q.position_paragraph,'offset',q.position_offset) else null end,
    'positionChanged',q.position_version_id is not null and q.position_version_id is distinct from current_head.version_id) item
   from authoring.reader_progress q join public.episodes ep on ep.id=q.episode_id
   join authoring.publication_heads current_head on current_head.episode_id=q.episode_id
   where q.user_id=p_user and authoring.stage49_can_read(p_user,q.work_id,q.episode_id)
    and (p_webtoon or exists(select 1 from public.works history_work where history_work.id=q.work_id and history_work.content_type='NOVEL'))
   order by q.last_read_at desc limit 100) x),'[]'::jsonb));
 end if;
 if not exists(select 1 from public.readers r join auth.users u on u.id=r.auth_user_id
  where u.id=p_user and r.status::text='ACTIVE' and u.email_confirmed_at is not null
   and u.is_anonymous is not true and (u.banned_until is null or u.banned_until<=now())) then
  return jsonb_build_object('error','READER_REQUIRED','status',403); end if;
 if exists(select 1 from jsonb_object_keys(p_data) k where k not in ('workId','episodeId','progress','position'))
  or coalesce(p_data->>'workId','') !~ '^[1-9][0-9]{0,18}$'
  or coalesce(p_data->>'episodeId','') !~ '^[1-9][0-9]{0,18}$' then
  return jsonb_build_object('error','INVALID_QUERY','status',400); end if;
 begin v_work:=(p_data->>'workId')::bigint;v_episode:=(p_data->>'episodeId')::bigint; exception when others then
  return jsonb_build_object('error','INVALID_ID','status',400); end;
 -- Match publication lock order and hold the current head through the position write.
 select * into w from public.works where id=v_work for share;
 perform 1 from authoring.work_state where work_id=v_work for share;
 if w.id is null or (not p_webtoon and w.content_type<>'NOVEL') or not authoring.stage38_work_visible(v_work,authoring.stage41_adult_ok(p_user)) then
  return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 select * into e from public.episodes where id=v_episode and work_id=v_work for share;
 if e.id is null or not authoring.stage8_visible(v_work,v_episode)  then return jsonb_build_object('error','EPISODE_NOT_FOUND','status',404); end if;
 if not authoring.stage49_can_read(p_user,v_work,v_episode) then
  return jsonb_build_object('error','EPISODE_LOCKED','status',403); end if;
 select * into h from authoring.publication_heads where episode_id=v_episode for share;
 if not found then return jsonb_build_object('error','PUBLICATION_NOT_READY','status',409); end if;
 if p_data ? 'position' then
  position:=p_data->'position';
  index_key:=case when w.content_type='WEBTOON' then 'panelIndex' else 'paragraphIndex' end;
  if jsonb_typeof(position)<>'object' or (select count(*) from jsonb_object_keys(position))<>3
   or exists(select 1 from jsonb_object_keys(position) k where k not in ('versionId',index_key,'offset'))
   or coalesce(position->>'versionId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or jsonb_typeof(position->index_key)<>'number' or coalesce(position->>index_key,'') !~ '^(0|[1-9][0-9]{0,5})$'
   or jsonb_typeof(position->'offset')<>'number' then
   return jsonb_build_object('error','INVALID_POSITION','status',400); end if;
  if h.version_id is distinct from (position->>'versionId')::uuid then
   return jsonb_build_object('error','POSITION_VERSION_CHANGED','status',409); end if;
  idx:=(position->>index_key)::integer;v_offset:=(position->>'offset')::numeric;
  select * into v from authoring.publication_versions where id=h.version_id and episode_id=v_episode and work_id=v_work;
  part_count:=coalesce(array_length(string_to_array(replace(replace(v.content,E'\r\n',E'\n'),E'\r',E'\n'),E'\n\n'),1),1);
  if w.content_type='WEBTOON' then part_count:=jsonb_array_length(authoring.webtoon_panels_json(v.webtoon)); end if;
  if idx>=part_count or v_offset<0 or v_offset>1 then
   return jsonb_build_object('error','INVALID_POSITION','status',400); end if;
 end if;
 result:=public.stage8_reader(p_user,'progress',p_data-'position');
 if result ? 'error' then return result; end if;
 if position is not null then
  update authoring.reader_progress set position_kind=case when w.content_type='WEBTOON' then 'PANEL' else 'PARAGRAPH' end,position_version_id=h.version_id,position_paragraph=idx,position_offset=v_offset
   where user_id=p_user and episode_id=v_episode;
 end if;
 return result||jsonb_build_object('positionSaved',position is not null);
end $$;
revoke all on function authoring.stage49_reader_position(uuid,text,jsonb,boolean) from public,anon,authenticated,service_role;

create or replace function public.stage16_reader(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language sql security definer set search_path='' as $$
 select authoring.stage49_reader_position(p_user,p_action,p_data,false)
$$;
revoke all on function public.stage16_reader(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage16_reader(uuid,text,jsonb) to service_role;

create or replace function public.stage18_reader(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language sql security definer set search_path='' as $$
 select authoring.stage49_reader_position(p_user,p_action,p_data,true)
$$;
revoke all on function public.stage18_reader(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.stage18_reader(uuid,text,jsonb) to service_role;

create or replace function public.stage49_episode_comments(p_user uuid,p_work_id bigint,p_episode_id bigint)
returns jsonb language sql stable security definer set search_path='' as $$
 select case when not authoring.stage8_visible(p_work_id,p_episode_id)
   then jsonb_build_object('error','EPISODE_NOT_FOUND','status',404)
   else jsonb_build_object('comments',coalesce((select jsonb_agg(row_to_json(x) order by x.created_at)
    from (select c.id,c.parent_id,c.content,c.nickname_snapshot nickname,
      c.likes_count+(select count(*) from authoring.comment_likes l where l.comment_id=c.id) likes_count,
      case when (select authoring.stage49_can_read(p_user,p_work_id,p_episode_id)) then c.quote_text end quote_text,c.anchor_paragraph,c.anchor_version_id,c.anchor_hash,c.is_spoiler,c.created_at
      from public.comments c where c.episode_id=p_episode_id and c.work_id=p_work_id
      and not c.is_deleted and not c.is_blocked and not c.is_hidden_by_author
      order by c.created_at limit 200) x),'[]'::jsonb),
    'versionId',(select version_id from authoring.publication_heads where episode_id=p_episode_id))
 end
$$;
revoke all on function public.stage49_episode_comments(uuid,bigint,bigint) from public,anon,authenticated;
grant execute on function public.stage49_episode_comments(uuid,bigint,bigint) to service_role;

create or replace function public.stage8_comments(p_work_id bigint,p_episode_id bigint)
returns jsonb language sql stable security definer set search_path='' as $$
 select public.stage49_episode_comments(null,p_work_id,p_episode_id)
$$;
revoke all on function public.stage8_comments(bigint,bigint) from public,anon,authenticated;
grant execute on function public.stage8_comments(bigint,bigint) to service_role;

-- Legacy installations may still grant table-wide reads on comments. The public
-- discussion and authorized excerpt projections above serve all reader requests.
revoke select on public.comments from public,anon,authenticated;
revoke select(quote_text) on public.comments from public,anon,authenticated;

insert into authoring.migrations(version) values('launch-041') on conflict do nothing;
notify pgrst,'reload schema';
commit;
