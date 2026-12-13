// Cloudflare-compatible Web API for Stage 43:
// precision reader discovery (exclude tags, weekday schedule, 14-day new booster),
// in-app reader notifications, and comment spoiler blur flags. No node:* imports.

import { webtoonEnabled } from './webtoon-api.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_ID_RE = /^[1-9]\d{0,18}$/;

export function readerExperienceV2Enabled(env) {
  return (
    env?.READER_EXPERIENCE_V2_ENABLED === 'true' &&
    env?.P0_API_ENABLED === 'true' &&
    env?.READER_SERVICE_ENABLED === 'true'
  );
}

function unwrapRpc(result, fail) {
  if (result && typeof result === 'object' && result.error) {
    fail(Number.isInteger(result.status) ? result.status : 400, result.error);
  }
  return result;
}

function parseOptionalInt(value, min, max, fail, code) {
  if (value == null || value === '') return undefined;
  if (!/^\d+$/.test(String(value))) fail(400, code);
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < min || num > max) fail(400, code);
  return num;
}

function parseBoolFlag(value, fail, code) {
  if (value == null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  fail(400, code);
}

export async function readerExperienceV2Api({ request, env, actor, db, readBody, fail }) {
  if (!readerExperienceV2Enabled(env)) {
    fail(503, 'READER_EXPERIENCE_V2_NOT_ACTIVATED');
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method !== 'GET' && method !== 'HEAD') {
    if (request.headers.get('origin') !== url.origin) {
      fail(403, 'ORIGIN_REQUIRED');
    }
  }

  if (path === '/api/v2/reader/discover-v2') {
    if (method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    const me = await actor(false);
    const sp = url.searchParams;
    const pQuery = {};
    for (const key of ['q', 'genre', 'status', 'epRange', 'rating', 'sort', 'type']) {
      const val = sp.get(key);
      if (val != null && val !== '') pQuery[key] = val;
    }
    if (pQuery.type === 'ALL' && !webtoonEnabled(env)) pQuery.type = 'NOVEL';
    const tags = sp.getAll('tag').map(v => v.trim()).filter(Boolean);
    if (tags.length) pQuery.tags = tags;
    const excludeTags = sp.getAll('excludeTag').map(v => v.trim()).filter(Boolean);
    if (excludeTags.length) pQuery.excludeTags = excludeTags;

    const weekdayRaw = sp.get('weekday');
    if (weekdayRaw != null && weekdayRaw !== '' && weekdayRaw !== 'ALL') {
      pQuery.weekday = String(parseOptionalInt(weekdayRaw, 0, 6, fail, 'INVALID_WEEKDAY'));
    }

    const newBooster = parseBoolFlag(sp.get('newBooster'), fail, 'INVALID_QUERY');
    if (newBooster !== undefined) pQuery.newBooster = newBooster;

    const limit = parseOptionalInt(sp.get('limit'), 1, 50, fail, 'INVALID_LIMIT');
    if (limit !== undefined) pQuery.limit = limit;

    const res = await db('rpc/stage43_discover_v2', {}, {
      method: 'POST',
      body: { p_user: me?.userId ?? null, p_query: pQuery }
    });
    return unwrapRpc(res, fail);
  }

  if (path === '/api/v2/reader/notifications') {
    const me = await actor(true);
    if (method === 'GET') {
      const sp = url.searchParams;
      const pData = {};
      const limit = parseOptionalInt(sp.get('limit'), 1, 50, fail, 'INVALID_LIMIT');
      if (limit !== undefined) pData.limit = limit;
      if(sp.has('before')){
        if(sp.getAll('before').length!==1||!UUID_RE.test(sp.get('before')))fail(400,'INVALID_NOTIFICATION');
        pData.before=sp.get('before');
      }
      const unreadOnly = parseBoolFlag(sp.get('unreadOnly'), fail, 'INVALID_NOTIFICATION');
      if (unreadOnly !== undefined) pData.unreadOnly = unreadOnly;

      const res = await db('rpc/stage43_reader_notifications', {}, {
        method: 'POST',
        body: { p_user: me.userId, p_action: 'list', p_data: pData }
      });
      return unwrapRpc(res, fail);
    }
    if (method === 'POST') {
      const body = await readBody(request);
      const action = body.action;
      if (!['mark-read', 'mark-all-read', 'enqueue'].includes(action)) {
        fail(400, 'INVALID_NOTIFICATION');
      }
      let pData = {};
      if (action === 'mark-read') {
        if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) fail(400, 'INVALID_NOTIFICATION');
        pData = { id: body.id };
      } else if (action === 'mark-all-read') {
        pData = {};
      } else if (action === 'enqueue') {
        if (!['NEW_EPISODE', 'COMMENT_REPLY', 'SYSTEM'].includes(body.kind)) fail(400, 'INVALID_NOTIFICATION');
        pData = {
          ...(body.targetUserId != null ? { targetUserId: String(body.targetUserId) } : {}),
          ...(body.kind != null ? { kind: String(body.kind) } : {}),
          ...(body.workId != null ? { workId: String(body.workId) } : {}),
          ...(body.episodeId != null ? { episodeId: String(body.episodeId) } : {}),
          ...(body.title != null ? { title: String(body.title) } : {}),
          ...(body.body != null ? { body: String(body.body) } : {}),
          ...(body.linkPath != null ? { linkPath: String(body.linkPath) } : {})
        };
      }
      const res = await db('rpc/stage43_reader_notifications', {}, {
        method: 'POST',
        body: { p_user: me.userId, p_action: action, p_data: pData }
      });
      return unwrapRpc(res, fail);
    }
    fail(405, 'METHOD_NOT_ALLOWED');
  }

  if (path === '/api/v2/reader/comments/spoilers') {
    if (method === 'GET') {
      const episodeId = url.searchParams.get('episodeId') || '';
      if (!POSITIVE_ID_RE.test(episodeId)) fail(400, 'INVALID_EPISODE_ID');
      const me = await actor(false);
      const res = await db('rpc/stage43_comment_spoiler', {}, {
        method: 'POST',
        body: { p_user: me?.userId ?? null, p_action: 'list', p_data: { episodeId } }
      });
      return unwrapRpc(res, fail);
    }
    if (method === 'POST') {
      const me = await actor(true);
      const body = await readBody(request);
      if (typeof body.commentId !== 'string' || !UUID_RE.test(body.commentId) || typeof body.isSpoiler !== 'boolean') {
        fail(400, 'INVALID_SPOILER_REQUEST');
      }
      const res = await db('rpc/stage43_comment_spoiler', {}, {
        method: 'POST',
        body: { p_user: me.userId, p_action: 'set', p_data: { commentId: body.commentId, isSpoiler: body.isSpoiler } }
      });
      return unwrapRpc(res, fail);
    }
    fail(405, 'METHOD_NOT_ALLOWED');
  }

  fail(404, 'NOT_FOUND');
}
