import assert from 'node:assert/strict';
import {createSecureApi} from '../../server/secure-api.mjs';
const j=JSON.stringify;

// Each client has a separate authentication token and API instance. Only the account and database are shared.
export function deviceForReader(token,reader,query) {
  const env = {P0_API_ENABLED:'true', READER_SERVICE_ENABLED:'true', EPISODE_ENTITLEMENTS_ENABLED:'true',
    NEXT_PUBLIC_SUPABASE_URL:'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_test',
    SUPABASE_URL:'https://example.supabase.co', SUPABASE_SECRET_KEY:'sb_secret_test'};
  const api = createSecureApi({fetchImpl: async (input,init = {}) => {
    const path = new URL(String(input)).pathname;
    if (path === '/auth/v1/user') {
      assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+token);
      return Response.json({id:reader,email_confirmed_at:'2026-01-01'});
    }
    if (path.endsWith('/p0_migration_status')) return Response.json([{phase:'locked'}]);
    if (path.endsWith('/readers')) return Response.json([{id:1,auth_user_id:reader,status:'ACTIVE'}]);
    if (path.endsWith('/authors') || path.endsWith('/admin_users')) return Response.json([]);
    const b = JSON.parse(init.body);
    assert.equal(b.p_user,reader);
    if (path.endsWith('/rpc/stage41_episode_quote')) return Response.json(await query(
      'select public.stage41_episode_quote($1,$2,$3,$4) result',[b.p_user,b.p_work_id,b.p_episode_id,b.p_episode_number]));
    if (path.endsWith('/rpc/stage41_episode_content')) return Response.json(await query(
      'select public.stage41_episode_content($1,$2) result',[b.p_user,b.p_episode_id]));
    if (path.endsWith('/rpc/stage41_unlock_episode')) return Response.json(await query(
      'select public.stage41_unlock_episode($1,$2) result',[b.p_user,j(b.p_data)]));
    assert.fail('Unexpected upstream request '+path);
  }});
  return (path,body) => api(new Request('https://app.test'+path,{method:body?'POST':'GET',
    headers:{Authorization:'Bearer '+token,Origin:'https://app.test','Content-Type':'application/json'},
    ...(body ? {body:j(body)} : {})}),env);
}
