import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  providerKeyReady, providerKeyStatus, encryptProviderSettings, decryptProviderSettings, reencryptProviderSettings
} from '../server/provider-settings-crypto.mjs';
import {
  encryptSettlement, decryptSettlement, reencryptSettlement, settlementFingerprint
} from '../server/author-settlement-crypto.mjs';
import { keyRotationReadiness, rotateProviderEnvelopes, rotateSettlementEnvelopes } from '../server/key-rotation.mjs';
import { runCli } from './rotate_encryption_keys.mjs';
import {
  notificationWorkerEnabled, validateTransportConfig, renderTransactionalEmail, processTransactionalEmailOutbox
} from '../scheduler/notification-worker.mjs';
import worker from '../scheduler/worker.mjs';

const k1 = 'ab'.repeat(32);
const k2 = 'cd'.repeat(32);

test('zero-downtime key rotation modules contain no node:* imports and rotate v1->v2 envelopes without breaking reads or dedupe', async () => {
  for (const rel of ['../server/key-rotation.mjs', '../scheduler/notification-worker.mjs']) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8');
    assert.equal(/from\s+['"]node:/.test(src), false);
  }

  // Provider settings zero-downtime rotation: encrypt at v1 -> enable keyring with v2 active -> decrypt v1 & reencrypt to v2
  const envV1 = { PROVIDER_SETTINGS_MASTER_KEY: k1, PROVIDER_SETTINGS_KEY_VERSION: 'v1' };
  const envV2 = {
    PROVIDER_SETTINGS_MASTER_KEY: k1,
    PROVIDER_SETTINGS_KEY_VERSION: 'v2',
    PROVIDER_SETTINGS_MASTER_KEYS_JSON: JSON.stringify({ v1: k1, v2: k2 })
  };
  assert.equal(providerKeyReady(envV2), true);
  const status = providerKeyStatus(envV2);
  assert.equal(status.activeVersion, 'v2');
  assert.deepEqual(status.readVersions, ['v1', 'v2']);
  assert.equal(JSON.stringify(status).includes(k1), false);
  assert.equal(JSON.stringify(status).includes(k2), false);

  const secret = { clientKey: 'test_ck_1', secretKey: 'test_sk_1' };
  const oldEnv = await encryptProviderSettings(secret, { provider: 'TOSS', mode: 'TEST', env: envV1 });
  assert.equal(oldEnv.keyVersion, 'v1');
  assert.deepEqual(await decryptProviderSettings(oldEnv, { provider: 'TOSS', mode: 'TEST', env: envV2 }), secret);

  const rotatedEnv = await reencryptProviderSettings(oldEnv, { provider: 'TOSS', mode: 'TEST', env: envV2 });
  assert.equal(rotatedEnv.keyVersion, 'v2');
  assert.deepEqual(await decryptProviderSettings(rotatedEnv, { provider: 'TOSS', mode: 'TEST', env: envV2 }), secret);

  const plan = await rotateProviderEnvelopes({
    rows: [
      { provider: 'TOSS', mode: 'TEST', revision: '1', envelope: oldEnv },
      { provider: 'PASS', mode: 'LIVE', revision: '2', envelope: rotatedEnv }
    ],
    env: envV2
  });
  assert.equal(plan.scanned, 2);
  assert.equal(plan.rotated, 1);
  assert.equal(plan.skipped, 1);
  assert.equal(plan.failed, 0);

  // Author settlement reencryption preserves AAD & HMAC v1 fingerprint
  const sEnv1 = { AUTHOR_SETTLEMENT_ENCRYPTION_KEY: k1, AUTHOR_SETTLEMENT_KEY_VERSION: 'v1' };
  const sEnv2 = { AUTHOR_SETTLEMENT_ENCRYPTION_KEY: k1, AUTHOR_SETTLEMENT_KEY_VERSION: 'v2', AUTHOR_SETTLEMENT_ENCRYPTION_KEYS_JSON: JSON.stringify({ v1: k1, v2: k2 }) };
  const sCtx = { userId: 'u1', authorId: '10', revision: '3', purpose: 'profile' };
  const sVal = { account: '110-123' };
  const sOld = await encryptSettlement(sVal, sCtx, sEnv1);
  const sNew = await reencryptSettlement(sOld, sCtx, sEnv2);
  assert.equal(sNew.keyVersion, 'v2');
  assert.deepEqual(await decryptSettlement(sNew, sCtx, sEnv2), sVal);
  assert.equal(await settlementFingerprint(sVal, sEnv1), await settlementFingerprint(sVal, sEnv2));
  const sPlan = await rotateSettlementEnvelopes({ rows: [{ id: 'row-1', envelope: sOld, context: sCtx }], env: sEnv2 });
  assert.equal(sPlan.rotated, 1);
  assert.equal(keyRotationReadiness({ ...envV2, ...sEnv2 }).authorSettlement.activeVersion, 'v2');

  // Operator CLI dry-run vs --apply
  const cliCalls = [];
  const cliEnv = {
    ...envV2,
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_test'
  };
  const mockCliFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    cliCalls.push(body.p_action);
    if (body.p_action === 'list-provider') return Response.json({ items: [{ provider: 'TOSS', mode: 'TEST', revision: '1', envelope: oldEnv }] });
    if (body.p_action === 'commit-provider') return Response.json({ committed: true });
    if (body.p_action === 'record-run') return Response.json({ recorded: true, run: { id: 'run-1', rotatedCount: body.p_data.rotatedCount } });
    return Response.json({});
  };
  const dry = await runCli({ argv: ['--scope', 'provider', '--admin-user-id', '11111111-1111-4111-8111-111111111111'], env: cliEnv, fetchImpl: mockCliFetch });
  assert.equal(dry.mode, 'DRY_RUN');
  assert.deepEqual(cliCalls, ['list-provider']);

  const applied = await runCli({ argv: ['--scope', 'provider', '--apply', '--reason', 'Rotate v1 to v2', '--admin-user-id', '11111111-1111-4111-8111-111111111111'], env: cliEnv, fetchImpl: mockCliFetch });
  assert.equal(applied.mode, 'APPLY');
  assert.equal(applied.committed, 1);
  assert.deepEqual(cliCalls, ['list-provider', 'list-provider', 'commit-provider', 'record-run']);
});

test('notification-worker renders XSS-safe SMTP emails, validates https transport, and retries on failure', async () => {
  assert.equal(notificationWorkerEnabled({}), false);
  assert.throws(() => validateTransportConfig({ TRANSACTIONAL_EMAIL_TRANSPORT_URL: 'http://insecure.test', TRANSACTIONAL_EMAIL_API_KEY: 'k', TRANSACTIONAL_EMAIL_FROM: 'a@b.com' }), /INVALID_EMAIL_TRANSPORT_URL/);

  const rendered = renderTransactionalEmail({
    templateKey: 'SECURITY_ALERT',
    subject: '보안 <script>alert(1)</script> 알림',
    payload: { message: '<img src=x onerror=alert(1)>' }
  });
  assert.equal(rendered.html.includes('<script>'), false);
  assert.equal(rendered.html.includes('&lt;img src=x'), true);

  const rpcCalls = [];
  const mailEnv = {
    TRANSACTIONAL_EMAIL_WORKER_ENABLED: 'true',
    TRANSACTIONAL_EMAIL_TRANSPORT_URL: 'https://relay.example.test/v1/send',
    TRANSACTIONAL_EMAIL_API_KEY: 'relay_secret_key',
    BETA_SMTP_ADMIN_EMAIL: 'noreply@webnovels.uk',
    BETA_SMTP_SENDER_NAME: 'WebNovels'
  };
  const res = await processTransactionalEmailOutbox({
    env: mailEnv,
    rpc: async (name, payload) => {
      rpcCalls.push({ name, payload });
      if (name === 'stage47_claim_outbox_batch') {
        return {
          items: [
            { id: 'o1', recipientEmail: 'ok@example.test', templateKey: 'DEPOSIT_CREDITED', subject: '충전 완료', payload: { totalPoints: 10000, currency: 'TRX' }, dedupeKey: 'dep-1' },
            { id: 'o2', recipientEmail: 'fail@example.test', templateKey: 'PAYOUT_APPROVED', subject: '승인', payload: { periodYm: '2026-11' }, dedupeKey: 'pay-1' }
          ]
        };
      }
      return { status: payload.p_ok ? 'SENT' : 'RETRYING' };
    },
    fetchImpl: async (_url, init) => {
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer relay_secret_key');
      const sent = JSON.parse(init.body);
      if (sent.to === 'ok@example.test') return Response.json({ id: 'msg-123' });
      return new Response('err', { status: 502 });
    }
  });
  assert.equal(res.claimed, 2);
  assert.equal(res.sent, 1);
  assert.equal(res.retried, 1);
});

test('scheduler/worker.mjs invokes notification outbox & account de-identification jobs when enabled', async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(url);
    calls.push({ host: parsed.host, path: parsed.pathname, body: JSON.parse(init.body) });
    if (parsed.pathname === '/rest/v1/rpc/stage47_claim_outbox_batch') return Response.json({ items: [] });
    if (parsed.pathname === '/rest/v1/rpc/stage47_process_due_withdrawals') return Response.json({ processed: 1, items: [] });
    return Response.json({});
  };
  try {
    await worker.scheduled({}, {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_test',
      TRANSACTIONAL_EMAIL_WORKER_ENABLED: 'true',
      TRANSACTIONAL_EMAIL_TRANSPORT_URL: 'https://relay.example.test/send',
      TRANSACTIONAL_EMAIL_API_KEY: 'relay_key',
      BETA_SMTP_ADMIN_EMAIL: 'noreply@webnovels.uk',
      ACCOUNT_DEIDENTIFICATION_ENABLED: 'true'
    }, { waitUntil() {} });
    assert.ok(calls.some(c => c.path === '/rest/v1/rpc/stage47_claim_outbox_batch'));
    assert.ok(calls.some(c => c.path === '/rest/v1/rpc/stage47_process_due_withdrawals'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
