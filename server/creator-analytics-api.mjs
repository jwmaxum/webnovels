// Cloudflare-compatible Web API for Stage 44: Creator Analytics 2.0
// (episode retention funnel, rental/own/bundle/WUF conversions, and referral channels).
// Zero node:* imports.

import { measurementEnabled } from './growth-api.mjs';
import { settlementLedgerV2Enabled } from './settlement-ledger-api.mjs';

const POSITIVE_ID_RE = /^[1-9]\d{0,18}$/;
const ALLOWED_PERIODS = new Set(['7', '14', '30', '90']);
const ALLOWED_CHANNELS = new Set([
  'HOME', 'DISCOVER', 'RANKING', 'NEW_BOOSTER', 'SEARCH', 'SHARE', 'NOTIFICATION', 'EXTERNAL', 'DIRECT'
]);

export function creatorAnalyticsV2Enabled(env) {
  return (
    env?.CREATOR_ANALYTICS_V2_ENABLED === 'true' &&
    env?.P0_API_ENABLED === 'true' &&
    env?.AUTHOR_OPERATIONS_ENABLED === 'true'
  );
}

function validBigint(value) {
  return typeof value === 'string' && POSITIVE_ID_RE.test(value) && BigInt(value) <= 9223372036854775807n;
}

function unwrapRpc(res, fail) {
  if (!res || typeof res !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  if (res.error) fail([400, 401, 403, 404, 409, 503].includes(res.status) ? res.status : 400, res.error);
  return res;
}

export async function creatorAnalyticsApi({ request, env, actor, db, readBody, fail }) {
  if (!creatorAnalyticsV2Enabled(env)) {
    fail(503, 'CREATOR_ANALYTICS_V2_NOT_ACTIVATED');
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/v2/creator/analytics/overview') {
    if (method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    const who = await actor(true);
    if (who.author?.status !== 'APPROVED') fail(403, 'AUTHOR_REQUIRED');

    const keys = [...url.searchParams.keys()];
    if (url.searchParams.get('report') === 'operations') {
      const q = url.searchParams;
      if (keys.some(k => !['report','month','workId','page','episodePage'].includes(k) || q.getAll(k).length !== 1)
          || (q.has('month') && !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(q.get('month')))
          || (q.has('workId') && !validBigint(q.get('workId')))
          || ['page','episodePage'].some(k => q.has(k) && (!/^(0|[1-9]\d{0,5})$/.test(q.get(k)) || Number(q.get(k)) > 100000))) {
        fail(400, 'INVALID_ANALYTICS_QUERY');
      }
      return unwrapRpc(await db('rpc/creator_serial_report', {}, { method: 'POST', body: {
        p_user: who.userId, p_month: q.get('month'), p_work: q.get('workId'), p_page: Number(q.get('page')),
        p_episode_page: Number(q.get('episodePage')), p_measure: measurementEnabled(env), p_finance: settlementLedgerV2Enabled(env)
      }}), fail);
    }
    if (keys.some(k => k !== 'periodDays' || url.searchParams.getAll(k).length !== 1)) {
      fail(400, 'INVALID_ANALYTICS_QUERY');
    }
    const periodRaw = url.searchParams.get('periodDays') || '30';
    if (!ALLOWED_PERIODS.has(periodRaw)) fail(400, 'INVALID_ANALYTICS_QUERY');

    const res = await db('rpc/stage44_creator_overview', {}, {
      method: 'POST',
      body: { p_user: who.userId, p_query: { periodDays: Number(periodRaw) } }
    });
    return unwrapRpc(res, fail);
  }

  if (path === '/api/v2/creator/analytics/work') {
    if (method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    const who = await actor(true);
    if (who.author?.status !== 'APPROVED') fail(403, 'AUTHOR_REQUIRED');

    const keys = [...url.searchParams.keys()];
    if (keys.some(k => !['workId', 'periodDays', 'episodeLimit'].includes(k) || url.searchParams.getAll(k).length !== 1)) {
      fail(400, 'INVALID_ANALYTICS_QUERY');
    }
    const workId = url.searchParams.get('workId') || '';
    if (!validBigint(workId)) fail(400, 'INVALID_ID');

    const periodRaw = url.searchParams.get('periodDays') || '30';
    if (!ALLOWED_PERIODS.has(periodRaw)) fail(400, 'INVALID_ANALYTICS_QUERY');

    const limitRaw = url.searchParams.get('episodeLimit') || '50';
    if (!/^[1-9]\d{0,2}$/.test(limitRaw) || Number(limitRaw) < 1 || Number(limitRaw) > 100) {
      fail(400, 'INVALID_ANALYTICS_QUERY');
    }

    const res = await db('rpc/stage44_creator_analytics', {}, {
      method: 'POST',
      body: {
        p_user: who.userId,
        p_work_id: workId,
        p_query: { periodDays: Number(periodRaw), episodeLimit: Number(limitRaw) }
      }
    });
    return unwrapRpc(res, fail);
  }

  if (path === '/api/v2/reader/analytics/referral') {
    if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');

    const who = await actor(false);
    const body = await readBody(request);
    if (Object.keys(body).some(k => !['workId', 'sourceChannel', 'sourceDetail'].includes(k))) {
      fail(400, 'INVALID_REFERRAL');
    }

    const workId = String(body.workId || '');
    if (!validBigint(workId)) fail(400, 'INVALID_ID');

    const channel = typeof body.sourceChannel === 'string' ? body.sourceChannel.trim().toUpperCase() : '';
    if (!ALLOWED_CHANNELS.has(channel)) fail(400, 'INVALID_REFERRAL');

    const detail = body.sourceDetail == null ? '' : String(body.sourceDetail).trim();
    if (detail.length > 80 || /[<>\x00-\x1f\x7f]/.test(detail)) fail(400, 'INVALID_REFERRAL');

    const res = await db('rpc/stage44_record_referral', {}, {
      method: 'POST',
      body: {
        p_user: who?.userId ?? null,
        p_work_id: workId,
        p_data: {
          sourceChannel: channel,
          ...(detail ? { sourceDetail: detail } : {})
        }
      }
    });
    return unwrapRpc(res, fail);
  }

  fail(404, 'NOT_FOUND');
}
