-- Retire ad and campaign grants while retaining their immutable historical records.
-- The commerce TEST schema and the original private API are optional installations.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $migration$
begin
  if to_regprocedure('commerce.op04_access(uuid,bigint,integer,integer)') is not null then
    execute $ddl$
      create or replace function commerce.op04_access(p_user uuid, p_episode bigint, p_number integer, p_points integer)
      returns text language sql stable set search_path = '' as $body$
        select case when p_number between 1 and 2 then 'MEMBER_FREE'
          when exists (select 1 from commerce.op04_entitlements r where r.user_id = p_user
            and r.episode_id = p_episode and r.revoked_at is null and (r.expires_at is null or r.expires_at > now()))
          then 'OWNED' else 'LOCKED' end
      $body$
    $ddl$;
    execute $ddl$
      create or replace function commerce.op04_price(p_episode bigint) returns commerce.op04_policies
      language sql stable set search_path = '' as $body$
        select p from commerce.op04_policies p join public.episodes e on e.id = p_episode
        where p.starts_at <= now() and p.points > 0 and
          (p.scope='DEFAULT' or p.scope='WORK' and p.target_id=e.work_id or p.scope='EPISODE' and p.target_id=e.id)
        order by case p.scope when 'EPISODE' then 3 when 'WORK' then 2 else 1 end desc,
          p.starts_at desc, p.sequence desc limit 1
      $body$
    $ddl$;
  end if;

  if to_regprocedure('commerce.op05_points_base(uuid,text,jsonb)') is not null then
    execute $ddl$
      create or replace function public.op04_points_test(p_user uuid, p_action text, p_data jsonb default '{}')
      returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $body$
      declare result jsonb; total bigint; reserved bigint; current_access text; current_entitlement uuid;
      begin
        if p_action='admin-policy' and p_data->>'points'='0' then
          return jsonb_build_object('error','INVALID_POINTS_REQUEST','status',400);
        end if;
        begin
          result := commerce.op05_points_base(p_user,p_action,p_data);
        exception when raise_exception then
          if sqlerrm <> 'OP05_AVAILABLE_POINTS_REQUIRED' then raise; end if;
          return jsonb_build_object('error','INSUFFICIENT_POINTS','status',409);
        end;
        if result ? 'error' then return result; end if;
        if p_action in ('wallet','quote','purchase') then
          perform pg_advisory_xact_lock(hashtextextended('op04-wallet:' || p_user,0));
          select coalesce((select balance_points from commerce.op04_wallets where user_id=p_user),0),
            commerce.op05_reserved(p_user) into total,reserved;
          result := result || jsonb_build_object('balancePoints',total-reserved,'totalPoints',total,'reservedPoints',reserved);
        elsif p_action='admin-state' then
          result := jsonb_set(result,'{defaults,pricePoints}',(select to_jsonb(points)
            from commerce.op04_policies where scope='DEFAULT' and starts_at<=now() and points>0
            order by starts_at desc,sequence desc limit 1));
        end if;
        -- Keep the historical charge intact, but a replay must reflect today's access.
        if p_action='purchase' and result->>'replayed'='true' then
          select commerce.op04_access(p_user,e.episode_id,e.episode_number,null),t.id
            into current_access,current_entitlement from commerce.op04_episode_rows() e
            left join commerce.op04_entitlements t on t.user_id=p_user and t.episode_id=e.episode_id
              and t.revoked_at is null and (t.expires_at is null or t.expires_at>now())
            where e.episode_id=(result->>'episodeId')::bigint
              and exists(select 1 from commerce.op04_works w where w.work_id=e.work_id and w.enabled);
          if not found then return jsonb_build_object('error','CONTENT_NOT_AVAILABLE','status',404); end if;
          if current_access='LOCKED' then return jsonb_build_object('error','EPISODE_LOCKED','status',403); end if;
          result := result || jsonb_build_object('access',current_access,'entitlementId',
            case when current_access='OWNED' then current_entitlement end);
        end if;
        return result;
      end $body$
    $ddl$;
  end if;

  if to_regprocedure('private.get_episode_content(bigint)') is not null then
    revoke execute on function private.get_episode_content(bigint) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('private.can_read_episode(bigint)') is not null then
    revoke execute on function private.can_read_episode(bigint) from public, anon, authenticated, service_role;
  end if;
end
$migration$;

drop function if exists private.grant_rewarded_ad_unlock(uuid,bigint,uuid);
drop function if exists public.op06_rewards(uuid,text,jsonb);
drop function if exists public.op06_apply_reward(jsonb);
drop function if exists commerce.op06_reward_access(uuid,bigint,text);
drop function if exists commerce.op06_session(uuid,boolean);
drop function if exists commerce.op06_state();
drop function if exists commerce.op06_policy(uuid);
commit;
