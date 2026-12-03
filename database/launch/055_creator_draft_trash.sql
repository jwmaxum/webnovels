begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select 1 from authoring.migrations where version='launch-054') then
  raise exception 'Reviewed launch-054 prerequisite required';
 end if;
end $$;

create or replace function public.creator_trash_draft(p_user uuid,p_work bigint,p_draft uuid,p_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 a public.authors;
 s authoring.work_state;
 d authoring.drafts;
 e public.episodes;
begin
 if p_work is null or p_work<1 or p_draft is null or p_revision is null or p_revision<1 then
  return jsonb_build_object('error','INVALID_FIELD','status',400);
 end if;
 -- Match the draft-save lock order so an older revision cannot delete newer work.
 select * into a from public.authors where auth_user_id=p_user for update;
 if not found or a.status::text is distinct from 'APPROVED' then return jsonb_build_object('error','AUTHOR_REQUIRED','status',403); end if;
 if not exists(select 1 from auth.users u where u.id=p_user and u.email_confirmed_at is not null and u.is_anonymous is not true
  and (u.banned_until is null or u.banned_until<=now()) and nullif(to_jsonb(u)->>'deleted_at','') is null)
  or exists(select 1 from public.readers where auth_user_id=p_user and status::text is distinct from 'ACTIVE')
  or exists(select 1 from public.admin_users where auth_user_id=p_user and is_active is distinct from true) then
  return jsonb_build_object('error','ACCOUNT_INACTIVE','status',403);
 end if;
 select ws.* into s from authoring.work_state ws join public.works w on w.id=ws.work_id and w.author_id=ws.author_id
  where ws.work_id=p_work and ws.author_id=a.id for update of ws;
 if not found then return jsonb_build_object('error','WORK_NOT_FOUND','status',404); end if;
 select * into d from authoring.drafts where id=p_draft and work_id=p_work and author_id=a.id for update;
 if not found then return jsonb_build_object('error','DRAFT_NOT_FOUND','status',404); end if;
 if d.current_revision<>p_revision then return jsonb_build_object('error','DRAFT_CONFLICT','status',409); end if;
 if d.lifecycle='TRASHED' then return jsonb_build_object('id',d.id,'lifecycle',d.lifecycle); end if;
 if s.trashed_at is not null or s.moderation_state<>'CLEAR' or d.lifecycle<>'ACTIVE' then
  return jsonb_build_object('error','DRAFT_READ_ONLY','status',409);
 end if;
 if d.episode_id is not null then
  select * into e from public.episodes where id=d.episode_id and work_id=p_work;
  if e.status::text='PUBLISHED' or (to_jsonb(e)->>'published_at') is not null
   or exists(select 1 from authoring.publication_heads where episode_id=d.episode_id) then
   return jsonb_build_object('error','DRAFT_READ_ONLY','status',409);
  end if;
  if e.status::text='SCHEDULED' or (to_jsonb(e)->>'scheduled_at')::timestamptz>now()
   or exists(select 1 from authoring.schedules where episode_id=d.episode_id and status in ('PENDING','RUNNING')) then
   return jsonb_build_object('error','DRAFT_SCHEDULE_ACTIVE','status',409);
  end if;
 end if;
 update authoring.drafts set lifecycle='TRASHED',trashed_at=now(),updated_at=now() where id=d.id;
 return jsonb_build_object('id',d.id,'lifecycle','TRASHED');
end $$;
revoke all on function public.creator_trash_draft(uuid,bigint,uuid,bigint) from public,anon,authenticated;
grant execute on function public.creator_trash_draft(uuid,bigint,uuid,bigint) to service_role;

insert into authoring.migrations(version) values('launch-055') on conflict do nothing;
notify pgrst,'reload schema';
commit;
