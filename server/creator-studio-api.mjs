import { computeNextRecurringSlots, splitOmnibusManuscript } from './creator-studio-helpers.mjs';

const BIGINT_RE = /^[1-9]\d{0,18}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function creatorStudioV2Enabled(env = {}) {
  return env?.CREATOR_STUDIO_V2_ENABLED === 'true'
    && env?.P0_API_ENABLED === 'true'
    && env?.AUTHOR_WORKS_ENABLED === 'true'
    && env?.AUTHOR_DRAFTS_ENABLED === 'true';
}

function validBigint(value) {
  return typeof value === 'string' && BIGINT_RE.test(value) && BigInt(value) <= 9223372036854775807n;
}

function unwrapRpc(result, fail) {
  if (!result || typeof result !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  if (result.error) fail([400, 401, 403, 404, 409, 503].includes(result.status) ? result.status : 503, result.error);
  return result;
}

function assertAllowedKeys(body, allowed, fail) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_REQUEST');
  if (Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'FIELD_NOT_ALLOWED');
}

export async function creatorStudioApi({ request, env, actor, db, readBody, fail, now = () => Date.now() }) {
  if (!creatorStudioV2Enabled(env)) fail(503, 'CREATOR_STUDIO_V2_NOT_ACTIVATED');
  const who = await actor();
  if (who.author?.status !== 'APPROVED') fail(403, 'AUTHOR_REQUIRED');

  const url = new URL(request.url);
  const path = url.pathname;
  const rpc = async (name, body) => unwrapRpc(await db('rpc/' + name, {}, { method: 'POST', body }), fail);

  if (path === '/api/v2/creator/studio/lorebook') {
    if (request.method === 'GET') {
      const keys = [...url.searchParams.keys()];
      if (keys.some(k => !['workId', 'category', 'q'].includes(k) || url.searchParams.getAll(k).length !== 1)) {
        fail(400, 'INVALID_LOREBOOK_ENTRY');
      }
      const workId = url.searchParams.get('workId') || '';
      if (!validBigint(workId)) fail(400, 'INVALID_ID');
      const category = url.searchParams.get('category');
      if (category && !['CHARACTER', 'PLACE', 'TERM', 'TIMELINE'].includes(category)) {
        fail(400, 'INVALID_LOREBOOK_ENTRY');
      }
      const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
      return rpc('creator_lorebook', {
        p_user: who.userId,
        p_action: 'list',
        p_work_id: workId,
        p_data: { ...(category ? { category } : {}), ...(q ? { q } : {}) }
      });
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if ([...url.searchParams.keys()].length) fail(400, 'INVALID_LOREBOOK_ENTRY');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['action', 'workId', 'id', 'category', 'title', 'aliases', 'summary', 'tags', 'isGlossaryTerm', 'sortOrder'], fail);
    if (!['upsert', 'delete'].includes(body.action)) fail(400, 'INVALID_LOREBOOK_ENTRY');
    const workId = String(body.workId || '');
    if (!validBigint(workId)) fail(400, 'INVALID_ID');

    if (body.action === 'delete') {
      if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) fail(400, 'INVALID_LOREBOOK_ENTRY');
      return rpc('creator_lorebook', {
        p_user: who.userId,
        p_action: 'delete',
        p_work_id: workId,
        p_data: { id: body.id }
      });
    }

    if (!['CHARACTER', 'PLACE', 'TERM', 'TIMELINE'].includes(body.category)
      || typeof body.title !== 'string' || body.title.trim().length < 1 || body.title.trim().length > 120) {
      fail(400, 'INVALID_LOREBOOK_ENTRY');
    }
    if (body.id !== undefined && body.id !== null && (typeof body.id !== 'string' || !UUID_RE.test(body.id))) {
      fail(400, 'INVALID_LOREBOOK_ENTRY');
    }
    const payload = {
      ...(body.id ? { id: body.id } : {}),
      category: body.category,
      title: body.title.trim(),
      ...(body.aliases !== undefined ? { aliases: body.aliases } : {}),
      ...(body.summary !== undefined ? { summary: body.summary } : {}),
      ...(body.tags !== undefined ? { tags: body.tags } : {}),
      ...(body.isGlossaryTerm !== undefined ? { isGlossaryTerm: body.isGlossaryTerm } : {}),
      ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {})
    };
    return rpc('creator_lorebook', {
      p_user: who.userId,
      p_action: 'upsert',
      p_work_id: workId,
      p_data: payload
    });
  }

  if (path === '/api/v2/creator/studio/recurring-schedule') {
    if (request.method === 'GET') {
      const keys = [...url.searchParams.keys()];
      if (keys.some(k => !['workId', 'count'].includes(k) || url.searchParams.getAll(k).length !== 1)) {
        fail(400, 'INVALID_RECURRING_SCHEDULE');
      }
      const workId = url.searchParams.get('workId') || '';
      if (!validBigint(workId)) fail(400, 'INVALID_ID');
      const countRaw = url.searchParams.get('count') || '5';
      if (!/^[1-9]\d?$/.test(countRaw) || Number(countRaw) > 20) fail(400, 'INVALID_RECURRING_SCHEDULE');
      const res = await rpc('creator_recurring_schedule', {
        p_user: who.userId,
        p_action: 'get',
        p_work_id: workId,
        p_data: {}
      });
      return {
        ...res,
        nextSlots: computeNextRecurringSlots(res.schedule, res.bookedDueAts, { nowMs: now(), count: Number(countRaw) })
      };
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if ([...url.searchParams.keys()].length) fail(400, 'INVALID_RECURRING_SCHEDULE');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['action', 'workId', 'enabled', 'weekdays', 'publishTimeHm', 'displayTimezone'], fail);
    if (!['set', 'disable'].includes(body.action)) fail(400, 'INVALID_RECURRING_SCHEDULE');
    const workId = String(body.workId || '');
    if (!validBigint(workId)) fail(400, 'INVALID_ID');

    const rpcData = body.action === 'disable'
      ? {}
      : {
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        weekdays: body.weekdays,
        publishTimeHm: body.publishTimeHm,
        displayTimezone: body.displayTimezone || 'Asia/Seoul'
      };
    const res = await rpc('creator_recurring_schedule', {
      p_user: who.userId,
      p_action: body.action,
      p_work_id: workId,
      p_data: rpcData
    });
    return {
      ...res,
      nextSlots: computeNextRecurringSlots(res.schedule, res.bookedDueAts, { nowMs: now(), count: 5 })
    };
  }

  if (path === '/api/v2/creator/studio/omnibus-preview') {
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if ([...url.searchParams.keys()].length) fail(400, 'INVALID_REQUEST');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['text', 'mode', 'targetChars'], fail);
    if (typeof body.text !== 'string' || body.text.length > 500000) fail(400, 'INVALID_FIELD');
    try {
      return splitOmnibusManuscript(body.text, {
        mode: body.mode || 'auto',
        targetChars: body.targetChars
      });
    } catch (err) {
      fail(400, err.code || 'OMNIBUS_SPLIT_EMPTY');
    }
  }

  fail(404, 'NOT_FOUND');
}
