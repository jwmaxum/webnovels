import { buildWalletChallengeMessage, normalizeWalletAddress, verifyWalletSignature } from './wallet-crypto.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAINS = new Set(['EVM', 'TRON', 'SOLANA']);
const CHALLENGE_TTL_SECONDS = 300;

export function walletAuthEnabled(env = {}) {
  return env?.WALLET_AUTH_ENABLED === 'true' && env?.P0_API_ENABLED === 'true';
}

function randomHex(byteCount = 32) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

function assertAllowedKeys(body, allowed, fail) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_REQUEST');
  if (Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'FIELD_NOT_ALLOWED');
}

function unwrapRpc(result, fail) {
  if (result?.error) fail([400, 401, 403, 404, 409, 429].includes(result.status) ? result.status : 503, result.error);
  if (!result || typeof result !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  return result;
}

export async function walletAuthApi({ request, env, actor, db, readBody, fail, fetchImpl = fetch, base, serviceHeaders }) {
  if (!walletAuthEnabled(env)) fail(503, 'WALLET_AUTH_NOT_ACTIVATED');
  const url = new URL(request.url);
  if ([...url.searchParams.keys()].length) fail(400, 'INVALID_QUERY');
  const path = url.pathname;
  const rpc = async (name, body) => unwrapRpc(await db('rpc/' + name, {}, { method: 'POST', body }), fail);

  if (path === '/api/v2/wallets') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    const who = await actor();
    return rpc('member_wallets_manage', { p_user: who.userId, p_action: 'list', p_data: {} });
  }

  if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
  if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
  const body = await readBody(request);

  if (path === '/api/v2/wallets/profile' || path === '/api/v2/wallets/unlink') {
    assertAllowedKeys(body, ['walletId'], fail);
    if (typeof body.walletId !== 'string' || !UUID_RE.test(body.walletId)) fail(400, 'INVALID_WALLET_ID');
    const who = await actor();
    if (path === '/api/v2/wallets/profile') return rpc('select_member_profile_wallet', { p_user: who.userId, p_wallet: body.walletId });
    return rpc('member_wallets_manage', { p_user: who.userId, p_action: 'unlink', p_data: { walletId: body.walletId } });
  }

  if (path === '/api/v2/wallets/challenge' || path === '/api/v2/auth/wallet/challenge') {
    const isLink = path === '/api/v2/wallets/challenge';
    assertAllowedKeys(body, ['chain', 'address'], fail);
    if (!CHAINS.has(body.chain)) fail(400, 'INVALID_WALLET_ADDRESS');
    const norm = await normalizeWalletAddress(body.chain, body.address);
    if (!norm) fail(400, 'INVALID_WALLET_ADDRESS');
    const who = isLink ? await actor() : null;
    const nowMs = Date.now();
    const issuedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + CHALLENGE_TTL_SECONDS * 1000).toISOString();
    const nonce = randomHex(16);
    const message = buildWalletChallengeMessage({
      domain: url.host,
      chain: norm.chain,
      address: norm.display,
      purpose: isLink ? 'LINK' : 'LOGIN',
      nonce,
      issuedAt,
      expiresAt
    });
    return rpc('member_wallet_challenge', {
      p_user: who?.userId || null,
      p_purpose: isLink ? 'LINK' : 'LOGIN',
      p_chain: norm.chain,
      p_address_normalized: norm.normalized,
      p_domain: url.host,
      p_nonce: nonce,
      p_message: message,
      p_ttl_seconds: CHALLENGE_TTL_SECONDS
    });
  }

  if (path === '/api/v2/wallets/verify') {
    assertAllowedKeys(body, ['challengeId', 'chain', 'address', 'signature', 'label', 'provider'], fail);
    if (typeof body.challengeId !== 'string' || !UUID_RE.test(body.challengeId)
      || !CHAINS.has(body.chain) || typeof body.signature !== 'string' || body.signature.length > 512) {
      fail(400, 'INVALID_WALLET_VERIFICATION');
    }
    if ((body.label != null && (typeof body.label !== 'string' || body.label.length > 40))
      || (body.provider != null && (typeof body.provider !== 'string' || body.provider.length > 40))) {
      fail(400, 'INVALID_FIELD');
    }
    const norm = await normalizeWalletAddress(body.chain, body.address);
    if (!norm) fail(400, 'INVALID_WALLET_ADDRESS');
    const who = await actor();

    const ch = await rpc('member_wallet_read_challenge', {
      p_challenge_id: body.challengeId,
      p_purpose: 'LINK',
      p_user: who.userId
    });
    if (ch.chain !== norm.chain || ch.addressNormalized !== norm.normalized) fail(400, 'WALLET_CHALLENGE_MISMATCH');

    const ok = await verifyWalletSignature({
      chain: norm.chain,
      address: norm.display,
      message: ch.message,
      signature: body.signature
    });
    if (!ok) fail(401, 'INVALID_WALLET_SIGNATURE');

    return rpc('member_wallet_consume_link', {
      p_user: who.userId,
      p_challenge_id: ch.challengeId,
      p_chain: norm.chain,
      p_address_normalized: norm.normalized,
      p_address_display: norm.display,
      p_label: body.label || '',
      p_provider: body.provider || ''
    });
  }

  if (path === '/api/v2/auth/wallet/verify') {
    assertAllowedKeys(body, ['challengeId', 'chain', 'address', 'signature'], fail);
    if (typeof body.challengeId !== 'string' || !UUID_RE.test(body.challengeId)
      || !CHAINS.has(body.chain) || typeof body.signature !== 'string' || body.signature.length > 512) {
      fail(400, 'INVALID_WALLET_VERIFICATION');
    }
    const norm = await normalizeWalletAddress(body.chain, body.address);
    if (!norm) fail(400, 'INVALID_WALLET_ADDRESS');

    const ch = await rpc('member_wallet_read_challenge', {
      p_challenge_id: body.challengeId,
      p_purpose: 'LOGIN',
      p_user: null
    });
    if (ch.chain !== norm.chain || ch.addressNormalized !== norm.normalized) fail(400, 'WALLET_CHALLENGE_MISMATCH');

    const ok = await verifyWalletSignature({
      chain: norm.chain,
      address: norm.display,
      message: ch.message,
      signature: body.signature
    });
    if (!ok) fail(401, 'INVALID_WALLET_SIGNATURE');

    const consumed = await rpc('member_wallet_consume_login', {
      p_challenge_id: ch.challengeId,
      p_chain: norm.chain,
      p_address_normalized: norm.normalized
    });

    const linkRes = await fetchImpl(new URL('/auth/v1/admin/generate_link', base), {
      method: 'POST',
      headers: { ...serviceHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'magiclink', email: consumed.email }),
      signal: AbortSignal.timeout(10000)
    });
    if (!linkRes.ok) fail(503, 'AUTH_UNAVAILABLE');
    const linkData = await linkRes.json();
    const tokenHash = linkData?.properties?.hashed_token || linkData?.hashed_token;
    if (typeof tokenHash !== 'string' || !tokenHash.length) fail(503, 'AUTH_UNAVAILABLE');

    return {
      type: 'magiclink',
      tokenHash,
      wallet: consumed.wallet
    };
  }

  fail(404, 'NOT_FOUND');
}
