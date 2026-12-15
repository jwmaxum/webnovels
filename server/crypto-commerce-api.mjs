import { CRYPTO_CHECKOUT_ASSETS, CRYPTO_PAYMENT_ASSETS, CRYPTO_TOPUP_TIERS, computeCryptoUnits, fetchKstCryptoQuotes } from './crypto-oracle.mjs';
import { verifyOnchainDeposit } from './crypto-onchain.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIER_MAP = new Map(CRYPTO_TOPUP_TIERS.map(t => [t.code, t]));

export function cryptoCommerceEnabled(env = {}) {
  return env?.CRYPTO_COMMERCE_ENABLED === 'true' && env?.P0_API_ENABLED === 'true';
}

function unwrapRpc(result, fail) {
  if (result?.error) fail([400, 401, 403, 404, 409, 429, 503].includes(result.status) ? result.status : 503, result.error);
  if (!result || typeof result !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  return result;
}

function assertAllowedKeys(body, allowed, fail) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_REQUEST');
  if (Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'FIELD_NOT_ALLOWED');
}

export async function cryptoCommerceApi({ request, env, actor, db, readBody, fail, fetchImpl = fetch, now = () => Date.now() }) {
  if (!cryptoCommerceEnabled(env)) fail(503, 'CRYPTO_COMMERCE_NOT_ACTIVATED');
  const url = new URL(request.url);
  if ([...url.searchParams.keys()].length) fail(400, 'INVALID_QUERY');
  const path = url.pathname;
  const rpc = async (name, body) => unwrapRpc(await db('rpc/' + name, {}, { method: 'POST', body }), fail);
  const currentQuotes = async () => {
    try { return await fetchKstCryptoQuotes({ fetchImpl, env, now, allowPartial: true }); }
    catch { fail(503, 'PRICE_ORACLE_UNAVAILABLE'); }
  };

  if (path === '/api/v2/crypto/quotes') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    return currentQuotes();
  }

  if (path === '/api/v2/crypto/summary') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    const who = await actor();
    const summary = await rpc('crypto_member_summary', { p_user: who.userId });
    return { ...summary, serverTime: now() };
  }

  if (path === '/api/v2/crypto/observations') {
    const who = await actor();
    if (!who.admin?.is_active || who.admin.role !== 'SUPER_ADMIN') fail(403, 'ADMIN_REQUIRED');
    if (request.method === 'GET') return rpc('crypto_watch_review', { p_admin: who.userId, p_data: {} });
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['observationId', 'orderId', 'decision', 'note'], fail);
    if (!UUID_RE.test(body.observationId) || !['APPROVE','REJECT'].includes(body.decision)
      || (body.decision === 'APPROVE' && !UUID_RE.test(body.orderId))
      || typeof body.note !== 'string' || body.note.trim().length < 3 || body.note.trim().length > 500) fail(400, 'INVALID_FIELD');
    return rpc('crypto_watch_review', { p_admin: who.userId, p_data: body });
  }

  if (path === '/api/v2/admin/crypto/unmatched') {
    const who = await actor();
    if (!who.admin?.is_active) fail(403, 'ADMIN_REQUIRED');
    if (request.method === 'GET') {
      return rpc('admin_crypto_unmatched', { p_admin: who.userId, p_action: 'list', p_data: {} });
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['unmatchedId', 'decision', 'note'], fail);
    if (typeof body.unmatchedId !== 'string' || !UUID_RE.test(body.unmatchedId)
      || !['APPROVE', 'REJECT'].includes(body.decision)
      || typeof body.note !== 'string' || body.note.trim().length < 3 || body.note.trim().length > 500) {
      fail(400, 'INVALID_FIELD');
    }
    return rpc('admin_crypto_unmatched', {
      p_admin: who.userId,
      p_action: 'resolve',
      p_data: { unmatchedId: body.unmatchedId, decision: body.decision, note: body.note.trim() }
    });
  }

  if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
  if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
  const who = await actor();
  const body = await readBody(request);

  if (path === '/api/v2/crypto/orders') {
    assertAllowedKeys(body, ['tierCode', 'assetCode'], fail);
    const tier = TIER_MAP.get(body.tierCode);
    if (!tier || typeof body.assetCode !== 'string' || !Object.hasOwn(CRYPTO_PAYMENT_ASSETS, body.assetCode)) fail(400, 'INVALID_CRYPTO_ORDER');
    if (!Object.hasOwn(CRYPTO_CHECKOUT_ASSETS, body.assetCode)) fail(409, 'CRYPTO_ASSET_DISABLED');
    const asset = CRYPTO_CHECKOUT_ASSETS[body.assetCode];
    const quotes = await currentQuotes();
    const krwPrice = quotes.prices[asset.currency];
    if (!krwPrice) fail(503, 'PRICE_ORACLE_UNAVAILABLE');
    const { unitsStr, amountDecimal } = computeCryptoUnits(tier.krwAmount, krwPrice, asset.decimals);
    const result = await rpc('crypto_create_order', {
      p_user: who.userId,
      p_data: {
        tierCode: tier.code,
        krwAmount: tier.krwAmount,
        basePoints: tier.basePoints,
        bonusPoints: tier.bonusPoints,
        totalPoints: tier.totalPoints,
        assetCode: asset.code,
        currency: asset.currency,
        chain: asset.chain,
        network: asset.network,
        treasuryAddress: asset.treasuryAddress,
        quotedKrwPrice: krwPrice,
        quotedAt: quotes.quotedAt,
        quotedAtKst: quotes.quotedAtKst,
        priceSource: quotes.sources[asset.currency] || 'kst-oracle',
        expectedUnits: unitsStr,
        expectedAmountDecimal: amountDecimal,
        decimals: asset.decimals
      }
    });
    return { ...result, serverTime: now() };
  }

  if (path === '/api/v2/crypto/orders/verify') {
    assertAllowedKeys(body, ['orderId', 'txHash'], fail);
    if (typeof body.orderId !== 'string' || !UUID_RE.test(body.orderId)
      || typeof body.txHash !== 'string' || body.txHash.trim().length < 16 || body.txHash.trim().length > 160) {
      fail(400, 'INVALID_DEPOSIT_VERIFICATION');
    }
    const summary = await rpc('crypto_member_summary', { p_user: who.userId });
    const order = (summary.recentOrders || []).find(o => o.id === body.orderId);
    if (!order) fail(404, 'ORDER_NOT_FOUND');
    if (Date.parse(order.createdAt) >= Date.parse(summary.watchStartedAt?.[order.network])) {
      fail(409, 'AUTOMATIC_TRACKING_ACTIVE');
    }
    const asset = CRYPTO_PAYMENT_ASSETS[order.assetCode];
    if (!asset) fail(400, 'INVALID_CRYPTO_ASSET');

    const verifiedTx = await verifyOnchainDeposit({ asset, txHash: body.txHash.trim(), fetchImpl, env });
    return rpc('crypto_verify_deposit', {
      p_user: who.userId,
      p_data: {
        orderId: order.id,
        txHash: verifiedTx.txHash,
        fromAddress: verifiedTx.fromAddress,
        toAddress: verifiedTx.toAddress,
        receivedUnits: verifiedTx.receivedUnits,
        confirmations: verifiedTx.confirmations
      }
    });
  }

  fail(404, 'NOT_FOUND');
}
