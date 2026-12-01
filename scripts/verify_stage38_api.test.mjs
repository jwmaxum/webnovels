import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { stage8Api } from '../server/stage8-api.mjs';
import { webtoonApi } from '../server/webtoon-api.mjs';
import { publicationChangeApi } from '../server/publication-change-api.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const adminId = '22222222-2222-4222-8222-222222222222';
const epVersion = '33333333-3333-4333-8333-333333333333';
const panelId = '44444444-4444-4444-8444-444444444444';

const baseEnv = {
  EPISODE_ENTITLEMENTS_ENABLED: 'true',
  P0_API_ENABLED: 'true',
  READER_SERVICE_ENABLED: 'true',
  READER_DISCOVERY_ENABLED: 'true',
  AUTHOR_WORKS_ENABLED: 'true',
  AUTHOR_DRAFTS_ENABLED: 'true',
  AUTHOR_FILES_ENABLED: 'true',
  AUTHOR_PUBLISH_ENABLED: 'true',
  AUTHOR_PUBLICATION_REVIEW_ENABLED: 'true',
  WEBTOON_SERVICE_ENABLED: 'true',
  ADULT_SELF_ATTESTATION_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

test('public-config exposes adultSelfAttestationEnabled strictly when flag and reader prerequisites are enabled', async () => {
  for (const missing of ['ADULT_SELF_ATTESTATION_ENABLED', 'P0_API_ENABLED', 'READER_SERVICE_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    assert.equal(res.status, 200);
    const context = { window: {} };
    vm.runInNewContext(await res.text(), context);
    assert.equal(context.window.WEBNOVELS_CONFIG.adultSelfAttestationEnabled, missing === null);
  }
});

test('/api/v2/adult-confirmation enforces auth, origin, input schema, age check, and status/confirm/revoke lifecycle', async () => {
  const calls = [];
  let rpcResult = { confirmed: false, confirmedAt: null, policyVersion: null };
  const api = createSecureApi({
    fetchImpl: async (input, init) => {
      const path = new URL(input).pathname;
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path, body });
      if (path === '/auth/v1/user') return Response.json({ id: uid, email_confirmed_at: '2026-09-23' });
      if (path.endsWith('/p0_migration_status')) return Response.json([{ phase: 'locked' }]);
      if (path.endsWith('/authors')) return Response.json([]);
      if (path.endsWith('/readers')) return Response.json([{ id: 1, status: 'ACTIVE', auth_user_id: uid }]);
      if (path.endsWith('/admin_users')) return Response.json([]);
      if (path.endsWith('/reader_adult_confirmation')) return Response.json(rpcResult);
      throw new Error('unexpected ' + path);
    }
  });
  const call = (path, { method = 'GET', body, origin = 'https://app.test', auth = 'Bearer real.jwt.token', env = baseEnv } = {}) =>
    api(new Request('https://app.test' + path, {
      method,
      headers: {
        ...(auth ? { Authorization: auth } : {}),
        ...(origin ? { Origin: origin } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }), env);

  assert.equal((await call('/api/v2/adult-confirmation', { env: { ...baseEnv, ADULT_SELF_ATTESTATION_ENABLED: 'false' } })).status, 503);
  assert.equal((await call('/api/v2/adult-confirmation', { auth: '' })).status, 401);
  assert.equal((await call('/api/v2/adult-confirmation?foo=1')).status, 400);
  assert.equal((await call('/api/v2/adult-confirmation', { method: 'POST', body: { birthDate: '1995-01-01', confirmed: true, policyVersion: 'adult-self-v1' }, origin: 'https://evil.test' })).status, 403);
  assert.equal((await call('/api/v2/adult-confirmation', { method: 'POST', body: { birthDate: 'bad', confirmed: true, policyVersion: 'adult-self-v1' } })).status, 400);
  assert.equal((await call('/api/v2/adult-confirmation', { method: 'POST', body: { birthDate: '1995-01-01', confirmed: false, policyVersion: 'adult-self-v1' } })).status, 400);

  rpcResult = { confirmed: false, confirmedAt: null, policyVersion: null };
  const statusRes = await call('/api/v2/adult-confirmation');
  assert.equal(statusRes.status, 200);
  assert.deepEqual(await statusRes.json(), { confirmed: false, confirmedAt: null, policyVersion: null });
  assert.equal(calls.at(-1).body.p_action, 'status');

  rpcResult = { error: 'ADULT_AGE_UNDER_19', status: 403 };
  assert.equal((await call('/api/v2/adult-confirmation', { method: 'POST', body: { birthDate: '2015-01-01', confirmed: true, policyVersion: 'adult-self-v1' } })).status, 403);

  rpcResult = { confirmed: true, confirmedAt: '2026-11-28T00:00:00Z', policyVersion: 'adult-self-v1' };
  const confirmRes = await call('/api/v2/adult-confirmation', { method: 'POST', body: { birthDate: '1995-01-01', confirmed: true, policyVersion: 'adult-self-v1' } });
  assert.equal(confirmRes.status, 200);
  assert.equal((await confirmRes.json()).confirmed, true);
  assert.equal(calls.at(-1).body.p_action, 'confirm');

  rpcResult = { confirmed: false, confirmedAt: null, policyVersion: null };
  const revokeRes = await call('/api/v2/adult-confirmation', { method: 'POST', body: { action: 'revoke' } });
  assert.equal(revokeRes.status, 200);
  assert.equal(calls.at(-1).body.p_action, 'revoke');
});

test('/api/v2/catalog routes through stage38_catalog when adult self-attestation is active and fails closed for AGE_19 without user', async () => {
  const fail = (status, code) => { throw Object.assign(Error(code), { status, code }); };
  const sampleAdultWork = {
    id: '10', title: '19+ 작품', author: '작가', author_id: '1', genre: ['판타지'], tags: [],
    cover_image: null, view_count: 0, like_count: 0, created_at: '2026-11-01T00:00:00Z',
    status: 'ONGOING', content_type: 'NOVEL', is_completed: false, is_top_recommended: false,
    is_popular_work: false, is_new_work: false, rating: 'AGE_19', ai_usage_type: 'NONE',
    published_at: '2026-11-01T00:00:00Z', episode_count: 1,
    first_published_at: '2026-11-01T00:00:00Z', last_published_at: '2026-11-01T00:00:00Z',
    ranking_readers: 0, description: '소개', firstEpisodeNumber: 1, distribution: null
  };
  const calls = [];
  const db = async (path, _, opts = {}) => {
    calls.push({ path, body: opts.body });
    if (path === 'rpc/stage38_catalog') return { work: sampleAdultWork };
    if (path === 'rpc/stage18_catalog') return { work: sampleAdultWork };
    return {};
  };

  // Authenticated caller sees AGE_19 when flag enabled
  const ok = await stage8Api({
    request: new Request('https://app.test/api/v2/catalog?action=work&workId=10'),
    env: baseEnv,
    actor: async () => ({ userId: uid }),
    db,
    readBody: async () => ({}),
    fail
  });
  assert.equal(calls[0].path, 'rpc/stage38_catalog');
  assert.equal(calls[0].body.p_user, uid);
  assert.equal(ok.work.rating, 'AGE_19');

  // Anonymous caller fails closed if backend ever returned an AGE_19 row
  await assert.rejects(() => stage8Api({
    request: new Request('https://app.test/api/v2/catalog?action=work&workId=10'),
    env: baseEnv,
    actor: async () => null,
    db,
    readBody: async () => ({}),
    fail
  }), { code: 'CATALOG_UNAVAILABLE' });

  // Flag disabled keeps stage18_catalog and blocks AGE_19
  await assert.rejects(() => stage8Api({
    request: new Request('https://app.test/api/v2/catalog?action=work&workId=10'),
    env: { ...baseEnv, ADULT_SELF_ATTESTATION_ENABLED: 'false' },
    actor: async () => ({ userId: uid }),
    db,
    readBody: async () => ({}),
    fail
  }), { code: 'CATALOG_UNAVAILABLE' });
  assert.equal(calls.at(-1).path, 'rpc/stage18_catalog');
});

test('/api/v2/episodes/:id/content and webtoon images pass actor to the entitlement RPCs and surface ADULT_VERIFICATION_REQUIRED', async () => {
  const calls = [];
  let epRpc = { error: 'ADULT_VERIFICATION_REQUIRED', status: 403 };
  const api = createSecureApi({
    fetchImpl: async (input, init) => {
      const path = new URL(input).pathname;
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path, body });
      if (path === '/auth/v1/user') return Response.json({ id: uid, email_confirmed_at: '2026-09-23' });
      if (path.endsWith('/p0_migration_status')) return Response.json([{ phase: 'locked' }]);
      if (path.endsWith('/authors')) return Response.json([]);
      if (path.endsWith('/readers')) return Response.json([{ id: 1, status: 'ACTIVE', auth_user_id: uid }]);
      if (path.endsWith('/admin_users')) return Response.json([]);
      if (path.endsWith('/stage41_episode_content')) return Response.json(epRpc);
      throw new Error('unexpected ' + path);
    }
  });
  const denied = await api(new Request('https://app.test/api/v2/episodes/12/content', { headers: { Authorization: 'Bearer real.jwt.token' } }), baseEnv);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error, 'ADULT_VERIFICATION_REQUIRED');
  assert.equal(calls.at(-1).body.p_user, uid);

  epRpc = {
    episode: {
      id: '12', work_id: '10', episode_number: 1, title: '19+ 1화', status: 'PUBLISHED',
      view_count: 1, is_free: true, is_ad_free: true, access_policy: 'FREE', scheduled_at: null,
      published_at: '2026-11-01T00:00:00Z', versionId: epVersion, content: '성인 회차 본문',
      author_comment: '', image_urls: []
    }
  };
  const allowed = await api(new Request('https://app.test/api/v2/episodes/12/content', { headers: { Authorization: 'Bearer real.jwt.token' } }), baseEnv);
  assert.equal(allowed.status, 200);
  assert.equal((await allowed.json()).episode.content, '성인 회차 본문');

  // Webtoon public image checks stage49_episode_image
  const fail = (status, code) => { throw Object.assign(Error(code), { status, code }); };
  const imageCalls = [];
  const res = await webtoonApi({
    request: new Request(`https://app.test/api/v2/webtoon/images/12/${panelId}?versionId=${epVersion}&format=webp`),
    env: baseEnv,
    actor: async () => ({ userId: uid }),
    db: async (p, _, opts) => {
      imageCalls.push({ p, body: opts.body });
      return { bucket: 'authoring-webtoons', path: `webtoon/10/${uid}/0/${'a'.repeat(64)}.png` };
    },
    fetchImpl: async () => new Response('img-bytes', { status: 200 }),
    base: 'https://example.supabase.co',
    serviceHeaders: {},
    fail
  });
  assert.equal(imageCalls[0].p, 'rpc/stage49_episode_image');
  assert.equal(imageCalls[0].body.p_user, uid);
  assert.equal(await res.text(), 'img-bytes');
});

test('admin workflow publication-minor-edits returns audit snapshots to active admin', async () => {
  const fail = (status, code) => { throw Object.assign(Error(code), { status, code }); };
  const calls = [];
  const data = await publicationChangeApi({
    request: new Request('https://app.test/api/v2/admin/workflow?action=publication-minor-edits'),
    env: baseEnv,
    actor: async () => ({ userId: adminId, admin: { role: 'SUPER_ADMIN', is_active: true, permissions: ['CONTENT_REVIEW'] } }),
    db: async (p, _, opts) => {
      calls.push({ p, body: opts.body });
      return { minorEdits: [{ id: 'm1', workTitle: '소설', episodeNumber: 1, changeBps: 120 }] };
    },
    readBody: async () => ({}),
    fail
  });
  assert.equal(calls[0].body.p_action, 'minor-edits');
  assert.equal(data.minorEdits.length, 1);

  await assert.rejects(() => publicationChangeApi({
    request: new Request('https://app.test/api/v2/admin/workflow?action=publication-minor-edits', { method: 'POST', headers: { Origin: 'https://app.test' } }),
    env: baseEnv,
    actor: async () => ({ userId: adminId, admin: { role: 'SUPER_ADMIN', is_active: true, permissions: ['CONTENT_REVIEW'] } }),
    db: async () => ({}),
    readBody: async () => ({}),
    fail
  }), { code: 'METHOD_NOT_ALLOWED' });
});
