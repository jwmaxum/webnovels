import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { computeNextRecurringSlots, splitOmnibusManuscript } from '../server/creator-studio-helpers.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const baseEnv = {
  P0_API_ENABLED: 'true',
  AUTHOR_WORKS_ENABLED: 'true',
  AUTHOR_DRAFTS_ENABLED: 'true',
  CREATOR_STUDIO_V2_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

test('public-config exposes creatorStudioV2Enabled strictly when CREATOR_STUDIO_V2_ENABLED and prerequisites are true', async () => {
  for (const missing of ['CREATOR_STUDIO_V2_ENABLED', 'P0_API_ENABLED', 'AUTHOR_WORKS_ENABLED', 'AUTHOR_DRAFTS_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    assert.equal(res.status, 200);
    const ctx = { window: {} };
    vm.runInNewContext(await res.text(), ctx);
    assert.equal(ctx.window.WEBNOVELS_CONFIG.creatorStudioV2Enabled, missing === null);
  }
});

test('splitOmnibusManuscript splits Korean headings, separator lines, and target length safely', () => {
  const korean = splitOmnibusManuscript('프롤로그: 시작\n서막 본문\n\n제1화: 각성\n첫 번째 화 본문\n\n제2화. 전진\n두 번째 화 본문');
  assert.equal(korean.modeUsed, 'heading');
  assert.equal(korean.chapters.length, 3);
  assert.equal(korean.chapters[0].title, '프롤로그: 시작');
  assert.equal(korean.chapters[1].title, '제1화: 각성');
  assert.match(korean.chapters[2].content, /두 번째 화 본문/);

  const sep = splitOmnibusManuscript('첫 파트 본문\n\n***\n\n둘째 파트 본문\n\n---\n\n셋째 파트 본문');
  assert.equal(sep.modeUsed, 'separator');
  assert.equal(sep.chapters.length, 3);

  const byLen = splitOmnibusManuscript('문단1 '.repeat(140) + '\n\n' + '문단2 '.repeat(140), { mode: 'length', targetChars: 600 });
  assert.equal(byLen.modeUsed, 'length');
  assert.ok(byLen.chapters.length >= 2);
});

test('computeNextRecurringSlots resolves KST weekdays accurately and skips booked slots', () => {
  // 2026-11-30 is Monday (1) in UTC & KST. At 10:00 KST (01:00 UTC), Monday 21:00 KST = 2026-11-30T12:00:00.000Z
  const nowMs = Date.parse('2026-11-30T01:00:00.000Z');
  const booked = ['2026-11-30T12:00:00.000Z']; // Monday booked -> first free should be Wednesday Dec 2
  const slots = computeNextRecurringSlots(
    { enabled: true, weekdays: [1, 3, 5], publishTimeHm: '21:00', displayTimezone: 'Asia/Seoul' },
    booked,
    { nowMs, count: 3 }
  );
  assert.deepEqual(slots, [
    '2026-12-02T12:00:00.000Z',
    '2026-12-04T12:00:00.000Z',
    '2026-12-07T12:00:00.000Z'
  ]);
});

test('creator studio API gates disabled flag, enforces author + origin, and serves lorebook, recurring schedule, and omnibus preview', async () => {
  let isAuthor = true;
  const api = createSecureApi({
    now: () => Date.parse('2026-11-30T01:00:00.000Z'),
    fetchImpl: async (input, init = {}) => {
      const path = new URL(String(input)).pathname;
      const body = init.body ? JSON.parse(init.body) : null;
      if (path === '/auth/v1/user') return Response.json({ id: uid, email_confirmed_at: '2026-09-23' });
      if (path.endsWith('/p0_migration_status')) return Response.json([{ phase: 'locked' }]);
      if (path.endsWith('/readers')) return Response.json([{ id: 1, auth_user_id: uid, status: 'ACTIVE' }]);
      if (path.endsWith('/authors')) return Response.json(isAuthor ? [{ id: 7, auth_user_id: uid, status: 'APPROVED' }] : []);
      if (path.endsWith('/admin_users')) return Response.json([]);
      if (path.endsWith('/rpc/creator_lorebook')) {
        if (body.p_action === 'list') return Response.json({ workId: '10', entries: [{ id: '22222222-2222-4222-8222-222222222222', category: 'CHARACTER', title: '아린' }] });
        if (body.p_action === 'upsert') return Response.json({ entry: { id: '22222222-2222-4222-8222-222222222222', ...body.p_data } });
        return Response.json({ deleted: true, id: body.p_data.id });
      }
      if (path.endsWith('/rpc/creator_recurring_schedule')) {
        return Response.json({
          workId: '10',
          schedule: { workId: '10', enabled: true, weekdays: [1, 3, 5], publishTimeHm: '21:00', displayTimezone: 'Asia/Seoul' },
          bookedDueAts: ['2026-11-30T12:00:00.000Z']
        });
      }
      return Response.json({});
    }
  });

  const closed = await api(new Request('https://app.test/api/v2/creator/studio/lorebook?workId=10', {
    headers: { Authorization: 'Bearer a.b.c' }
  }), { ...baseEnv, CREATOR_STUDIO_V2_ENABLED: 'false' });
  assert.equal(closed.status, 503);
  assert.equal((await closed.json()).error, 'CREATOR_STUDIO_V2_NOT_ACTIVATED');

  const lbRes = await api(new Request('https://app.test/api/v2/creator/studio/lorebook?workId=10', {
    headers: { Authorization: 'Bearer a.b.c' }
  }), baseEnv);
  assert.equal(lbRes.status, 200);
  assert.equal((await lbRes.json()).entries[0].title, '아린');

  const schRes = await api(new Request('https://app.test/api/v2/creator/studio/recurring-schedule?workId=10', {
    headers: { Authorization: 'Bearer a.b.c' }
  }), baseEnv);
  assert.equal(schRes.status, 200);
  assert.equal((await schRes.json()).nextSlots[0], '2026-12-02T12:00:00.000Z');

  const omniRes = await api(new Request('https://app.test/api/v2/creator/studio/omnibus-preview', {
    method: 'POST',
    headers: { Origin: 'https://app.test', Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '제1화\n하나\n\n제2화\n둘', mode: 'auto' })
  }), baseEnv);
  assert.equal(omniRes.status, 200);
  assert.equal((await omniRes.json()).chapters.length, 2);

  isAuthor = false;
  const nonAuthRes = await api(new Request('https://app.test/api/v2/creator/studio/lorebook?workId=10', {
    headers: { Authorization: 'Bearer a.b.c' }
  }), baseEnv);
  assert.equal(nonAuthRes.status, 403);
});
