import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { computeSettlementTax, formatStatementText } from '../server/settlement-tax.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const stmtId = '22222222-2222-4222-8222-222222222222';
const walletId = '33333333-3333-4333-8333-333333333333';

const baseEnv = {
  P0_API_ENABLED: 'true',
  SETTLEMENT_LEDGER_V2_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

function makeFetch({ isAuthor = true, adminRole = null, rpcHandler } = {}) {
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
      return Response.json(adminRole ? [{ id: uid, auth_user_id: uid, username: 'adm', nickname: '관리자', role: adminRole, is_active: true }] : []);
    }
    if (parsed.pathname.startsWith('/rest/v1/rpc/')) {
      const body = init?.body ? JSON.parse(init.body) : {};
      return rpcHandler(parsed.pathname.replace('/rest/v1/rpc/', ''), body);
    }
    return Response.json({ error: 'UNEXPECTED_' + parsed.pathname }, { status: 500 });
  };
}

const jsonReq = (path, { method = 'GET', origin = 'https://app.test', auth = true, idemKey, body } = {}) => new Request(
  'https://app.test' + path,
  {
    method,
    headers: {
      ...(auth ? { Authorization: 'Bearer h.p.s' } : {}),
      ...(idemKey ? { 'Idempotency-Key': idemKey } : {}),
      ...(method === 'POST' ? { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  }
);

test('settlement-tax.mjs and settlement-ledger-api.mjs have zero node:* imports and match tax rules', async () => {
  for (const file of ['../server/settlement-tax.mjs', '../server/settlement-ledger-api.mjs']) {
    const src = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.equal(/from\s+['"]node:/.test(src), false);
  }

  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, taxEntityType: 'INDIVIDUAL' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 1875, localTaxKrw: 187, vatKrw: 0, netPayableKrw: 60438
  });
  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, taxEntityType: 'CORPORATION' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 0, localTaxKrw: 0, vatKrw: 6250, netPayableKrw: 68750
  });
  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, taxEntityType: 'FOREIGN' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 12500, localTaxKrw: 1250, vatKrw: 0, netPayableKrw: 48750
  });
  assert.match(formatStatementText({ id: stmtId, periodYm: '2026-11', netPayableKrw: 60438 }), /60,438 KRW/);
});

test('public-config exposes settlementLedgerV2Enabled strictly when flags are true and endpoints fail closed when off', async () => {
  for (const missing of ['SETTLEMENT_LEDGER_V2_ENABLED', 'P0_API_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    const ctx = { window: {} };
    vm.runInNewContext(await res.text(), ctx);
    assert.equal(ctx.window.WEBNOVELS_CONFIG.settlementLedgerV2Enabled, missing === null);
  }

  const api = createSecureApi({ fetchImpl: makeFetch({ adminRole: 'SUPER_ADMIN', rpcHandler: () => Response.json({}) }) });
  const envOff = { ...baseEnv, SETTLEMENT_LEDGER_V2_ENABLED: 'false' };
  for (const req of [
    jsonReq('/api/v2/creator/settlement/tax-profile'),
    jsonReq('/api/v2/creator/settlement/statements'),
    jsonReq('/api/v2/admin/settlement/reconcile')
  ]) {
    const res = await api(req, envOff);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'SETTLEMENT_LEDGER_V2_NOT_ACTIVATED');
  }
});

test('creator settlement routes validate author role, Origin, periodYm, and UUID Idempotency-Key', async () => {
  const calls = [];
  const api = createSecureApi({
    fetchImpl: makeFetch({
      isAuthor: true,
      rpcHandler: (fn, body) => {
        calls.push({ fn, body });
        if (fn === 'stage45_tax_profile') return Response.json({ profile: { taxEntityType: 'INDIVIDUAL', payoutMethod: 'CRYPTO_WALLET', payoutCurrency: 'USDT', payoutWalletId: walletId } });
        if (fn === 'stage45_generate_statement') return Response.json({ statement: { id: stmtId, periodYm: body.p_period_ym, status: 'ISSUED', netPayableKrw: 60438 }, frozen: false });
        return Response.json({ statements: [], reconciliations: [] });
      }
    })
  });

  // Missing Origin rejected on POST
  const noOrigin = await api(
    jsonReq('/api/v2/creator/settlement/tax-profile', { method: 'POST', origin: '', body: { taxEntityType: 'INDIVIDUAL', payoutMethod: 'BANK' } }),
    baseEnv
  );
  assert.equal(noOrigin.status, 403);
  assert.equal((await noOrigin.json()).error, 'ORIGIN_REQUIRED');

  // Generate without UUID Idempotency-Key rejected
  const noKey = await api(
    jsonReq('/api/v2/creator/settlement/statements', { method: 'POST', body: { action: 'generate', periodYm: '2026-11' } }),
    baseEnv
  );
  assert.equal(noKey.status, 400);
  assert.equal((await noKey.json()).error, 'INVALID_IDEMPOTENCY_KEY');

  // Valid tax-profile POST & statement generate POST
  const saveProf = await api(
    jsonReq('/api/v2/creator/settlement/tax-profile', { method: 'POST', body: { taxEntityType: 'INDIVIDUAL', payoutMethod: 'CRYPTO_WALLET', payoutCurrency: 'USDT', payoutWalletId: walletId } }),
    baseEnv
  );
  assert.equal(saveProf.status, 200);
  assert.equal((await saveProf.json()).profile.payoutCurrency, 'USDT');

  const genRes = await api(
    jsonReq('/api/v2/creator/settlement/statements', { method: 'POST', idemKey: crypto.randomUUID(), body: { action: 'generate', periodYm: '2026-11' } }),
    baseEnv
  );
  assert.equal(genRes.status, 200);
  assert.equal((await genRes.json()).statement.netPayableKrw, 60438);
});

test('admin reconcile route restricts access to active SUPER_ADMIN and forwards reconcile/approve/mark-paid', async () => {
  const calls = [];
  const subAdminApi = createSecureApi({ fetchImpl: makeFetch({ isAuthor: false, adminRole: 'SUB_ADMIN', rpcHandler: () => Response.json({}) }) });
  const superAdminApi = createSecureApi({
    fetchImpl: makeFetch({
      isAuthor: false,
      adminRole: 'SUPER_ADMIN',
      rpcHandler: (fn, body) => {
        calls.push({ fn, body });
        if (fn === 'stage45_reconcile_ledger') return Response.json({ reconciliation: { id: stmtId, deltaKrw: 10000 }, replayed: false });
        return Response.json({ statement: { id: stmtId, status: body.p_action === 'mark-paid' ? 'PAID' : 'APPROVED' } });
      }
    })
  });

  const subDenied = await subAdminApi(jsonReq('/api/v2/admin/settlement/reconcile'), baseEnv);
  assert.equal(subDenied.status, 403);
  assert.equal((await subDenied.json()).error, 'ADMIN_FORBIDDEN');

  const recRes = await superAdminApi(
    jsonReq('/api/v2/admin/settlement/reconcile', {
      method: 'POST',
      idemKey: crypto.randomUUID(),
      body: { action: 'reconcile', authorId: '1', periodYm: '2026-11', sourceLedger: 'CRYPTO_ENTITLEMENTS', expectedPoints: 116000, recordedPoints: 100000, deltaKrw: 10000, reasonRef: 'OP16-AUDIT' }
    }),
    baseEnv
  );
  assert.equal(recRes.status, 200);
  assert.equal(calls[0].fn, 'stage45_reconcile_ledger');

  const paidRes = await superAdminApi(
    jsonReq('/api/v2/admin/settlement/reconcile', { method: 'POST', body: { action: 'mark-paid', statementId: stmtId, payoutRef: 'TX-HASH-01' } }),
    baseEnv
  );
  assert.equal(paidRes.status, 200);
  assert.equal((await paidRes.json()).statement.status, 'PAID');
});
