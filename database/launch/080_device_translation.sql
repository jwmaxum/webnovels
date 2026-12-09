-- Apply after 079 (also reapply after installing the optional stage 48 functions).
begin;
set local lock_timeout='5s';
do $migration$
declare fn regprocedure; src text;
begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true' then
   raise exception 'Reviewed migration required';
 end if;
 perform 'public.novel_translation_author(uuid,text,bigint,bigint,text,jsonb)'::regprocedure;
 for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
   ('novel_translation_author','stage48_novel_translation_author','novel_translation_public','stage48_episode_translation','stage48_seo_work_locales')
 loop
   src:=pg_get_functiondef(fn);
   if strpos(src,'device-translation-v1')>0 then continue; end if;
   if strpos(src,'google-cloud-translation-v1')=0 then raise exception 'Unexpected consent contract %',fn;end if;
   if strpos(src,'required_consent constant')>0 then
     -- A fresh consent is required for new processing. Withdrawal remains available.
     src:=replace(src,'google-cloud-translation-v1','device-translation-v1');
     src:=replace(src,'''generationEnabled'',',
       '''remainingCharacters'',(select greatest(0,character_limit-reserved_characters) from authoring.novel_translation_settings where singleton),''canWithdraw'',' ||
       case when strpos(src,'v_required_consent')>0
         then 'v_pilot.consented_at is not null and v_pilot.revoked_at is null'
         else 'pilot.consented_at is not null and pilot.revoked_at is null' end || ',''generationEnabled'',');
     if strpos(src,'''remainingCharacters''')=0 then raise exception 'Unexpected state contract %',fn;end if;
   else
     -- Preserve already approved versions until withdrawal, new consent or source change.
     src:=replace(src,$old$pilot.consent_version='google-cloud-translation-v1'$old$,
       $new$pilot.consent_version in ('google-cloud-translation-v1','device-translation-v1')$new$);
   end if;
   if strpos(src,'device-translation-v1')=0 then raise exception 'Unexpected consent predicate %',fn;end if;
   execute src;
 end loop;
end $migration$;

-- Reuse the owner, version, consent, quota and segment guards in one transaction.
-- No provider call or partial PROCESSING job can survive an invalid submission.
create or replace function public.store_device_translation(
 p_user uuid,p_work bigint,p_episode bigint,p_locale text,p_data jsonb,p_v2 boolean
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 target text:=case when p_v2 then 'public.stage48_novel_translation_author' else 'public.novel_translation_author' end;
 result jsonb;
begin
 begin
   execute 'select '||target||'($1,$2,$3,$4,$5,$6)' into result
     using p_user,'claim'::text,p_work,p_episode,p_locale,p_data-'segments';
   if result ? 'error' then return result;end if;
   execute 'select '||target||'($1,$2,$3,$4,$5,$6)' into result
     using p_user,'finish'::text,p_work,p_episode,p_locale,
       jsonb_build_object('versionId',p_data->'versionId','jobId',result->'jobId','segments',p_data->'segments');
   if result->>'state' is distinct from 'DRAFT' then raise sqlstate 'WN080';end if;
 exception when sqlstate 'WN080' then
   return coalesce(result,jsonb_build_object('error','TRANSLATION_UNAVAILABLE','status',503));
 end;
 return result;
end $$;
revoke all on function public.store_device_translation(uuid,bigint,bigint,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.store_device_translation(uuid,bigint,bigint,text,jsonb,boolean) to service_role;
notify pgrst,'reload schema';
commit;
