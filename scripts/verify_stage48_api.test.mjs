import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { entitledEpisodeContent } from '../server/episode-entitlement-api.mjs';
import {
  creatorNovelTranslation,
  novelTranslationV2Enabled
} from '../server/novel-translation-api.mjs';
import { evaluateGrandOpenEnvReadiness } from '../server/grand-open-api.mjs';

const adminUid = '11111111-1111-4111-8111-111111111111';
const paidVer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const fullEnv = {
  P0_API_ENABLED: 'true',
  WALLET_AUTH_ENABLED: 'true',
  CRYPTO_COMMERCE_ENABLED: 'true',
  EPISODE_ENTITLEMENTS_ENABLED: 'true',
  CREATOR_STUDIO_V2_ENABLED: 'true',
  READER_EXPERIENCE_V2_ENABLED: 'true',
  CREATOR_ANALYTICS_V2_ENABLED: 'true',
  SETTLEMENT_LEDGER_V2_ENABLED: 'true',
  ADMIN_CMS_V2_ENABLED: 'true',
  OPS_LIFECYCLE_V2_ENABLED: 'true',
  NOVEL_TRANSLATION_V2_ENABLED: 'true',
  GRAND_OPEN_GATE_ENABLED: 'true',
  NOVEL_TRANSLATION_GOOGLE_PROJECT: 'webnovels-prod',
  NOVEL_TRANSLATION_GOOGLE_LOCATION: 'us-central1',
  NOVEL_TRANSLATION_GOOGLE_ACCESS_TOKEN: 'synthetic-token-for-unit-test-only',
  CRYPTO_TREASURY_TRON: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
  CRYPTO_TREASURY_SOLANA: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
  CRYPTO_TREASURY_EVM: '0x1111111111111111111111111111111111111111',
  GROWTH_CANONICAL_ORIGIN: 'https://webnovels.example',
  TRANSACTIONAL_EMAIL_WORKER_ENABLED: 'true',
  TRANSACTIONAL_EMAIL_TRANSPORT_URL: 'https://smtp-relay.example/v1/send',
  TRANSACTIONAL_EMAIL_API_KEY: 're_test_secret_api_key_value',
  PROVIDER_SETTINGS_KEY_VERSION: 'v2',
  PROVIDER_SETTINGS_MASTER_KEYS_JSON: JSON.stringify({ v1: '11'.repeat(32), v2: '22'.repeat(32) }),
  AUTHOR_SETTLEMENT_KEY_VERSION: 'v2',
  AUTHOR_SETTLEMENT_ENCRYPTION_KEYS_JSON: JSON.stringify({ v1: '33'.repeat(32), v2: '44'.repeat(32) }),
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

test('novel-translation-api and grand-open-api have zero node:* imports and default flags remain false', async () => {
  for (const mod of ['../server/novel-translation-api.mjs', '../server/grand-open-api.mjs', '../server/growth-seo.mjs']) {
    const src = await readFile(new URL(mod, import.meta.url), 'utf8');
    assert.equal(/from\s+['"]node:/.test(src), false, mod + ' must not import node:*');
  }

  assert.equal(novelTranslationV2Enabled({ P0_API_ENABLED: 'true' }), false);

  const cfgRes = publicConfig({
    request: new Request('https://app.test/api/public-config.js'),
    env: {
      NEXT_PUBLIC_SUPABASE_URL: fullEnv.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: fullEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      TRANSACTIONAL_EMAIL_API_KEY: fullEnv.TRANSACTIONAL_EMAIL_API_KEY,
      CRYPTO_TREASURY_EVM: fullEnv.CRYPTO_TREASURY_EVM
    }
  });
  const cfgSource = await cfgRes.text();
  assert.ok(!cfgSource.includes(fullEnv.TRANSACTIONAL_EMAIL_API_KEY));
  const ctx = { window: {} };
  vm.runInNewContext(cfgSource, ctx);
  assert.equal(ctx.window.WEBNOVELS_CONFIG.novelTranslationV2Enabled, false);
  assert.equal(ctx.window.WEBNOVELS_CONFIG.grandOpenGateEnabled, false);
});

test('entitledEpisodeContent denies locked users without calling translation RPC, and attaches approved translation for entitled paid users', async () => {
  const fail = (status, code) => { throw Object.assign(Error(code), { status, code }); };
  let rpcCalls = 0;

  // Locked paid episode returns 403 EPISODE_LOCKED immediately without touching translation RPC
  const lockedResp = await entitledEpisodeContent({
    result: { error: 'EPISODE_LOCKED', status: 403, quote: { rentalPoints: 20, ownPoints: 50 } },
    url: new URL('https://app.test/api/v2/episodes/4812/content?translation=en'),
    env: fullEnv,
    db: async () => { rpcCalls++; return []; },
    fail
  });
  assert.equal(lockedResp.status, 403);
  assert.equal(rpcCalls, 0);

  // Entitled (RENTAL/OWN/WUF) paid episode receives equal-entitlement translation automatically
  const unlockedResp = await entitledEpisodeContent({
    result: {
      episode: {
        id: '4812',
        work_id: '4801',
        episode_number: 2,
        title: '2화 유료 회차',
        status: 'PUBLISHED',
        is_free: false,
        access_policy: 'PAID',
        versionId: paidVer,
        content: '아르카나 본문',
        image_urls: []
      },
      entitlement: { grantType: 'RENTAL_72H' }
    },
    url: new URL('https://app.test/api/v2/episodes/4812/content?translation=en'),
    env: fullEnv,
    db: async (rpc, _q, init) => {
      rpcCalls++;
      assert.equal(rpc, 'rpc/stage48_episode_translation');
      assert.equal(init.body.p_episode, '4812');
      assert.equal(init.body.p_locale, 'en');
      return [{ locale: 'en', segments: ['Ep 2 Paid EN', 'Arcana body EN'] }];
    },
    fail
  });
  assert.equal(rpcCalls, 1);
  assert.equal(unlockedResp.entitlement.grantType, 'RENTAL_72H');
  assert.deepEqual(unlockedResp.episode.translationLocales, ['en']);
  assert.equal(unlockedResp.episode.translation.locale, 'en');
  assert.equal(unlockedResp.episode.translation.title, 'Ep 2 Paid EN');
  assert.equal(unlockedResp.episode.translation.content, 'Arcana body EN');
});

test('creatorNovelTranslation V2 supports lorebook sync-glossary and lorebook-backed episode generation', async () => {
  const fail = (status, code) => { throw Object.assign(Error(code), { status, code }); };
  const rpcCalls = [];
  const db = async (rpc, _q, init) => {
    rpcCalls.push({ rpc, action: init.body.p_action });
    if (init.body.p_action === 'sync-glossary') {
      return {
        workId: '4801',
        glossaryVersion: 1,
        lorebookGlossaryVersion: 1,
        termCount: 1,
        terms: [{ id: 'g1', category: 'PLACE', title: '아르카나 마탑', aliases: ['Arcana Tower'], summary: '마법사 본거지' }]
      };
    }
    if (init.body.p_action === 'detail') {
      return {
        versionId: paidVer,
        consentRevision: 1,
        glossaryVersion: 1,
        lorebookGlossaryVersion: 1,
        glossaryResource: null,
        glossaryTerms: [{ id: 'g1', category: 'PLACE', title: '아르카나 마탑', aliases: ['Arcana Tower'], summary: '마법사 본거지' }],
        title: '2화 유료 회차',
        content: '아르카나 본문',
        job: null
      };
    }
    if (rpc==='rpc/store_device_translation' && init.body.p_v2) return {state:'DRAFT',revision:2};
    if (init.body.p_action === 'claim') return { jobId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
    if (init.body.p_action === 'finish') return { state: 'DRAFT', revision: 2 };
    return {};
  };

  const syncReq = new Request('https://app.test/api/v2/creator/novel-translations', {
    method: 'POST',
    headers: { Origin: 'https://app.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'sync-glossary', workId: '4801' })
  });
  const syncRes = await creatorNovelTranslation({
    request: syncReq,
    url: new URL(syncReq.url),
    env: fullEnv,
    db,
    actor: { userId: adminUid, author: { status: 'APPROVED' } },
    readBody: r => r.json(),
    fail
  });
  assert.equal(syncRes.termCount, 1);
  assert.equal(syncRes.glossaryHints[0].term, '아르카나 마탑');

  const genReq = new Request('https://app.test/api/v2/creator/novel-translations', {
    method: 'POST',
    headers: { Origin: 'https://app.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action:'create-draft',workId:'4801',episodeId:'4812',locale:'en',versionId:paidVer,consentRevision:1,glossaryVersion:1,segments:['Ep 2 Paid EN','Arcana Tower body EN'] })
  });
  const genRes = await creatorNovelTranslation({
    request: genReq,
    url: new URL(genReq.url),
    env: fullEnv,
    db,
    actor: { userId: adminUid, author: { status: 'APPROVED' } },
    readBody: r => r.json(),
    fail,
    fetchImpl: async () => Response.json({
      translations: [{ translatedText: 'Ep 2 Paid EN' }, { translatedText: 'Arcana Tower body EN' }]
    })
  });
  assert.equal(genRes.state, 'DRAFT');
  assert.equal(genRes.glossaryHintsCount, 1);
  assert.ok(rpcCalls.every(c => ['rpc/stage48_novel_translation_author','rpc/store_device_translation'].includes(c.rpc)));
});

test('grandOpenApi enforces SUPER_ADMIN, masks env secrets, and computes overallDecision', async () => {
  const envCheck = evaluateGrandOpenEnvReadiness(fullEnv);
  assert.equal(envCheck.ready, true);
  assert.ok(!JSON.stringify(envCheck).includes(fullEnv.TRANSACTIONAL_EMAIL_API_KEY));
  assert.ok(!JSON.stringify(envCheck).includes(fullEnv.PROVIDER_SETTINGS_MASTER_KEYS_JSON));
  assert.equal(envCheck.treasuries.tron.valid, true);
  assert.equal(envCheck.treasuries.solana.valid, true);
  assert.equal(envCheck.treasuries.evm.valid, true);

  let currentAdminRole = 'SUB_ADMIN';
  const handler = createSecureApi({
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/rest/v1/p0_migration_status') return Response.json([{ version: 'p0-20260921', phase: 'locked' }]);
      if (parsed.pathname === '/auth/v1/user') return Response.json({ id: adminUid, email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: false });
      if (parsed.pathname === '/rest/v1/readers') return Response.json([]);
      if (parsed.pathname === '/rest/v1/authors') return Response.json([]);
      if (parsed.pathname === '/rest/v1/admin_users') return Response.json([{ id: adminUid, auth_user_id: adminUid, role: currentAdminRole, is_active: true }]);
      if (parsed.pathname === '/rest/v1/rpc/stage48_grand_open_readiness') {
        return Response.json({ goDecision: 'GO', passedCount: 8, totalGates: 8, missingGates: [], missingMigrations: [] });
      }
      if (parsed.pathname === '/rest/v1/rpc/stage48_record_acceptance_gate') {
        return Response.json({ recorded: true, gate: { gateKey: 'SMTP_DELIVERY', status: 'PASSED' } });
      }
      return Response.json({});
    }
  });

  // SUB_ADMIN rejected
  const denied = await handler(new Request('https://app.test/api/v2/admin/ops/grand-open', {
    headers: { Authorization: 'Bearer h.p.s' }
  }), fullEnv);
  assert.equal(denied.status, 403);

  // SUPER_ADMIN GET returns GO
  currentAdminRole = 'SUPER_ADMIN';
  const ok = await handler(new Request('https://app.test/api/v2/admin/ops/grand-open', {
    headers: { Authorization: 'Bearer h.p.s' }
  }), fullEnv);
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.overallDecision, 'GO');
  assert.equal(okBody.envReadiness.ready, true);

  // Bad origin on POST rejected
  const badOrigin = await handler(new Request('https://app.test/api/v2/admin/ops/grand-open', {
    method: 'POST',
    headers: { Authorization: 'Bearer h.p.s', Origin: 'https://evil.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ gateKey: 'SMTP_DELIVERY', status: 'PASSED', evidenceRef: 'smtp-ok' })
  }), fullEnv);
  assert.equal(badOrigin.status, 403);

  // Valid POST recorded
  const postOk = await handler(new Request('https://app.test/api/v2/admin/ops/grand-open', {
    method: 'POST',
    headers: { Authorization: 'Bearer h.p.s', Origin: 'https://app.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ gateKey: 'SMTP_DELIVERY', status: 'PASSED', evidenceRef: 'smtp-ok-01' })
  }), fullEnv);
  assert.equal(postOk.status, 200);
  assert.equal((await postOk.json()).recorded, true);
});
