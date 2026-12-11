import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const baseEnv = {
  P0_API_ENABLED: 'true',
  AUTHOR_OPERATIONS_ENABLED: 'true',
  CREATOR_ANALYTICS_V2_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

function makeFetch({ isAuthor = true, rpcHandler } = {}) {
  return async (url, init) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/rest/v1/p0_migration_status') {
      return Response.json([{ version: 'p0-20260921', phase: 'locked' }]);
    }
    if (parsed.pathname === '/auth/v1/user') {
      return Response.json({ id: uid, email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: false });
    }
    if (parsed.pathname === '/rest/v1/readers') {
      return Response.json([{ id: 1, auth_user_id: uid, username: 'u1', nickname: '회원', status: 'ACTIVE' }]);
    }
    if (parsed.pathname === '/rest/v1/authors') {
      return Response.json(isAuthor ? [{ id: 1, auth_user_id: uid, username: 'a1', pen_name: '필명', status: 'APPROVED' }] : []);
    }
    if (parsed.pathname === '/rest/v1/admin_users') {
      return Response.json([]);
    }
    if (parsed.pathname.startsWith('/rest/v1/rpc/')) {
      const body = init?.body ? JSON.parse(init.body) : {};
      return rpcHandler(parsed.pathname.replace('/rest/v1/rpc/', ''), body);
    }
    return Response.json({ error: 'UNEXPECTED_' + parsed.pathname }, { status: 500 });
  };
}

const jsonReq = (path, { method = 'GET', origin = 'https://app.test', auth = true, body } = {}) => new Request(
  'https://app.test' + path,
  {
    method,
    headers: {
      ...(auth ? { Authorization: 'Bearer h.p.s' } : {}),
      ...(method === 'POST' ? { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  }
);

test('server/creator-analytics-api.mjs contains zero node:* imports (Cloudflare compatible)', async () => {
  const src = await readFile(new URL('../server/creator-analytics-api.mjs', import.meta.url), 'utf8');
  assert.equal(/from\s+['"]node:/.test(src), false);
});

test('public-config exposes creatorAnalyticsV2Enabled strictly when CREATOR_ANALYTICS_V2_ENABLED and prerequisites are true', async () => {
  for (const missing of ['CREATOR_ANALYTICS_V2_ENABLED', 'P0_API_ENABLED', 'AUTHOR_OPERATIONS_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    assert.equal(res.status, 200);
    const ctx = { window: {} };
    vm.runInNewContext(await res.text(), ctx);
    assert.equal(ctx.window.WEBNOVELS_CONFIG.creatorAnalyticsV2Enabled, missing === null);
  }
});

test('Stage 44 endpoints fail closed (503) when CREATOR_ANALYTICS_V2_ENABLED is false', async () => {
  const api = createSecureApi({ fetchImpl: makeFetch({ rpcHandler: () => Response.json({}) }) });
  const envOff = { ...baseEnv, CREATOR_ANALYTICS_V2_ENABLED: 'false' };

  for (const req of [
    jsonReq('/api/v2/creator/analytics/overview'),
    jsonReq('/api/v2/creator/analytics/work?workId=10'),
    jsonReq('/api/v2/reader/analytics/referral', { method: 'POST', auth: false, body: { workId: '10', sourceChannel: 'HOME' } })
  ]) {
    const res = await api(req, envOff);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'CREATOR_ANALYTICS_V2_NOT_ACTIVATED');
  }
});

test('creator analytics endpoints enforce APPROVED author role, period bounds, and forward RPC payloads', async () => {
  const calls = [];
  const authorApi = createSecureApi({
    fetchImpl: makeFetch({
      isAuthor: true,
      rpcHandler: (fn, body) => {
        calls.push({ fn, body });
        if (fn === 'stage44_creator_overview') {
          return Response.json({ periodDays: 14, totalWorks: 1, totalPointsRevenue: 650, totalWufClaims: 1, totalBundleOrders: 1, topChannel: 'HOME', works: [] });
        }
        return Response.json({ workId: '10', periodDays: 14, summary: { state: 'READY', uniqueReaders: 12 }, funnel: [], conversions: { totalPointsRevenue: 650 }, referrals: { totalVisits: 4, channels: [] } });
      }
    })
  });
  const readerOnlyApi = createSecureApi({
    fetchImpl: makeFetch({ isAuthor: false, rpcHandler: () => Response.json({}) })
  });

  // Non-author gets 403 AUTHOR_REQUIRED
  const deniedOv = await readerOnlyApi(jsonReq('/api/v2/creator/analytics/overview'), baseEnv);
  assert.equal(deniedOv.status, 403);
  assert.equal((await deniedOv.json()).error, 'AUTHOR_REQUIRED');

  // Unauthenticated gets 401
  assert.equal((await authorApi(jsonReq('/api/v2/creator/analytics/work?workId=10', { auth: false }), baseEnv)).status, 401);

  // Invalid periodDays rejected
  const badPeriod = await authorApi(jsonReq('/api/v2/creator/analytics/work?workId=10&periodDays=15'), baseEnv);
  assert.equal(badPeriod.status, 400);
  assert.equal((await badPeriod.json()).error, 'INVALID_ANALYTICS_QUERY');

  // Valid overview + work analytics
  const ovRes = await authorApi(jsonReq('/api/v2/creator/analytics/overview?periodDays=14'), baseEnv);
  assert.equal(ovRes.status, 200);
  assert.equal((await ovRes.json()).totalPointsRevenue, 650);
  assert.equal(calls[0].fn, 'stage44_creator_overview');
  assert.equal(calls[0].body.p_query.periodDays, 14);

  const wRes = await authorApi(jsonReq('/api/v2/creator/analytics/work?workId=10&periodDays=14&episodeLimit=25'), baseEnv);
  assert.equal(wRes.status, 200);
  assert.equal(calls[1].fn, 'stage44_creator_analytics');
  assert.equal(calls[1].body.p_work_id, '10');
  assert.equal(calls[1].body.p_query.episodeLimit, 25);
});

test('POST /api/v2/reader/analytics/referral enforces same-origin, validates channel/detail, and allows anonymous reads', async () => {
  const calls = [];
  const api = createSecureApi({
    fetchImpl: makeFetch({
      rpcHandler: (fn, body) => {
        calls.push({ fn, body });
        return Response.json({ recorded: true, channel: body.p_data.sourceChannel });
      }
    })
  });

  // Missing Origin -> 403 ORIGIN_REQUIRED
  const noOrigin = await api(
    jsonReq('/api/v2/reader/analytics/referral', { method: 'POST', origin: '', auth: false, body: { workId: '10', sourceChannel: 'DISCOVER' } }),
    baseEnv
  );
  assert.equal(noOrigin.status, 403);
  assert.equal((await noOrigin.json()).error, 'ORIGIN_REQUIRED');

  // Cross-origin -> 403
  const cross = await api(
    jsonReq('/api/v2/reader/analytics/referral', { method: 'POST', origin: 'https://evil.test', auth: false, body: { workId: '10', sourceChannel: 'DISCOVER' } }),
    baseEnv
  );
  assert.equal(cross.status, 403);

  // Invalid channel or XSS detail -> 400 INVALID_REFERRAL
  const badCh = await api(
    jsonReq('/api/v2/reader/analytics/referral', { method: 'POST', auth: false, body: { workId: '10', sourceChannel: 'BOGUS' } }),
    baseEnv
  );
  assert.equal(badCh.status, 400);
  assert.equal((await badCh.json()).error, 'INVALID_REFERRAL');

  const badXss = await api(
    jsonReq('/api/v2/reader/analytics/referral', { method: 'POST', auth: false, body: { workId: '10', sourceChannel: 'SHARE', sourceDetail: '<script>' } }),
    baseEnv
  );
  assert.equal(badXss.status, 400);

  // Valid anonymous referral
  const ok = await api(
    jsonReq('/api/v2/reader/analytics/referral', { method: 'POST', auth: false, body: { workId: '10', sourceChannel: 'new_booster', sourceDetail: 'cohort14' } }),
    baseEnv
  );
  assert.equal(ok.status, 200);
  assert.equal(calls[0].fn, 'stage44_record_referral');
  assert.equal(calls[0].body.p_user, null);
  assert.equal(calls[0].body.p_data.sourceChannel, 'NEW_BOOSTER');
  assert.equal(calls[0].body.p_data.sourceDetail, 'cohort14');
});

test('serial report only accepts author-owned inputs and server-selected privacy and settlement switches',async()=>{
 const calls=[],root='/api/v2/creator/analytics/overview?report=operations';
 const api=createSecureApi({fetchImpl:makeFetch({rpcHandler:(fn,body)=>{calls.push({fn,body});return Response.json({works:[]});}})});
 const cfg={...baseEnv,SETTLEMENT_LEDGER_V2_ENABLED:'true'};
 for(const invalid of ['&p_user=x','&month=2026-13','&page=01','&page=100001','&report=operations','&workId=0','&p_measure=true']){
  assert.equal((await api(jsonReq(root+invalid),cfg)).status,400);
 }
 assert.equal((await api(jsonReq(root,{auth:false}),cfg)).status,401);
 const readerApi=createSecureApi({fetchImpl:makeFetch({isAuthor:false,rpcHandler:()=>{throw Error('unexpected RPC');}})});
 assert.equal((await readerApi(jsonReq(root),cfg)).status,403);assert.equal(calls.length,0);
 assert.equal((await api(jsonReq(root+'&month=2025-12&workId=40&page=1&episodePage=2'),cfg)).status,200);
 assert.deepEqual(calls[0],{fn:'creator_serial_report',body:{p_user:uid,p_month:'2025-12',p_work:'40',p_page:1,p_episode_page:2,p_measure:false,p_finance:true}});
});
