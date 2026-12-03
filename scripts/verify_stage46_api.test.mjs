import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';

const adminUid = '11111111-1111-4111-8111-111111111111';
const noticeId = '22222222-2222-4222-8222-222222222222';
const policyId = '33333333-3333-4333-8333-333333333333';

const baseEnv = {
  P0_API_ENABLED: 'true',
  ADMIN_OPERATIONS_ENABLED: 'true',
  ADMIN_CMS_V2_ENABLED: 'true',
  POINTS_TEST_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

function makeFetch({ adminRole = 'SUPER_ADMIN', isActive = true, rpcHandler, oracleOk = true } = {}) {
  return async (url, init) => {
    const parsed = new URL(url);
    if (parsed.hostname === 'api.upbit.com') {
      if (!oracleOk) return new Response('down', { status: 503 });
      return Response.json([
        { market: 'KRW-TRX', trade_price: 310 },
        { market: 'KRW-SOL', trade_price: 250000 },
        { market: 'KRW-AVAX', trade_price: 42000 },
        { market: 'KRW-USDT', trade_price: 1400 },
        { market: 'KRW-USDC', trade_price: 1400 }
      ]);
    }
    if (parsed.hostname === 'api.coingecko.com') {
      if (!oracleOk) return new Response('down', { status: 503 });
      return Response.json({ binancecoin: { krw: 880000 }, tron: { krw: 310 }, solana: { krw: 250000 }, 'avalanche-2': { krw: 42000 }, tether: { krw: 1400 }, 'usd-coin': { krw: 1400 } });
    }
    if (parsed.pathname === '/rest/v1/p0_migration_status') {
      return Response.json([{ version: 'p0-20260921', phase: 'locked' }]);
    }
    if (parsed.pathname === '/auth/v1/user') {
      return Response.json({ id: adminUid, email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: false });
    }
    if (parsed.pathname === '/rest/v1/readers') {
      return Response.json([]);
    }
    if (parsed.pathname === '/rest/v1/authors') {
      return Response.json([]);
    }
    if (parsed.pathname === '/rest/v1/admin_users') {
      return Response.json(adminRole ? [{ id: adminUid, auth_user_id: adminUid, username: 'adm', nickname: '관리자', role: adminRole, permissions: [], is_active: isActive }] : []);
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

test('admin-cms-v2-api.mjs contains zero node:* imports and fails closed when disabled', async () => {
  const src = await readFile(new URL('../server/admin-cms-v2-api.mjs', import.meta.url), 'utf8');
  assert.equal(/from\s+['"]node:/.test(src), false);

  for (const missing of ['ADMIN_CMS_V2_ENABLED', 'ADMIN_OPERATIONS_ENABLED', 'P0_API_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    const ctx = { window: {} };
    vm.runInNewContext(await res.text(), ctx);
    assert.equal(ctx.window.WEBNOVELS_CONFIG.adminCmsV2Enabled, missing === null);
  }

  const handler = createSecureApi({ fetchImpl: makeFetch({ rpcHandler: () => Response.json({}) }) });
  const offRes = await handler(jsonReq('/api/v2/notices', { auth: false }), { ...baseEnv, ADMIN_CMS_V2_ENABLED: 'false' });
  assert.equal(offRes.status, 503);
  assert.equal((await offRes.json()).error, 'ADMIN_CMS_V2_NOT_ACTIVATED');
});

test('home queues read as the verified actor and adapt to enabled processing routes', async () => {
  const path = '/api/v2/admin/cms/work-queues';
  const calls = [];
  const queues = { publicationChanges: 0, support: 2, deposits: 3, payouts: 1 };
  const handler = createSecureApi({ fetchImpl: makeFetch({ rpcHandler: (name, body) => {
    calls.push({ name, body });
    return Response.json({ queues });
  } }) });
  const env = {
    ...baseEnv, AUTHOR_PUBLICATION_REVIEW_ENABLED: 'true', ADMIN_WORKFLOW_ENABLED: 'true',
    CRYPTO_COMMERCE_ENABLED: 'true', SETTLEMENT_LEDGER_V2_ENABLED: 'true'
  };
  const response = await handler(jsonReq(path), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { queues });
  assert.deepEqual(calls.at(-1), { name: 'admin_home_queues', body: {
    p_admin: adminUid, p_publication: true, p_deposits: true, p_payouts: true
  } });
  assert.equal((await handler(jsonReq(path), baseEnv)).status, 200);
  assert.deepEqual(calls.at(-1).body, { p_admin: adminUid, p_publication: false, p_deposits: false, p_payouts: false });
  assert.equal((await handler(jsonReq(path, { auth: false }), env)).status, 401);
  assert.equal((await handler(jsonReq(path + '?p_admin=' + adminUid), env)).status, 400);
  assert.equal((await handler(jsonReq(path, { method: 'POST' }), env)).status, 405);
  assert.equal(calls.length, 2);
});

test('public notices endpoint allows GET notices/policies and rejects bad queries/methods', async () => {
  const handler = createSecureApi({
    fetchImpl: makeFetch({
      rpcHandler: (rpc, body) => {
        assert.equal(rpc, 'stage46_public_notices_and_policies');
        return Response.json({ kind: body.p_kind, items: [{ id: noticeId, title: '공지' }] });
      }
    })
  });
  const okRes = await handler(jsonReq('/api/v2/notices?kind=notices&limit=5', { auth: false }), baseEnv);
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.json()).items.length, 1);

  const badQuery = await handler(jsonReq('/api/v2/notices?foo=bar', { auth: false }), baseEnv);
  assert.equal(badQuery.status, 400);

  const badMethod = await handler(jsonReq('/api/v2/notices', { method: 'POST', auth: false, body: {} }), baseEnv);
  assert.equal(badMethod.status, 405);
});

test('admin CMS jump, crypto-finance, notices, and policies enforce auth, Origin, and strict allowlists', async () => {
  const calls = [];
  const handler = createSecureApi({
    fetchImpl: makeFetch({
      rpcHandler: (rpc, body) => {
        calls.push({ rpc, body });
        if (rpc === 'stage46_admin_jump') return Response.json({ query: body.p_query, matches: [{ kind: 'WORK', id: '1', href: '/admin/content?tab=works&workId=1' }] });
        if (rpc === 'stage46_admin_crypto_finance_overview') return Response.json({ ready: true, unmatchedPendingCount: 0, recentOrders: [], unmatchedDeposits: [], linkedWalletsByChain: [], settlementsByStatus: [], recentStatements: [], recentReconciliations: [] });
        if (rpc === 'admin_first_crypto_topup_audit') return Response.json({status:'WAITING'});
        if (rpc === 'stage46_admin_notices') return Response.json({ ready: true, saved: body.p_action !== 'list', notices: [] });
        if (rpc === 'stage46_admin_policies') return Response.json(body.p_action==='preview'
          ? {draft:{id:policyId,policyType:'TERMS'},current:null,reviewToken:'a'.repeat(64),canPublish:true}
          : { ready: true, saved: body.p_action !== 'list', policies: [] });
        return Response.json({});
      }
    })
  });

  // Missing Origin on POST rejected
  const noOrigin = await handler(jsonReq('/api/v2/admin/cms/jump', { method: 'POST', origin: '', body: { query: '10' } }), baseEnv);
  assert.equal(noOrigin.status, 403);

  // Unknown field on jump rejected
  const extraField = await handler(jsonReq('/api/v2/admin/cms/jump', { method: 'POST', body: { query: '10', extra: 1 } }), baseEnv);
  assert.equal(extraField.status, 400);
  assert.equal((await extraField.json()).error, 'FIELD_NOT_ALLOWED');

  // Valid jump succeeds
  const jumpOk = await handler(jsonReq('/api/v2/admin/cms/jump', { method: 'POST', body: { query: 'work:1' } }), baseEnv);
  assert.equal(jumpOk.status, 200);
  assert.equal((await jumpOk.json()).matches[0].kind, 'WORK');

  // Crypto finance overview returns quotes, treasuries, and testIsolation flags
  const financeRes = await handler(jsonReq('/api/v2/admin/cms/crypto-finance'), baseEnv);
  assert.equal(financeRes.status, 200);
  const financeBody = await financeRes.json();
  assert.equal(financeBody.firstTopup.status,'WAITING');
  assert.equal(financeBody.oracleStatus.available, true);
  assert.equal(financeBody.quotes.prices.BNB, 880000);
  assert.equal(financeBody.testIsolation.activeTestFlags.pointsTestEnabled, true);
  assert.equal(financeBody.testIsolation.isolatedRoute, '/admin/settings?tab=tools');

  // Notice publish validates UUID and reason
  const pubOk = await handler(jsonReq('/api/v2/admin/cms/notices', { method: 'POST', body: { action: 'publish', id: noticeId, reason: '정기 점검 게시' } }), baseEnv);
  assert.equal(pubOk.status, 200);

  // Policy create validates versionLabel and body length
  const badPolicy = await handler(jsonReq('/api/v2/admin/cms/policies', { method: 'POST', body: { action: 'create', policyType: 'TERMS', versionLabel: 'bad version!', title: '제목', body: '짧은본문입니다열자넘음', reason: '사유' } }), baseEnv);
  assert.equal(badPolicy.status, 400);

  const preview = await handler(jsonReq('/api/v2/admin/cms/policies', { method: 'POST', body: { action: 'preview', id: policyId } }), baseEnv);
  assert.equal((await preview.json()).page.source,'BASELINE');
  const reviewToken='a'.repeat(64);
  const missingReview = await handler(jsonReq('/api/v2/admin/cms/policies', { method: 'POST', body: { action: 'publish', id: policyId, reason: '개정 발행' } }), baseEnv);
  assert.equal((await missingReview.json()).error,'POLICY_REVIEW_REQUIRED');
  const goodPolicy = await handler(jsonReq('/api/v2/admin/cms/policies', { method: 'POST', body: { action: 'publish', id: policyId, reviewToken, reason: '개정 발행' } }), baseEnv);
  assert.equal(goodPolicy.status, 200);

  // Non-admin user denied
  const nonAdminHandler = createSecureApi({ fetchImpl: makeFetch({ adminRole: null, rpcHandler: () => Response.json({}) }) });
  const denied = await nonAdminHandler(jsonReq('/api/v2/admin/cms/crypto-finance'), baseEnv);
  assert.equal(denied.status, 403);
});

test('crypto-finance overview degrades gracefully when external quote oracle is unavailable', async () => {
  const handler = createSecureApi({
    fetchImpl: makeFetch({
      oracleOk: false,
      rpcHandler: () => Response.json({ ready: true, unmatchedPendingCount: 2, recentOrders: [], unmatchedDeposits: [], linkedWalletsByChain: [], settlementsByStatus: [], recentStatements: [], recentReconciliations: [] })
    })
  });
  const res = await handler(jsonReq('/api/v2/admin/cms/crypto-finance'), baseEnv);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ready, true);
  assert.equal(body.unmatchedPendingCount, 2);
  assert.equal(body.oracleStatus.available, false);
  assert.equal(body.quotes, null);
});

test('policy publication returns the committed public verification URL, version and effective instant', async () => {
  const publishedAt='2026-12-03T00:00:00.123456+00:00', effective='2026-12-02T23:00:00+00:00';
  const policy={id:policyId,policyType:'TERMS',versionLabel:'v3',status:'PUBLISHED',publishedAt};
  let effectiveAt=effective,hasEntry=true;
  const handler=createSecureApi({fetchImpl:makeFetch({rpcHandler:(name,data)=>{
    assert.equal(name,'stage46_admin_policies');assert.equal(data.p_action,'publish');
    return Response.json({saved:true,policy,publicationId:noticeId,policies:hasEntry?[{...policy,effectiveAt}]:[]});
  }})});
  const publish=()=>handler(jsonReq('/api/v2/admin/cms/policies',{method:'POST',body:{
    action:'publish',id:policyId,reason:'정책 검토 완료',reviewToken:'a'.repeat(64)
  }}),baseEnv);
  for(const value of [effective,null]){
    effectiveAt=value;
    const response=await publish();assert.equal(response.status,200);
    assert.deepEqual((await response.json()).publicVerification,{publicationId:noticeId,url:'https://webnovels.uk/policies/terms/',versionLabel:'v3',effectiveAt:value??publishedAt});
  }
  hasEntry=false;
  const response=await publish();assert.equal(response.status,200);
  const body=await response.json();assert.equal(body.saved,true);assert.equal(body.publicVerification,null);
});

test('policy check history and observations are authenticated, bounded and separate from public policy responses', async () => {
  const hits=[];
  const rpcHandler=(name,body)=>{hits.push({name,body});return Response.json(name==='admin_record_policy_public_check'?{result:'MISMATCH'}:{items:[]});};
  const handler=createSecureApi({fetchImpl:makeFetch({rpcHandler})});
  const path='/api/v2/admin/cms/policy-checks';
  const valid={publicationId:policyId,requestId:noticeId,httpStatus:200,canonicalMatches:true,
    observedVersion:'v2',observedEffectiveAt:'2026-12-03T09:00:00.123456+09:00'};
  const record=(body=valid,origin='https://app.test',api=handler)=>api(jsonReq(path,{method:'POST',body,origin}),baseEnv);
  assert.equal((await handler(jsonReq(path+'?result=MISMATCH&offset=20'),baseEnv)).status,200);
  assert.deepEqual(hits.at(-1),{name:'admin_policy_public_check_history',body:{p_admin:adminUid,p_result:'MISMATCH',p_offset:20}});
  assert.equal((await handler(jsonReq(path+'?result=MISMATCH&publicationId='+policyId),baseEnv)).status,200);
  assert.deepEqual(hits.at(-1),{name:'admin_policy_public_check_history',body:{p_admin:adminUid,p_result:'MISMATCH',p_offset:0,p_publication:policyId}});
  assert.equal((await record()).status,200);
  assert.deepEqual(hits.at(-1),{name:'admin_record_policy_public_check',body:{p_admin:adminUid,p_publication:policyId,p_request:noticeId,
    p_http_status:200,p_canonical_matches:true,p_observed_version:'v2',p_observed_effective_at:valid.observedEffectiveAt}});
  assert.equal((await record({...valid,currentOnly:true})).status,200);
  assert.equal(hits.at(-1).body.p_current_only,true);
  for(const body of [{...valid,result:'MATCHED'},{...valid,checkedAt:'2020-01-01'}, {...valid,httpStatus:503}, {...valid,observedEffectiveAt:'infinity'},
    {...valid,currentOnly:false},{...valid,currentOnly:'true'},{...valid,url:'https://untrusted.test/'}])
    assert.equal((await record(body)).status,400);
  assert.equal((await record(valid,'https://other.test')).status,403);
  const limited=createSecureApi({fetchImpl:makeFetch({adminRole:'SUB_ADMIN',rpcHandler})});
  assert.equal((await record(valid,'https://app.test',limited)).status,403);
  for(const suffix of ['?result=MISMATCH&result=ALL','?offset=-1','?offset=100001','?result=UNKNOWN','?publicationId=123','?publicationId=',
    '?publicationId='+policyId+'&publicationId='+noticeId])
    assert.equal((await handler(jsonReq(path+suffix),baseEnv)).status,400);
  assert.equal((await handler(jsonReq(path,{auth:false}),baseEnv)).status,401);
  assert.equal(hits.length,4);
});

test('policy recheck targets use canonical URLs and are visible only to the current super administrator',async()=>{
  const path='/api/v2/admin/cms/policy-recheck-targets';
  const item={publicationId:policyId,policyType:'TERMS',versionLabel:'v8',effectiveAt:'2026-12-03T09:00:00.123+09:00'};
  let items=[{...item,url:'https://untrusted.test/'}],calls=0;
  const rpcHandler=(name,body)=>{calls++;assert.equal(name,'admin_policy_recheck_targets');
    assert.deepEqual(body,{p_admin:adminUid});return Response.json({items});};
  const handler=createSecureApi({fetchImpl:makeFetch({rpcHandler})});
  assert.deepEqual(await (await handler(jsonReq(path),baseEnv)).json(),{items:[{...item,url:'https://webnovels.uk/policies/terms/'}]});
  assert.equal((await handler(jsonReq(path+'?publicationId='+policyId),baseEnv)).status,400);
  assert.equal((await handler(jsonReq(path,{auth:false}),baseEnv)).status,401);
  assert.equal((await handler(jsonReq(path,{method:'POST',body:{}}),baseEnv)).status,405);
  const limited=createSecureApi({fetchImpl:makeFetch({adminRole:'SUB_ADMIN',rpcHandler})});
  assert.equal((await limited(jsonReq(path),baseEnv)).status,403);
  items=[{...item,policyType:'__proto__'}];
  assert.equal((await handler(jsonReq(path),baseEnv)).status,503);
  assert.equal(calls,2);
});

test('policy verification queue is a read-only admin request with database authorization',async()=>{
  const path='/api/v2/admin/cms/policy-verification-queue';
  const items=[{policyType:'TERMS',versionLabel:'v2',publicationId:policyId,unconfirmed:0,unresolvedMismatch:1}];
  let calls=0;
  const rpcHandler=(name,body)=>{
    calls++;assert.equal(name,'admin_policy_verification_queue');assert.deepEqual(body,{p_admin:adminUid});
    return Response.json(calls===1?{items}:{error:'ADMIN_FORBIDDEN',status:403});
  };
  const handler=createSecureApi({fetchImpl:makeFetch({rpcHandler})});
  assert.deepEqual(await (await handler(jsonReq(path),baseEnv)).json(),{items});
  assert.equal((await handler(jsonReq(path),baseEnv)).status,403);
  assert.equal((await handler(jsonReq(path,{auth:false}),baseEnv)).status,401);
  assert.equal((await handler(jsonReq(path+'?admin=other'),baseEnv)).status,400);
  assert.equal((await handler(jsonReq(path,{method:'POST',body:{}}),baseEnv)).status,405);
  const inactive=createSecureApi({fetchImpl:makeFetch({isActive:false,rpcHandler})});
  assert.equal((await inactive(jsonReq(path),baseEnv)).status,403);
  assert.equal(calls,2);
});
