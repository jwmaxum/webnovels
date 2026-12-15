// Standalone delivery test. No RPC keys, database access or permission to issue points.
import {TREASURY_WALLETS, CRYPTO_PAYMENT_ASSETS} from '../../server/crypto-oracle.mjs';

const routes = new Map([
  ['/alchemy/eth', ['ETH', ['ETH_MAINNET']]],
  ['/alchemy/avax', ['AVAX_C', ['AVAX_MAINNET', 'AVALANCHE_MAINNET']]],
  ['/alchemy/solana', ['SOLANA', ['SOLANA_MAINNET', 'SOL_MAINNET']]]
]);
const maxBytes = 256 * 1024;
const text = new TextEncoder();
const response = status => new Response(null, {status, headers: {'Cache-Control':'no-store'}});

async function readBody(request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxBytes) return null;
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return new Blob(parts).arrayBuffer();
}

function inbound(item, chain) {
  const to = TREASURY_WALLETS.EVM.toLowerCase();
  if (typeof item?.toAddress !== 'string' || item.toAddress.toLowerCase() !== to ||
      typeof item.fromAddress !== 'string' || !/^0x[0-9a-f]{40}$/i.test(item.fromAddress) ||
      item.fromAddress.toLowerCase() === to || /^0x0{40}$/i.test(item.fromAddress) ||
      item.log?.removed || !/^0x[0-9a-f]{64}$/i.test(item.hash)) return false;
  if (item.category === 'external') return !item.rawContract?.address && !item.log;
  if (!['token', 'erc20'].includes(item.category) || item.erc721TokenId != null || item.erc1155Metadata != null) return false;
  const contract = item.rawContract?.address;
  return typeof contract === 'string' && Object.values(CRYPTO_PAYMENT_ASSETS).some(asset =>
    asset.network === chain && asset.contractAddress?.toLowerCase() === contract.toLowerCase());
}

export default {
  async fetch(request, env) {
    const route = routes.get(new URL(request.url).pathname);
    if (!route) return response(404);
    if (request.method !== 'POST') return response(405);
    const [chain, networks] = route;
    const key = env['SIGNING_KEY_' + chain];
    const id = env['WEBHOOK_ID_' + chain];
    if (!key || !id) return response(503);
    const signature = request.headers.get('x-alchemy-signature') || '';
    if (!/^[a-f0-9]{64}$/i.test(signature)) return response(401);
    const raw = await readBody(request);
    if (!raw) return response(413);
    const hmac = await crypto.subtle.importKey('raw', text.encode(key), {name:'HMAC', hash:'SHA-256'}, false, ['verify']);
    const bytes = Uint8Array.from(signature.match(/../g), pair => parseInt(pair, 16));
    if (!await crypto.subtle.verify('HMAC', hmac, bytes, raw)) return response(401);
    let payload;
    try { payload = JSON.parse(new TextDecoder().decode(raw)); }
    catch { return response(400); }
    if (payload?.webhookId !== id || payload.type !== 'ADDRESS_ACTIVITY' ||
        !networks.includes(payload.event?.network) || typeof payload.createdAt !== 'string' ||
        typeof payload.id !== 'string' || !/^[\w-]{1,128}$/.test(payload.id)) return response(403);
    const age = Date.now() - Date.parse(payload.createdAt);
    if (!Number.isFinite(age) || age > 15 * 60_000 || age < -60_000) return response(403);

    // Solana payloads are not EVM logs. Only the finalized native transfer scan decides direction.
    if (chain !== 'SOLANA') {
      if (!Array.isArray(payload.event.activity)) return response(400);
      if (!payload.event.activity.some(item => inbound(item, chain))) return response(200);
    }
    if (env.DELIVERY_TEST === 'true') {
      console.info('Verified Alchemy scan hint', chain);
      return response(200);
    }
    // The optional queue consumer must coalesce duplicate hints and independently rescan the chain.
    if (!env.SCAN_HINTS) return response(503);
    try { await env.SCAN_HINTS.send({chain, eventId:payload.id}); }
    catch { return response(503); }
    return response(200);
  }
};
