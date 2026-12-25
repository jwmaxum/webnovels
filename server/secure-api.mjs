import {publicHomeRequest,publicHome} from './public-home.mjs';
import { publicCard, publicMetadata } from './public-reader-cache.mjs';
import { workLanguageApi } from './work-language-api.mjs';
import {webtoonApi,webtoonEnabled} from './webtoon-api.mjs';
// Cloudflare-compatible Web API. No Express, SQLite, Node runtime, or client role trust.
import { creatorWorkApi } from './creator-work-api.mjs';
import { creatorDraftApi } from './creator-draft-api.mjs';
import { creatorFileApi } from './creator-file-api.mjs';
import { creatorPublicationApi } from './creator-publication-api.mjs';
import { stage8Api } from './stage8-api.mjs';
import { stage9Api } from './stage9-api.mjs';
import { stage9AppealApi } from './stage9-appeal-api.mjs';
import { adminWorkflowApi } from './admin-workflow-api.mjs';
import { accountApi } from './account-api.mjs';
import { authorEnrollmentApi } from './author-enrollment-api.mjs';
import { freeBetaEnrollmentApi } from './free-beta-enrollment-api.mjs';
import { paidEpisodeApi } from './paid-episode-api.mjs';
import { growthApi } from './growth-api.mjs';
import {observeOperation} from './beta-operations.mjs';
import {pointsTestEnabled} from './points-test-api.mjs';
import {adultConfirmationApi} from './adult-confirmation-api.mjs';
import {walletAuthApi} from './wallet-auth-api.mjs';
import {cryptoCommerceApi} from './crypto-commerce-api.mjs';
import { episodeEntitlementApi, episodeEntitlementsEnabled, entitledEpisodeContent } from './episode-entitlement-api.mjs';
import { creatorStudioApi } from './creator-studio-api.mjs';
import { readerExperienceV2Api } from './reader-experience-v2-api.mjs';
import { creatorAnalyticsApi } from './creator-analytics-api.mjs';
import { settlementLedgerApi } from './settlement-ledger-api.mjs';
import { adminCmsV2Api } from './admin-cms-v2-api.mjs';
import { copyrightReportsApi } from './copyright-reports-api.mjs';
import { opsLifecycleApi } from './ops-lifecycle-api.mjs';
import { grandOpenApi } from './grand-open-api.mjs';
const READER_FIELDS = 'id,auth_user_id,username,nickname,status,is_adult_verified,adult_verified_at,points';
const AUTHOR_FIELDS = 'id,auth_user_id,username,pen_name,profile_image,bio,status';
const ADMIN_FIELDS = 'id,auth_user_id,username,nickname,role,permissions,is_active';
const SCHEMA_VERSION = 'p0-20260921';

class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
const fail = (status, code) => { throw new ApiError(status, code); };
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const one = rows => Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
const activeReader = reader => reader && reader.status === 'ACTIVE';
const activeAuthor = author => author && author.status === 'APPROVED';
function validId(value) {
  if (!/^[1-9]\d{0,18}$/.test(String(value))) fail(400, 'INVALID_ID');
  return String(value);
}
async function readBody(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) fail(415, 'JSON_REQUIRED');
  if (Number(request.headers.get('content-length')) > 1_000_000) fail(413, 'BODY_TOO_LARGE');
  // Bound streamed requests too; Content-Length is untrusted and may be absent.
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'BODY_REQUIRED');
  let size = 0; const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1_000_000) { await reader.cancel(); fail(413, 'BODY_TOO_LARGE'); }
    chunks.push(value);
  }
  const merged = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
  let body;
  try { body = JSON.parse(new TextDecoder().decode(merged)); } catch { fail(400, 'INVALID_JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_JSON');
  return body;
}
export function createSecureApi({ fetchImpl = fetch, now = () => Date.now(), topupsProviderTransport } = {}) {
  const handle = async function (request, env, context) {
    // An isolated TEST reader must not bypass its gate through legacy FREE URLs.
    const testPath=new URL(request.url).pathname;
    if(pointsTestEnabled(env)&&(/^\/api\/v2\/episodes\/[^/]+\/content\/?$/.test(testPath)||testPath.startsWith('/api/v2/webtoon/images/')))
      return json({error:'POINTS_TEST_ROUTE_REQUIRED'},409);
    const betaEnrollmentResponse = await freeBetaEnrollmentApi(request, env, { fetchImpl, now });
    if (betaEnrollmentResponse) return betaEnrollmentResponse;
    const enrollmentResponse = await authorEnrollmentApi(request, env, { fetchImpl, now });
    if (enrollmentResponse) return enrollmentResponse;
    const accountResponse = await accountApi(request, env, { fetchImpl, topupsProviderTransport });
    if (accountResponse) return accountResponse;
    const requestId = crypto.randomUUID();
    const reply = (data, status = 200) => {
      const response = json(data, status);
      response.headers.set('X-Request-ID', requestId);
      if (status === 429) response.headers.set('Retry-After', '60');
      return response;
    };
    try {
      const url = new URL(request.url);
      if (!url.pathname.startsWith('/api/v2/')) return reply({ error: 'NOT_FOUND' }, 404);
      if (env.P0_API_ENABLED !== 'true') fail(503, 'SECURE_API_NOT_ACTIVATED');
      const base = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
      const secret = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
      if (!base || !secret || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base)) fail(503, 'SERVER_CONFIGURATION_REQUIRED');
      if (!secret.startsWith('sb_secret_')) {
        // A publishable/anon key must never silently become the server key.
        try {
          if (JSON.parse(atob(secret.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role !== 'service_role') fail(503, 'SERVER_CONFIGURATION_REQUIRED');
        } catch { fail(503, 'SERVER_CONFIGURATION_REQUIRED'); }
      }
      if (!['GET', 'HEAD'].includes(request.method)) {
        const origin = request.headers.get('origin');
        if (origin && origin !== url.origin) fail(403, 'ORIGIN_FORBIDDEN');
      }
      const serviceHeaders = { apikey: secret, ...(secret.startsWith('eyJ') ? { Authorization: 'Bearer ' + secret } : {}) };
      async function db(table, query, { method = 'GET', body } = {}) {
        const response = await fetchImpl(new URL('/rest/v1/' + table + '?' + new URLSearchParams(query), base), {
          method, headers: { ...serviceHeaders, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(8000)
        });
        if(response.status===404&&table==='rpc/site_display_ready')return false;
        if (!response.ok) {
          if (response.status === 400 || response.status === 409) {
            const cause = await response.json().catch(() => null);
            if (cause?.code === '23514' && cause.message === 'COPYRIGHT_REPORT_PENDING') fail(409, 'COPYRIGHT_REPORT_PENDING');
          }
          fail(response.status === 409 ? 409 : response.status === 403 ? 403 : 503, response.status === 409 ? 'CONFLICT' : response.status === 403 ? 'ACCOUNT_INACTIVE' : 'DATABASE_UNAVAILABLE');
        }
        if (response.status === 204) return [];
        return response.json();
      }
      const newSerials = env.NEW_SERIALS_ENABLED === 'true';
      const card = newSerials ? publicCard(request, env) : null;
      let revision;
      if (newSerials) {
        if (!webtoonEnabled(env) || env.AUTHOR_PUBLICATION_REVIEW_ENABLED !== 'true' || env.AUTHOR_RICH_TEXT_ENABLED !== 'true')
          fail(503, 'NEW_SERIAL_CONFIGURATION_REQUIRED');
        if (publicHomeRequest(request,url,env)) return await publicHome({request,url,env,base,context,db,reply,fail});
        if (card) {
          const state = await db('rpc/reader_public_revision', {}, {method:'POST', body:{p_work:card.id}});
          if (state?.ready !== true) fail(503, 'NEW_SERIAL_MIGRATION_REQUIRED');
          revision = state.revision;
        } else if (await db('rpc/new_serials_ready', {}, {method:'POST',body:{}}) !== true)
          fail(503, 'NEW_SERIAL_MIGRATION_REQUIRED');
      } else {
        const version = one(await db('p0_migration_status', { select: 'version,phase', version: 'eq.' + SCHEMA_VERSION, limit: '1' }));
        if (version?.phase !== 'locked') fail(503, 'DATABASE_SECURITY_MIGRATION_REQUIRED');
      }
      if (url.pathname === '/api/v2/health' && request.method === 'GET') return reply({ status: 'ok', securityVersion: newSerials ? 'new-serials-20261021' : SCHEMA_VERSION });

      let userPromise;
      async function authenticatedUser() {
        const auth = request.headers.get('authorization');
        if (!auth) fail(401, 'AUTH_REQUIRED');
        if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth)) fail(401, 'INVALID_SESSION');
        if (!userPromise) userPromise = (async () => {
          let response;
          try { response = await fetchImpl(new URL('/auth/v1/user', base), { headers: { apikey: secret, Authorization: auth }, signal: AbortSignal.timeout(8000) }); }
          catch { fail(503, 'AUTH_UNAVAILABLE'); }
          if (!response.ok) fail([401,403].includes(response.status) ? 401 : 503, [401,403].includes(response.status) ? 'INVALID_SESSION' : 'AUTH_UNAVAILABLE');
          const user = await response.json();
          if (!/^[0-9a-f-]{36}$/i.test(user.id || '') || user.is_anonymous || (user.banned_until && Date.parse(user.banned_until) > now())) fail(401, 'INVALID_SESSION');
          return user;
        })();
        return userPromise;
      }
      let actorPromise;
      async function actor(required = true) {
        const auth = request.headers.get('authorization');
        if (!auth) { if (required) fail(401, 'AUTH_REQUIRED'); return null; }
        if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth)) fail(401, 'INVALID_SESSION');
        if (!actorPromise) actorPromise = (async () => {
          const user = await authenticatedUser();
          if (!user.email_confirmed_at) fail(403, 'EMAIL_CONFIRMATION_REQUIRED');
          if (env.FREE_BETA_ENABLED === 'true') {
            const result = await db('rpc/launch_account_actor', {}, {method:'POST', body:{p_user:user.id}});
            if (result?.error) fail([401,403,503].includes(result.status)?result.status:503,result.error);
            if (result?.userId !== user.id) fail(503, 'IDENTITY_MAPPING_INVALID');
            return result;
          }
          const filter = { auth_user_id: 'eq.' + user.id, limit: '2' };
          const [readers, authors, admins] = await Promise.all([
            db('readers', { ...filter, select: READER_FIELDS }), db('authors', { ...filter, select: AUTHOR_FIELDS }), db('admin_users', { ...filter, select: ADMIN_FIELDS })
          ]);
          if ([readers, authors, admins].some(rows => !Array.isArray(rows) || rows.length > 1)) fail(503, 'IDENTITY_MAPPING_INVALID');
          const result = { userId: user.id, reader: one(readers), author: one(authors), admin: one(admins) };
          if ((result.reader && !activeReader(result.reader)) || (result.author && !activeAuthor(result.author)) || (result.admin && result.admin.is_active !== true)) fail(403, 'ACCOUNT_INACTIVE');
          if (!result.reader && !result.author && !result.admin) fail(403, 'ACCOUNT_NOT_LINKED');
          return result;
        })();
        return actorPromise;
      }
      const path = url.pathname;
      if (path === '/api/v2/copyright-reports')
        return reply(await copyrightReportsApi({ request, actor, db, readBody, fail, secret }));
      if (['/api/v2/reader/growth','/api/v2/creator/growth','/api/v2/admin/growth','/api/v2/growth/seo'].includes(path))
        return await publicMetadata({request,base,card,revision,context,reply,load:()=>growthApi({request,env,actor,db,readBody,fail})});
      if (path === '/api/v2/payments' || path.startsWith('/api/v2/payments/'))
        return reply(await paidEpisodeApi({request,env,actor,db,readBody,fail,fetchImpl}));
      if(path.startsWith('/api/v2/creator/webtoon')||path.startsWith('/api/v2/webtoon/images/')){
        const result=await webtoonApi({request,env,actor,db,fetchImpl,base,serviceHeaders,fail});
        return result instanceof Response?result:reply(result);
      }
      if (path === '/api/v2/creator/settlement/tax-profile' || path === '/api/v2/creator/settlement/statements' || path === '/api/v2/admin/settlement/reconcile') {
        return reply(await settlementLedgerApi({ request, env, actor, db, readBody, fail, fetchImpl, now }));
      }
      if (path === '/api/v2/creator/analytics/overview' || path === '/api/v2/creator/analytics/work' || path === '/api/v2/reader/analytics/referral') {
        return reply(await creatorAnalyticsApi({ request, env, actor, db, readBody, fail }));
      }
      if (path === '/api/v2/reader/discover-v2' || path === '/api/v2/reader/notifications' || path === '/api/v2/reader/comments/spoilers') {
        return reply(await readerExperienceV2Api({ request, env, actor, db, readBody, fail }));
      }
      if (path === '/api/v2/catalog' || path === '/api/v2/reader/hub' ||
          path === '/api/v2/creator/operations') {
        return await publicMetadata({request,base,card,revision,context,reply,load:()=>stage8Api({request,env,actor,db,readBody,fail})});
      }
      if (path === '/api/v2/reader/work-languages' || path === '/api/v2/creator/work-language') {
        return reply(await workLanguageApi({request,url,actor,db,readBody,fail}));
      }
      // Old tabs must never be able to publish, read, report or track a translated edition.
      if (['/api/v2/creator/translation-review','/api/v2/creator/translation-terms','/api/v2/creator/novel-translations',
           '/api/v2/reader/translations','/api/v2/admin/translations'].includes(path)) fail(410,'FEATURE_RETIRED');
      if (path === '/api/v2/admin/workflow') {
        const result=await adminWorkflowApi({request,env,actor,authenticatedUser,db,readBody,fail,fetchImpl,base,serviceHeaders});
        if(result instanceof Response){result.headers.set('X-Request-ID',requestId);return result;}
        return reply(result);
      }
      if (path === '/api/v2/admin/operations')
        return reply(await stage9Api({request,env,actor,db,readBody,fail}));
      if (path === '/api/v2/notices' || path.startsWith('/api/v2/admin/cms/'))
        return reply(await adminCmsV2Api({ request, env, actor, db, readBody, fail, fetchImpl, now }));
      if (path === '/api/v2/account/withdrawal' || path === '/api/v2/admin/ops/key-rotation' || path === '/api/v2/admin/ops/outbox')
        return reply(await opsLifecycleApi({ request, env, actor, db, readBody, fail }));
      if (path === '/api/v2/admin/ops/grand-open')
        return reply(await grandOpenApi({ request, env, actor, db, readBody, fail }));
      if (path === '/api/v2/appeals')
        return reply(await stage9AppealApi({request,env,actor,db,readBody,fail}));
      if (path === '/api/v2/creator/publications' || path.startsWith('/api/v2/creator/publications/')) {
        return reply(await creatorPublicationApi({ request, env, actor, db, readBody, fail }));
      }
      if (path === '/api/v2/creator/files' || path.startsWith('/api/v2/creator/files/')) {
        const result = await creatorFileApi({ context, request, env, actor, db, fetchImpl, base, serviceHeaders, fail });
        if (result instanceof Response) { result.headers.set('X-Request-ID',requestId); return result; }
        return reply(result);
      }
      if (path === '/api/v2/creator/drafts' || path.startsWith('/api/v2/creator/drafts/')) {
        return reply(await creatorDraftApi({ request, env, actor, db, readBody, fail }));
      }
      if (path.startsWith('/api/v2/creator/studio/')) {
        return reply(await creatorStudioApi({ request, env, actor, db, readBody, fail, now }));
      }
      if (path === '/api/v2/creator/works' || path.startsWith('/api/v2/creator/works/')) {
        return reply(await creatorWorkApi({ request, env, actor, db, readBody, fail }));
      }
      if (path === '/api/v2/adult-confirmation') {
        return reply(await adultConfirmationApi({ request, env, actor, db, readBody, fail }));
      }
      if (path === '/api/v2/wallets' || path.startsWith('/api/v2/wallets/') || path.startsWith('/api/v2/auth/wallet/')) {
        return reply(await walletAuthApi({ request, env, actor, db, readBody, fail, fetchImpl, base, serviceHeaders }));
      }
      if (path.startsWith('/api/v2/crypto/') || path === '/api/v2/admin/crypto/unmatched') {
        return reply(await cryptoCommerceApi({ request, env, actor, db, readBody, fail, fetchImpl, now }));
      }
      if (path.startsWith('/api/v2/entitlements/')) {
        const result = await episodeEntitlementApi({ request, env, actor, db, readBody, fail });
        if (result instanceof Response) { result.headers.set('X-Request-ID', requestId); return result; }
        return reply(result);
      }
      if (path === '/api/v2/auth/readiness' && request.method === 'GET') {
        if (env.AUTH_ONBOARDING_ENABLED !== 'true') fail(503, 'ONBOARDING_NOT_ACTIVATED');
        if (await db('rpc/authoring_signup_ready', {}) !== true) fail(503, 'ONBOARDING_NOT_ACTIVATED');
        return reply({ ready: true });
      }
      if (path === '/api/v2/onboarding' && request.method === 'POST') {
        if (env.AUTH_ONBOARDING_ENABLED !== 'true') fail(503, 'ONBOARDING_NOT_ACTIVATED');
        if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
        const user = await authenticatedUser();
        if (!user.email_confirmed_at || !user.email) fail(403, 'EMAIL_CONFIRMATION_REQUIRED');
        // Atomic DB counter persists across Pages isolates and commits even if profile creation fails.
        if (await db('rpc/consume_authoring_signup_attempt', {}, { method: 'POST', body: { p_user_id: user.id } }) !== true) fail(429, 'RATE_LIMITED');
        const body = await readBody(request);
        if (Object.keys(body).some(k => !['kind','displayName'].includes(k))) fail(400, 'FIELD_NOT_ALLOWED');
        if (!['reader','author'].includes(body.kind) || typeof body.displayName !== 'string' ||
          body.displayName.trim().length < 2 || body.displayName.trim().length > 40 || /[<>\x00-\x1f\x7f]/.test(body.displayName)) fail(400, 'INVALID_SIGNUP');
        if (body.kind === 'author') fail(403, 'AUTHOR_IDENTITY_REQUIRED');
        const result = await db('rpc/complete_authoring_signup', {}, { method: 'POST', body: {
          p_user_id: user.id, p_kind: body.kind, p_display_name: body.displayName.trim()
        }});
        return reply({ ...result, actor: await actor() });
      }
      if (path === '/api/v2/me' && request.method === 'GET') {
        const who=await actor();let multiFormatWorksEnabled=webtoonEnabled(env);
        if(who.author&&!multiFormatWorksEnabled)try {
          multiFormatWorksEnabled=await db('rpc/launch_work_registration_ready',{}, {method:'POST',body:{}})===true;
        }catch{ multiFormatWorksEnabled=false; }
        return reply({...who,multiFormatWorksEnabled:!!who.author&&multiFormatWorksEnabled});
      }
      // Superseded endpoints cannot bypass the versioned creator and administrator RPCs.
      if (path === '/api/v2/admin/readers' || path === '/api/v2/admin/config' ||
          path === '/api/v2/works' || /^\/api\/v2\/works\/\d+$/.test(path))
        fail(410, 'LEGACY_API_CLOSED');
      const match = path.match(/^\/api\/v2\/episodes\/(\d+)\/content$/);
      if (match && request.method === 'GET') {
        const who = await actor();
        if (!episodeEntitlementsEnabled(env)) fail(503, 'EPISODE_ENTITLEMENTS_NOT_ACTIVATED');
        const result = await entitledEpisodeContent({
          result: await db('rpc/stage41_episode_content', {}, {
            method: 'POST', body: { p_user: who.userId, p_episode_id: validId(match[1]) }
          }),
          url, env, db, fail, newSerials
        });
        if (result instanceof Response) { result.headers.set('X-Request-ID', requestId); return result; }
        return reply(result);
      }
      if (/^\/api\/v2\/episodes\/\d+$/.test(path))
        fail(410, 'LEGACY_API_CLOSED');
      if (/^\/api\/v2\/(payments|adult-verification|points|support|settlements)(\/|$)/.test(path)) {
        await actor(); fail(503, 'PROVIDER_AND_LEDGER_NOT_READY');
      }
      return reply({ error: 'NOT_FOUND' }, 404);
    } catch (error) {
      return reply({ error: error instanceof ApiError ? error.code : 'SERVICE_UNAVAILABLE', requestId }, error instanceof ApiError ? error.status : 503);
    }
  };
  return (request,env,context)=>observeOperation(request,env,()=>handle(request, env, context),{fetchImpl,now,context});
}

export const handleSecureApi = createSecureApi();
