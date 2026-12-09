-- A single-episode trial must never roll forward to the next eligible episode.
begin;
set local lock_timeout='5s';
do $$ begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
 or to_regprocedure('authoring.pilot_rows(bigint)') is null then raise exception 'Reviewed 081 required'; end if;
end $$;
alter table authoring.novel_translation_works
 add column if not exists pinned_episode bigint,
 add column if not exists pinned_version uuid;
create or replace function authoring.pilot_rows(p_work bigint)
returns table(episode_id bigint,episode_number bigint,item jsonb)
language sql stable security definer set search_path='' as $$
 select e.episode_id,e.episode_number::bigint,e.item
 from authoring.novel_translation_works p
 cross join lateral authoring.stage16_episode_rows(p.work_id,now()) e
 where p.work_id=p_work and p.selected and e.item->>'is_free'='true' and e.item->>'access_policy'='FREE'
 and ((p.pinned_episode is null and p.pinned_version is null) or
      (e.episode_id=p.pinned_episode and e.item->>'versionId'=p.pinned_version::text))
 order by e.episode_number,e.episode_id
 limit (select pilot_episodes from authoring.novel_translation_works where work_id=p_work)
$$;
revoke all on function authoring.pilot_rows(bigint) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
