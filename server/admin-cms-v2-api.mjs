import { fetchKstCryptoQuotes, TREASURY_WALLETS, CRYPTO_TOPUP_TIERS } from './crypto-oracle.mjs';
import { adminWorkflowEnabled } from './admin-workflow-api.mjs';
import { cryptoCommerceEnabled } from './crypto-commerce-api.mjs';
import { settlementLedgerV2Enabled } from './settlement-ledger-api.mjs';
import { loadTreasuryBalances } from './treasury-balances.mjs';
import { CMS_NOTICE_ID, noticePath, POLICY_PAGES, PUBLIC_SITE_ORIGIN, publicPolicyPages } from './public-content-paths.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTICE_ACTIONS = new Set(['list', 'create', 'update', 'publish', 'archive']);
const POLICY_ACTIONS = new Set(['create', 'update', 'preview', 'publish', 'archive']);
const NOTICE_CATEGORIES = new Set(['GENERAL', 'MAINTENANCE', 'EVENT', 'POLICY']);
const POLICY_TYPES = new Set(Object.keys(POLICY_PAGES));
const VERSION_RE = /^[A-Za-z0-9._-]{1,32}$/;
const POLICY_CHECK_RESULTS = new Set(['ALL', 'MISMATCH', 'UNAVAILABLE', 'MATCHED', 'NOT_CHECKED']);
const POLICY_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

export function adminCmsV2Enabled(env = {}) {
  return env?.ADMIN_CMS_V2_ENABLED === 'true'
    && env?.ADMIN_OPERATIONS_ENABLED === 'true'
    && env?.P0_API_ENABLED === 'true';
}

function unwrapRpc(result, fail) {
  if (result?.error) {
    fail([400, 401, 403, 404, 409, 429, 503].includes(result.status) ? result.status : 503, result.error);
  }
  if (!result || typeof result !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  return result;
}

function assertAllowedKeys(body, allowed, fail) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_REQUEST');
  if (Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'FIELD_NOT_ALLOWED');
}

function validCleanText(value, min, max, multiline = false) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return false;
  if (value.includes('<') || value.includes('>')) return false;
  const check = multiline ? value.replace(/[\r\n\t]/g, '') : value;
  return !/[\x00-\x1f\x7f]/.test(check);
}

function testIsolationSnapshot(env = {}) {
  const testFlags = {
    pointsTestEnabled: env.POINTS_TEST_ENABLED === 'true' || env.MONETIZATION_SANDBOX_ENABLED === 'true',
    chargingTestEnabled: env.CHARGING_TEST_ENABLED === 'true',
    settlementsTestEnabled: env.SETTLEMENTS_TEST_ENABLED === 'true',
    monetizationEnvironment: String(env.MONETIZATION_ENVIRONMENT || 'NONE')
  };
  return {
    isolatedRoute: '/admin/settings?tab=tools',
    liveFinanceProtected: true,
    activeTestFlags: testFlags
  };
}

export async function adminCmsV2Api({ request, env, actor, db, readBody, fail, fetchImpl = fetch, now = () => Date.now() }) {
  if (!adminCmsV2Enabled(env)) fail(503, 'ADMIN_CMS_V2_NOT_ACTIVATED');

  const url = new URL(request.url);
  const path = url.pathname;
  const rpc = async (name, body) => unwrapRpc(await db('rpc/' + name, {}, { method: 'POST', body }), fail);

  if (path === '/api/v2/notices') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    for (const key of url.searchParams.keys()) {
      if (!['kind', 'limit', 'id'].includes(key) || url.searchParams.getAll(key).length !== 1) fail(400, 'INVALID_QUERY');
    }
    const kind = (url.searchParams.get('kind') || 'notices').trim().toLowerCase();
    if (!['notices', 'policies'].includes(kind)) fail(400, 'INVALID_QUERY');
    const rawLimit = url.searchParams.get('limit');
    const noticeId = url.searchParams.get('id');
    if (noticeId !== null && (kind !== 'notices' || rawLimit !== null || !CMS_NOTICE_ID.test(noticeId))) fail(400, 'INVALID_QUERY');
    let limit = 20;
    if (rawLimit !== null) {
      if (!/^[1-9]\d{0,1}$/.test(rawLimit)) fail(400, 'INVALID_QUERY');
      limit = Math.min(50, Math.max(1, Number(rawLimit)));
    }
    const result = noticeId === null
      ? await rpc('stage46_public_notices_and_policies', { p_kind: kind, p_limit: limit })
      : await rpc('cms_public_notice', { p_notice: noticeId.toLowerCase() });
    if (!Array.isArray(result.items)) fail(503, 'DATABASE_UNAVAILABLE');
    if (kind === 'notices') return { kind, items: result.items.map(item => ({ ...item, publicPath: noticePath(item.id) })) };
    const pages = publicPolicyPages(result.items);
    return { kind, pages, items: result.items.map(item => ({ ...item, publicPath: pages.find(page => page.policyType === item.policyType)?.publicPath })) };
  }

  const policyCheckPath = path === '/api/v2/admin/cms/policy-checks';
  if (!policyCheckPath && url.searchParams.size) fail(400, 'INVALID_QUERY');
  const who = await actor();
  if (!who?.admin?.is_active) fail(403, 'ADMIN_FORBIDDEN');

  if (policyCheckPath) {
    if (request.method === 'GET') {
      for (const key of url.searchParams.keys()) {
        if (!['result', 'offset', 'publicationId'].includes(key) || url.searchParams.getAll(key).length !== 1) fail(400, 'INVALID_QUERY');
      }
      const result = url.searchParams.get('result') ?? 'ALL';
      const offset = url.searchParams.get('offset') ?? '0';
      const publication = url.searchParams.get('publicationId');
      if (!POLICY_CHECK_RESULTS.has(result) || !/^(0|[1-9]\d{0,5})$/.test(offset) || Number(offset) > 100000
        || (publication !== null && !UUID_RE.test(publication))) fail(400, 'INVALID_QUERY');
      return rpc('admin_policy_public_check_history', { p_admin: who.userId, p_result: result, p_offset: Number(offset),
        ...(publication === null ? {} : { p_publication: publication.toLowerCase() }) });
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (url.searchParams.size) fail(400, 'INVALID_QUERY');
    if (who.admin.role !== 'SUPER_ADMIN') fail(403, 'ADMIN_FORBIDDEN');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['publicationId', 'requestId', 'httpStatus', 'canonicalMatches', 'observedVersion', 'observedEffectiveAt', 'currentOnly'], fail);
    const { publicationId, requestId, httpStatus, canonicalMatches, observedVersion, observedEffectiveAt, currentOnly } = body;
    if (typeof publicationId !== 'string' || !UUID_RE.test(publicationId) || typeof requestId !== 'string' || !UUID_RE.test(requestId)
      || (httpStatus !== null && (!Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599))
      || (httpStatus === 200 ? typeof canonicalMatches !== 'boolean'
        : canonicalMatches !== null || observedVersion !== null || observedEffectiveAt !== null)
      || (observedVersion !== null && (typeof observedVersion !== 'string' || !VERSION_RE.test(observedVersion)))
      || (currentOnly !== undefined && currentOnly !== true)
      || (observedEffectiveAt !== null && (typeof observedEffectiveAt !== 'string' || !POLICY_INSTANT_RE.test(observedEffectiveAt)
        || !Number.isFinite(Date.parse(observedEffectiveAt))))) fail(400, 'INVALID_POLICY_CHECK');
    return rpc('admin_record_policy_public_check', { p_admin: who.userId, p_publication: publicationId, p_request: requestId,
      p_http_status: httpStatus, p_canonical_matches: canonicalMatches, p_observed_version: observedVersion, p_observed_effective_at: observedEffectiveAt,
      ...(currentOnly ? { p_current_only: true } : {}) });
  }

  if (path === '/api/v2/admin/cms/policy-recheck-targets') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    if (who.admin.role !== 'SUPER_ADMIN') fail(403, 'ADMIN_FORBIDDEN');
    const { items } = await rpc('admin_policy_recheck_targets', { p_admin: who.userId });
    if (!Array.isArray(items) || items.some(item => !POLICY_TYPES.has(item?.policyType) || typeof item.publicationId !== 'string'
      || !UUID_RE.test(item.publicationId) || typeof item.versionLabel !== 'string' || !VERSION_RE.test(item.versionLabel)
      || typeof item.effectiveAt !== 'string' || !POLICY_INSTANT_RE.test(item.effectiveAt))) fail(503, 'DATABASE_UNAVAILABLE');
    return { items: items.map(({ publicationId, policyType, versionLabel, effectiveAt }) => ({ publicationId, policyType, versionLabel, effectiveAt,
      url: `${PUBLIC_SITE_ORIGIN}/policies/${POLICY_PAGES[policyType].slug}/` })) };
  }

  if (path === '/api/v2/admin/cms/policy-verification-queue') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    return rpc('admin_policy_verification_queue', { p_admin: who.userId });
  }

  if (path === '/api/v2/admin/cms/work-queues') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    return rpc('admin_home_queues', {
      p_admin: who.userId,
      p_publication: adminWorkflowEnabled(env) && env.AUTHOR_PUBLICATION_REVIEW_ENABLED === 'true',
      p_deposits: cryptoCommerceEnabled(env),
      p_payouts: settlementLedgerV2Enabled(env)
    });
  }

  if (path === '/api/v2/admin/cms/treasury-balances') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    if (who.admin.role !== 'SUPER_ADMIN') fail(403, 'ADMIN_FORBIDDEN');
    return loadTreasuryBalances({ env, fetchImpl, now });
  }

  if (path === '/api/v2/admin/cms/jump') {
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['query'], fail);
    if (!validCleanText(body.query, 1, 160, false)) fail(400, 'INVALID_JUMP_QUERY');
    return rpc('stage46_admin_jump', { p_admin: who.userId, p_query: body.query.trim() });
  }

  if (path === '/api/v2/admin/cms/crypto-finance') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    const overview = await rpc('stage46_admin_crypto_finance_overview', { p_admin: who.userId });
    const firstTopup = await rpc('admin_first_crypto_topup_audit', { p_admin: who.userId });
    let quotes = null;
    let oracleStatus = { available: true };
    try {
      quotes = await fetchKstCryptoQuotes({ fetchImpl, env, now, allowPartial: true });
    } catch (err) {
      oracleStatus = { available: false, error: err?.code || 'PRICE_ORACLE_UNAVAILABLE' };
    }
    return {
      ...overview,
      firstTopup,
      quotes,
      oracleStatus,
      treasuryWallets: TREASURY_WALLETS,
      topupTiers: CRYPTO_TOPUP_TIERS,
      testIsolation: testIsolationSnapshot(env)
    };
  }

  if (path === '/api/v2/admin/cms/notices') {
    if (request.method === 'GET') {
      const result = await rpc('stage46_admin_notices', { p_admin: who.userId, p_action: 'list', p_data: {} });
      return { ...result, notices: (result.notices ?? []).map(item => ({ ...item,
        publicPath: item.status === 'PUBLISHED' && Date.parse(item.publishedAt) <= now() ? noticePath(item.id) : null
      })) };
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['action', 'id', 'category', 'title', 'body', 'isPinned', 'reason'], fail);
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
    if (!NOTICE_ACTIONS.has(action) || action === 'list') fail(400, 'INVALID_NOTICE');
    if (!validCleanText(body.reason, 3, 500, false)) fail(400, 'INVALID_NOTICE');
    const payload = { reason: body.reason.trim() };
    if (action !== 'create') {
      if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) fail(400, 'INVALID_NOTICE');
      payload.id = body.id;
    }
    if (action === 'create' || action === 'update') {
      if (!NOTICE_CATEGORIES.has(body.category)
        || !validCleanText(body.title, 2, 120, false)
        || !validCleanText(body.body, 2, 20000, true)
        || (body.isPinned !== undefined && typeof body.isPinned !== 'boolean')) {
        fail(400, 'INVALID_NOTICE');
      }
      payload.category = body.category;
      payload.title = body.title.trim();
      payload.body = body.body.trim();
      payload.isPinned = body.isPinned === true;
    }
    return rpc('stage46_admin_notices', { p_admin: who.userId, p_action: action, p_data: payload });
  }

  if (path === '/api/v2/admin/cms/policies') {
    if (request.method === 'GET') {
      return rpc('stage46_admin_policies', { p_admin: who.userId, p_action: 'list', p_data: {} });
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
    if (!POLICY_ACTIONS.has(action)) fail(400, 'INVALID_POLICY');
    if (action === 'preview') {
      assertAllowedKeys(body, ['action', 'id'], fail);
      if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) fail(400, 'INVALID_POLICY');
      const review = await rpc('stage46_admin_policies', { p_admin: who.userId, p_action: 'preview', p_data: { id: body.id } });
      const page = publicPolicyPages(review.current ? [review.current] : []).find(row => row.policyType === review.draft?.policyType);
      if (!page) fail(503, 'DATABASE_UNAVAILABLE');
      return { ...review, page };
    }
    assertAllowedKeys(body, ['action', 'id', 'policyType', 'versionLabel', 'title', 'body', 'effectiveAt', 'reason',
      ...(action === 'publish' ? ['reviewToken'] : [])], fail);
    if (!validCleanText(body.reason, 3, 500, false)) fail(400, 'INVALID_POLICY');
    const payload = { reason: body.reason.trim() };
    if (action !== 'create') {
      if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) fail(400, 'INVALID_POLICY');
      payload.id = body.id;
    }
    if (action === 'publish') {
      if (typeof body.reviewToken !== 'string' || !/^[0-9a-f]{64}$/.test(body.reviewToken)) fail(400, 'POLICY_REVIEW_REQUIRED');
      payload.reviewToken = body.reviewToken;
    }
    if (action === 'create' || action === 'update') {
      if (!POLICY_TYPES.has(body.policyType)
        || typeof body.versionLabel !== 'string' || !VERSION_RE.test(body.versionLabel.trim())
        || !validCleanText(body.title, 2, 120, false)
        || !validCleanText(body.body, 10, 100000, true)) {
        fail(400, 'INVALID_POLICY');
      }
      if (body.effectiveAt !== undefined && body.effectiveAt !== null && body.effectiveAt !== '') {
        if (typeof body.effectiveAt !== 'string' || !Number.isFinite(Date.parse(body.effectiveAt))) fail(400, 'INVALID_POLICY');
        payload.effectiveAt = new Date(body.effectiveAt).toISOString();
      }
      payload.policyType = body.policyType;
      payload.versionLabel = body.versionLabel.trim();
      payload.title = body.title.trim();
      payload.body = body.body.trim();
    }
    const result = await rpc('stage46_admin_policies', { p_admin: who.userId, p_action: action, p_data: payload });
    if (action !== 'publish') return result;

    // Both rows come from the publishing transaction, even if another release wins before the public check.
    const published = result.policy;
    const entry = Array.isArray(result.policies) && result.policies.find(row => row.id === published?.id);
    const effectiveAt = entry?.effectiveAt ?? published?.publishedAt;
    const validReceipt = published?.id === payload.id.toLowerCase() && published.status === 'PUBLISHED'
      && entry?.status === 'PUBLISHED' && entry.policyType === published.policyType && entry.versionLabel === published.versionLabel
      && POLICY_TYPES.has(published.policyType) && typeof published.versionLabel === 'string' && VERSION_RE.test(published.versionLabel)
      && typeof effectiveAt === 'string' && Number.isFinite(Date.parse(effectiveAt));
    const publicVerification = validReceipt ? {
      publicationId: typeof result.publicationId === 'string' && UUID_RE.test(result.publicationId) ? result.publicationId : null,
      url: `${PUBLIC_SITE_ORIGIN}/policies/${POLICY_PAGES[published.policyType].slug}/`,
      versionLabel: published.versionLabel,
      effectiveAt
    } : null;
    return { ...result, publicVerification };
  }

  fail(404, 'NOT_FOUND');
}
