import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { encryptProviderSettings } from '../server/provider-settings-crypto.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const k1 = 'ab'.repeat(32);
const k2 = 'cd'.repeat(32);

const baseEnv = {
  P0_API_ENABLED: 'true',
  OPS_LIFECYCLE_V2_ENABLED: 'true',
  TRANSACTIONAL_EMAIL_WORKER_ENABLED: 'true',
  ACCOUNT_DEIDENTIFICATION_ENABLED: 'true',
  PROVIDER_SETTINGS_MASTER_KEY: k1,
  PROVIDER_SETTINGS_KEY_VERSION: 'v2',
  PROVIDER_SETTINGS_MASTER_KEYS_JSON: JSON.stringify({ v1: k1, v2: k2 }),
  AUTHOR_SETTLEMENT_ENCRYPTION_KEY: k1,
  AUTHOR_SETTLEMENT_KEY_VERSION: 'v2',
  AUTHOR_SETTLEMENT_ENCRYPTION_KEYS_JSON: JSON.stringify({ v1: k1, v2: k2 }),
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

function makeFetch({ adminRole = 'SUPER_ADMIN', rpcHandler } = {}) {
  return async (url, init) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/rest/v1/p0_migration_status') return Response.json([{ version: 'p0-20260921', phase: 'locked' }]);
    if (parsed.pathname === '/auth/v1/user') return Response.json({ id: uid, email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: false });
    if (parsed.pathname === '/rest/v1/readers') return Response.json([{ id: 1, auth_user_id: uid, username: 'u1', nickname: '회원', status: 'ACTIVE' }]);
    if (parsed.pathname === '/rest/v1/authors') return Response.json([]);
    if (parsed.pathname === '/rest/v1/admin_users') return Response.json(adminRole ? [{ id: uid, auth_user_id: uid, username: 'adm', nickname: '관리자', role: adminRole, permissions: [], is_active: true }] : []);
    if (parsed.pathname.startsWith('/rest/v1/rpc/')) {
      return rpcHandler(parsed.pathname.replace('/rest/v1/rpc/', ''), init?.body ? JSON.parse(init.body) : {});
    }
    return Response.json({ error: 'UNEXPECTED' }, { status: 500 });
  };
}

const jsonReq = (path, { method = 'GET', origin = 'https://app.test', body } = {}) => new Request(
  'https://app.test' + path,
  {
    method,
    headers: {
      Authorization: 'Bearer h.p.s',
      ...(method === 'POST' ? { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  }
);

test('ops-lifecycle-api.mjs has zero node:* imports, gates opsLifecycleV2Enabled, and fails closed when off', async () => {
  const src = await readFile(new URL('../server/ops-lifecycle-api.mjs', import.meta.url), 'utf8');
  assert.equal(/from\s+['"]node:/.test(src), false);

  for (const missing of ['OPS_LIFECYCLE_V2_ENABLED', 'P0_API_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    const ctx = { window: {} };
    vm.runInNewContext(await res.text(), ctx);
    assert.equal(ctx.window.WEBNOVELS_CONFIG.opsLifecycleV2Enabled, missing === null);
  }

  const handler = createSecureApi({ fetchImpl: makeFetch({ rpcHandler: () => Response.json({}) }) });
  const offRes = await handler(jsonReq('/api/v2/account/withdrawal'), { ...baseEnv, OPS_LIFECYCLE_V2_ENABLED: 'false' });
  assert.equal(offRes.status, 503);
  assert.equal((await offRes.json()).error, 'OPS_LIFECYCLE_V2_NOT_ACTIVATED');
});

test('withdrawal, key-rotation, and outbox endpoints enforce auth, SUPER_ADMIN, Origin, and live v1->v2 reencryption', async () => {
  const oldEnvelope = await encryptProviderSettings(
    { secretKey: 'test_sk_seed' },
    { provider: 'TOSS', mode: 'TEST', env: { PROVIDER_SETTINGS_MASTER_KEY: k1, PROVIDER_SETTINGS_KEY_VERSION: 'v1' } }
  );
  const committedEnvelopes = [];

  const handler = createSecureApi({
    fetchImpl: makeFetch({
      rpcHandler: (rpc, body) => {
        if (rpc === 'stage47_account_withdrawal') return Response.json({ status: body.p_action === 'request' ? 'PENDING_GRACE' : 'CANCELLED' });
        if (rpc === 'stage47_key_rotation_batch') {
          if (body.p_action === 'list-runs') return Response.json({ runs: [{ id: 'r1', fromVersion: 'v1', toVersion: 'v2', status: 'COMPLETED' }] });
          if (body.p_action === 'list-provider') return Response.json({ items: [{ provider: 'TOSS', mode: 'TEST', revision: '1', envelope: oldEnvelope }] });
          if (body.p_action === 'commit-provider') { committedEnvelopes.push(body.p_data); return Response.json({ committed: true }); }
          if (body.p_action === 'record-run') return Response.json({ recorded: true, run: { id: 'r2', ...body.p_data } });
        }
        if (rpc === 'stage47_outbox_summary') return Response.json({ ready: true, counts: [{ status: 'SENT', count: 2 }], recent: [], retention: { pendingWithdrawals: 0, deidentifiedWithdrawals: 1, legalVaultCount: 1 } });
        if (rpc === 'stage47_enqueue_email') return Response.json({ enqueued: true, id: 'o-test', status: 'PENDING' });
        return Response.json({});
      }
    })
  });

  // Account withdrawal request requires Origin & allowlisted fields
  const noOrigin = await handler(jsonReq('/api/v2/account/withdrawal', { method: 'POST', origin: '', body: { action: 'request' } }), baseEnv);
  assert.equal(noOrigin.status, 403);
  const badKey = await handler(jsonReq('/api/v2/account/withdrawal', { method: 'POST', body: { action: 'request', extra: 1 } }), baseEnv);
  assert.equal(badKey.status, 400);
  const okW = await handler(jsonReq('/api/v2/account/withdrawal', { method: 'POST', body: { action: 'request', reasonCode: 'PRIVACY' } }), baseEnv);
  assert.equal((await okW.json()).status, 'PENDING_GRACE');

  // Key-rotation GET returns readiness (never key material)
  const rotGet = await handler(jsonReq('/api/v2/admin/ops/key-rotation'), baseEnv);
  const rotGetBody = await rotGet.json();
  assert.equal(rotGetBody.readiness.providerSettings.activeVersion, 'v2');
  assert.equal(JSON.stringify(rotGetBody).includes(k1), false);
  assert.equal(JSON.stringify(rotGetBody).includes(k2), false);

  // Key-rotation POST rotates oldEnvelope v1 -> v2 and commits
  const rotPost = await handler(jsonReq('/api/v2/admin/ops/key-rotation', { method: 'POST', body: { action: 'rotate-provider', note: 'Live rotate v1 to v2' } }), baseEnv);
  assert.equal(rotPost.status, 200);
  const rotPostBody = await rotPost.json();
  assert.equal(rotPostBody.rotated, 1);
  assert.equal(committedEnvelopes.length, 1);
  assert.equal(committedEnvelopes[0].envelope.keyVersion, 'v2');

  // Outbox GET + enqueue-test
  const outGet = await handler(jsonReq('/api/v2/admin/ops/outbox'), baseEnv);
  const outGetBody = await outGet.json();
  assert.equal(outGetBody.workers.transactionalEmailEnabled, true);
  assert.equal(outGetBody.retention.legalVaultCount, 1);

  const outPost = await handler(jsonReq('/api/v2/admin/ops/outbox', {
    method: 'POST',
    body: { action: 'enqueue-test', recipientEmail: 'ops@example.test', subject: '운영 알림 테스트', dedupeKey: 'test-key-01' }
  }), baseEnv);
  assert.equal((await outPost.json()).enqueued, true);

  // Non-super-admin blocked from ops endpoints
  const subHandler = createSecureApi({ fetchImpl: makeFetch({ adminRole: 'SUB_ADMIN', rpcHandler: () => Response.json({}) }) });
  const subRes = await subHandler(jsonReq('/api/v2/admin/ops/outbox'), baseEnv);
  assert.equal(subRes.status, 403);
});

test('public/index.html, auth-session.js, and admin-crypto-finance.js integrate Stage 47 lifecycle status safely', async () => {
  const [html, authSessionSrc, cryptoFinanceSrc] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/core/auth-session.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/admin/admin-crypto-finance.js', import.meta.url), 'utf8')
  ]);
  const errors = [];
  parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);
  assert.ok(html.includes('/js/core/auth-session.js?v=20261204e'));
  assert.ok(html.includes('/app.js?v=20261214shelfback'));
  assert.ok(authSessionSrc.includes('OPS_LIFECYCLE_V2_NOT_ACTIVATED'));

  class Element {
    constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this._text = ''; this.attributes = {}; this.isConnected = true; }
    set innerHTML(_) { throw new Error('innerHTML forbidden'); }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    append(...xs) { this.children.push(...xs.filter(Boolean)); }
    replaceChildren(...xs) { this._text = ''; this.children = []; this.append(...xs); }
    setAttribute(k, v) { this.attributes[k] = String(v); }
  }
  const root = new Element('div');
  const ctx = {
    WEBNOVELS_CONFIG: { adminCmsV2Enabled: true, opsLifecycleV2Enabled: true },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'adm1', admin: { role: 'SUPER_ADMIN', is_active: true } }),
      api: async path => {
        if (path === '/api/v2/admin/cms/crypto-finance') return { treasuryWallets: {}, testIsolation: { activeTestFlags: {} } };
        if (path === '/api/v2/admin/ops/key-rotation') return { readiness: { providerSettings: { activeVersion: 'v2', readVersions: ['v1', 'v2'] }, authorSettlement: { activeVersion: 'v2', readVersions: ['v1', 'v2'] } } };
        if (path === '/api/v2/admin/ops/outbox') return { counts: [{ status: 'SENT', count: 3 }], retention: { pendingWithdrawals: 1, deidentifiedWithdrawals: 4, legalVaultCount: 4 } };
        return {};
      }
    },
    document: { createElement: tag => new Element(tag), getElementById: () => null },
    Date, Number, Array, Promise, console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(cryptoFinanceSrc, ctx);
  await ctx.AdminCryptoFinance.render(root, { tab: 'payments', onNavigate() { } });
  assert.match(root.textContent, /키 회전\(v1→v2\) · SMTP 아웃박스 · 탈퇴 법정 보존 현황/);
  assert.match(root.textContent, /v2 \(v1, v2\)/);
  assert.match(root.textContent, /보존 금고 4건/);
});
