begin;
set local lock_timeout='5s';

-- Bind the intent to the immutable version, not a reusable episode number.
create table if not exists authoring.finale_versions (
 version_id uuid primary key references authoring.publication_versions(id) on delete cascade
);
alter table authoring.finale_versions enable row level security;
revoke all on authoring.finale_versions from public,anon,authenticated,service_role;

create or replace function authoring.complete_series(wid bigint,eid bigint) returns void
language plpgsql set search_path='' as $$
declare n integer;
begin
 perform 1 from public.works where id=wid for update;
 select episode_number into n from public.episodes where id=eid and work_id=wid
   and status::text='PUBLISHED' and (scheduled_at is null or scheduled_at<=now());
 if n is null or not exists(select from authoring.work_state where work_id=wid and visibility='PUBLIC'
   and moderation_state='CLEAR' and trashed_at is null)
   or exists(select from public.episodes where work_id=wid and episode_number>n and status::text='PUBLISHED')
   or exists(select from authoring.schedules q join public.episodes e on e.id=q.episode_id
     where e.work_id=wid and q.status in ('PENDING','RUNNING')) then
   raise exception using errcode='P7801',message='FINAL_EPISODE_NOT_LAST';
 end if;
 update authoring.work_state set serial_state='COMPLETED',version=version+1,updated_at=now()
   where work_id=wid and serial_state<>'COMPLETED';
 update public.works set is_completed=true,status='COMPLETED'
   where id=wid and (is_completed is distinct from true or status::text<>'COMPLETED');
end $$;
revoke all on function authoring.complete_series(bigint,bigint) from public,anon,authenticated,service_role;

create or replace function authoring.complete_scheduled_series() returns trigger
language plpgsql security definer set search_path='' as $$
declare wid bigint;
begin
 select v.work_id into wid from authoring.finale_versions f join authoring.publication_versions v on v.id=f.version_id
   where f.version_id=new.version_id and v.episode_id=new.episode_id;
 if found then perform authoring.complete_series(wid,new.episode_id); end if;
 return new;
end $$;
revoke all on function authoring.complete_scheduled_series() from public,anon,authenticated,service_role;
drop trigger if exists complete_scheduled_series on authoring.schedules;
create trigger complete_scheduled_series after update of status on authoring.schedules
 for each row when (new.status='SUCCEEDED' and old.status is distinct from new.status)
 execute function authoring.complete_scheduled_series();

-- Keep all existing owner, rights, revision, review and replay checks.
do $$ begin
 if to_regprocedure('authoring.pre_finale_publications(uuid,text,bigint,uuid,bigint,jsonb,uuid)') is null then
   alter function public.creator_publications_v18(uuid,text,bigint,uuid,bigint,jsonb,uuid) rename to pre_finale_publications;
   alter function public.pre_finale_publications(uuid,text,bigint,uuid,bigint,jsonb,uuid) set schema authoring;
 end if;
end $$;
revoke all on function authoring.pre_finale_publications(uuid,text,bigint,uuid,bigint,jsonb,uuid) from public,anon,authenticated,service_role;

create or replace function public.creator_publications_v18(
 p_user_id uuid,p_action text,p_work_id bigint,p_draft_id uuid default null,p_episode_id bigint default null,
 p_data jsonb default '{}',p_key uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; final_requested boolean:=coalesce(p_data->'finalEpisode'='true'::jsonb,false);
 vid uuid; eid bigint; replay boolean; marked boolean; already_public boolean;
begin
 if p_action not in ('publish','finish') then
   r:=authoring.pre_finale_publications(p_user_id,p_action,p_work_id,p_draft_id,p_episode_id,p_data,p_key);
   if p_action='reschedule' and not (r ? 'error') and exists(
     select from authoring.schedules last_slot
     join authoring.finale_versions f on f.version_id=last_slot.version_id
     join authoring.publication_versions v on v.id=f.version_id
     join public.episodes e on e.work_id=v.work_id
     join authoring.schedules earlier on earlier.episode_id=e.id
     where v.work_id=p_work_id and earlier.id<>last_slot.id and earlier.due_at>=last_slot.due_at
       and earlier.status in ('PENDING','RUNNING') and last_slot.status in ('PENDING','RUNNING')
   ) then raise sqlstate 'P7801';end if;
   if p_action='list' and jsonb_typeof(r->'publications')='array' then
     r:=jsonb_set(r,'{publications}',coalesce((select jsonb_agg(
       case when f.version_id is null then x else x||'{"finalEpisode":true}'::jsonb end order by ord)
       from jsonb_array_elements(r->'publications') with ordinality a(x,ord)
       left join authoring.finale_versions f on f.version_id=(x->>'versionId')::uuid),'[]'));
   end if;
   return r;
 end if;
 if p_data ? 'finalEpisode' and jsonb_typeof(p_data->'finalEpisode')<>'boolean' then
   return jsonb_build_object('error','INVALID_PUBLICATION','status',400);
 end if;
 -- The existing read gate verifies the active author and ownership before a state change.
 r:=authoring.pre_finale_publications(p_user_id,'suggest',p_work_id,null,null,'{}',null);
 if r is null or r ? 'error' or not (r ? 'episodeNumber') then return coalesce(r,'{"error":"AUTHOR_REQUIRED","status":403}'); end if;
 perform 1 from public.works w join public.authors a on a.id=w.author_id
   where w.id=p_work_id and a.auth_user_id=p_user_id and a.status::text='APPROVED' for update of w;
 if not found then return jsonb_build_object('error','AUTHOR_REQUIRED','status',403); end if;
 if p_action='finish' then
   perform authoring.complete_series(p_work_id,p_episode_id);
   return jsonb_build_object('completed',true,'episodeId',p_episode_id::text);
 end if;
 select result_version_id into vid from authoring.publish_requests where work_id=p_work_id and idempotency_key=p_key;
 replay:=found;
 if replay then
   marked:=exists(select from authoring.finale_versions where version_id=vid);
   if marked<>final_requested then return jsonb_build_object('error','REQUEST_CONFLICT','status',409);end if;
 else
   select exists(select from authoring.drafts d join public.episodes e on e.id=d.episode_id
     where d.id=p_draft_id and d.work_id=p_work_id and
       (e.status::text='PUBLISHED' or exists(select from authoring.publication_heads h where h.episode_id=e.id)))
     into already_public;
   if final_requested and already_public then raise sqlstate 'P7801'; end if;
   if not already_public and (exists(select from authoring.work_state where work_id=p_work_id and serial_state='COMPLETED')
       or exists(select from authoring.finale_versions f join authoring.schedules q on q.version_id=f.version_id
         join public.episodes e on e.id=q.episode_id where e.work_id=p_work_id and q.status in ('PENDING','RUNNING'))) then
     return jsonb_build_object('error','SERIES_ALREADY_FINAL','status',409);
   end if;
 end if;
 r:=authoring.pre_finale_publications(p_user_id,p_action,p_work_id,p_draft_id,p_episode_id,p_data-'finalEpisode',p_key);
 if not final_requested or r ? 'error' then return r;end if;
 if not replay then
   vid:=(r#>>'{publication,versionId}')::uuid;
   eid:=(r#>>'{publication,episodeId}')::bigint;
   if vid is null or eid is null then raise sqlstate 'P7801';end if;
   insert into authoring.finale_versions(version_id) values(vid);
   if r#>>'{publication,status}'='PUBLISHED' then
     perform authoring.complete_series(p_work_id,eid);
   elsif r#>>'{publication,status}'='SCHEDULED' then
     if exists(select from public.episodes e left join authoring.schedules q
       on q.episode_id=e.id and q.status in ('PENDING','RUNNING')
       where e.work_id=p_work_id and e.id<>eid and
         ((e.episode_number>(r#>>'{publication,episodeNumber}')::int and (e.status::text='PUBLISHED' or q.id is not null))
          or q.due_at>=(r#>>'{publication,dueAt}')::timestamptz)) then raise sqlstate 'P7801';end if;
   else raise sqlstate 'P7801';end if;
 end if;
 return jsonb_set(r,'{publication,finalEpisode}','true');
exception when sqlstate 'P7801' then
 return jsonb_build_object('error','FINAL_EPISODE_NOT_LAST','status',409);
end $$;
revoke all on function public.creator_publications_v18(uuid,text,bigint,uuid,bigint,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.creator_publications_v18(uuid,text,bigint,uuid,bigint,jsonb,uuid) to service_role;
insert into authoring.migrations(version) values('launch-078') on conflict do nothing;
notify pgrst,'reload schema';
commit;
