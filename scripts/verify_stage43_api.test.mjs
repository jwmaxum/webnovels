import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const cid = '22222222-2222-4222-8222-222222222222';
const baseEnv = {
  P0_API_ENABLED: 'true',
  READER_SERVICE_ENABLED: 'true',
  READER_EXPERIENCE_V2_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

function makeFetch(rpcHandler) {
  return async (url, init) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/rest/v1/p0_migration_status') {
      return Response.json([{ version: 'p0-20260921', phase: 'locked' }]);
    }
    if (parsed.pathname === '/auth/v1/user') {
      return Response.json({ id: uid, email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: false });
    }
    if (parsed.pathname === '/rest/v1/readers') {
      return Response.json([{ id: 1, auth_user_id: uid, username: 'r1', nickname: '독자1', status: 'ACTIVE', is_adult_verified: false }]);
    }
    if (parsed.pathname === '/rest/v1/authors' || parsed.pathname === '/rest/v1/admin_users') {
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

test('server/reader-experience-v2-api.mjs contains zero node:* imports (Cloudflare compatible)', async () => {
  const src = await readFile(new URL('../server/reader-experience-v2-api.mjs', import.meta.url), 'utf8');
  assert.equal(/from\s+['"]node:/.test(src), false);
});

test('public-config exposes readerExperienceV2Enabled strictly when READER_EXPERIENCE_V2_ENABLED and prerequisites are true', async () => {
  for (const missing of ['READER_EXPERIENCE_V2_ENABLED', 'P0_API_ENABLED', 'READER_SERVICE_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    assert.equal(res.status, 200);
    const ctx = { window: {} };
    vm.runInNewContext(await res.text(), ctx);
    assert.equal(ctx.window.WEBNOVELS_CONFIG.readerExperienceV2Enabled, missing === null);
  }
});

test('Stage 43 endpoints fail closed (503) when READER_EXPERIENCE_V2_ENABLED is false', async () => {
  const api = createSecureApi({ fetchImpl: makeFetch(() => Response.json({})) });
  const envOff = { ...baseEnv, READER_EXPERIENCE_V2_ENABLED: 'false' };

  for (const req of [
    jsonReq('/api/v2/reader/discover-v2', { auth: false }),
    jsonReq('/api/v2/reader/notifications'),
    jsonReq('/api/v2/reader/comments/spoilers?episodeId=10', { auth: false })
  ]) {
    const res = await api(req, envOff);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'READER_EXPERIENCE_V2_NOT_ACTIVATED');
  }
});

test('GET /api/v2/reader/discover-v2 forwards precision filters and rejects invalid weekday', async () => {
  const calls = [];
  const api = createSecureApi({
    fetchImpl: makeFetch((fn, body) => {
      calls.push({ fn, body });
      return Response.json({ works: [{ id: '10', title: '신작', isNewBooster: true }], totalReturned: 1 });
    })
  });

  const okRes = await api(
    jsonReq('/api/v2/reader/discover-v2?type=NOVEL&tag=regression&excludeTag=revenge&weekday=1&newBooster=1&sort=new_booster&limit=12', { auth: false }),
    baseEnv
  );
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.works[0].isNewBooster, true);
  assert.equal(calls[0].fn, 'stage43_discover_v2');
  assert.deepEqual(calls[0].body.p_query.tags, ['regression']);
  assert.deepEqual(calls[0].body.p_query.excludeTags, ['revenge']);
  assert.equal(calls[0].body.p_query.weekday, '1');
  assert.equal(calls[0].body.p_query.newBooster, true);
  assert.equal(calls[0].body.p_query.limit, 12);

  const badWeekday = await api(jsonReq('/api/v2/reader/discover-v2?weekday=9', { auth: false }), baseEnv);
  assert.equal(badWeekday.status, 400);
  assert.equal((await badWeekday.json()).error, 'INVALID_WEEKDAY');
});

test('notifications & spoilers endpoints enforce auth, same-origin POST, and schema validation', async () => {
  const calls = [];
  const api = createSecureApi({
    fetchImpl: makeFetch((fn, body) => {
      calls.push({ fn, body });
      if (fn === 'stage43_reader_notifications' && body.p_action === 'list') {
        return Response.json({ notifications: [], unreadCount: 0 });
      }
      if (fn === 'stage43_reader_notifications' && body.p_action === 'mark-read') {
        return Response.json({ read: true, id: body.p_data.id, unreadCount: 0 });
      }
      if (fn === 'stage43_comment_spoiler' && body.p_action === 'list') {
        return Response.json({ episodeId: '10', spoilerCommentIds: [cid] });
      }
      if (fn === 'stage43_comment_spoiler' && body.p_action === 'set') {
        return Response.json({ commentId: cid, episodeId: '10', isSpoiler: body.p_data.isSpoiler });
      }
      return Response.json({});
    })
  });

  // Unauthenticated notifications GET -> 401
  assert.equal((await api(jsonReq('/api/v2/reader/notifications', { auth: false }), baseEnv)).status, 401);

  // Cross-origin POST -> 403 ORIGIN_FORBIDDEN (blocked at secure-api origin firewall or route origin check)
  const cross = await api(
    jsonReq('/api/v2/reader/notifications', { method: 'POST', origin: 'https://evil.test', body: { action: 'mark-all-read' } }),
    baseEnv
  );
  assert.equal(cross.status, 403);

  // Missing Origin POST -> 403 ORIGIN_REQUIRED
  const noOrigin = await api(
    jsonReq('/api/v2/reader/notifications', { method: 'POST', origin: '', body: { action: 'mark-all-read' } }),
    baseEnv
  );
  assert.equal(noOrigin.status, 403);
  assert.equal((await noOrigin.json()).error, 'ORIGIN_REQUIRED');

  // Authenticated GET + POST notifications
  const retired = await api(jsonReq('/api/v2/reader/notifications', {
    method: 'POST', body: { action: 'enqueue', kind: 'WUF_READY', title: 'retired' }
  }), baseEnv);
  assert.equal(retired.status, 400);
  for(const kind of ['NEW_WORK','NEW_EPISODE','COMMENT_REPLY','SYSTEM']){
    const forged=await api(jsonReq('/api/v2/reader/notifications',{method:'POST',body:{action:'enqueue',kind,title:'fake'}}),baseEnv);
    assert.equal(forged.status,400);
  }
  const listRes = await api(jsonReq('/api/v2/reader/notifications?limit=10&unreadOnly=true'), baseEnv);
  assert.equal(listRes.status, 200);

  const readRes = await api(
    jsonReq('/api/v2/reader/notifications', { method: 'POST', body: { action: 'mark-read', id: cid } }),
    baseEnv
  );
  assert.equal(readRes.status, 200);
  assert.equal((await readRes.json()).read, true);

  // Public spoiler list + authenticated spoiler toggle
  const spList = await api(jsonReq('/api/v2/reader/comments/spoilers?episodeId=10', { auth: false }), baseEnv);
  assert.equal(spList.status, 200);
  assert.deepEqual((await spList.json()).spoilerCommentIds, [cid]);

  const spSet = await api(
    jsonReq('/api/v2/reader/comments/spoilers', { method: 'POST', body: { commentId: cid, isSpoiler: true } }),
    baseEnv
  );
  assert.equal(spSet.status, 200);
  assert.equal((await spSet.json()).isSpoiler, true);
});
