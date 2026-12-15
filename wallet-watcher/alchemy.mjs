import {TREASURY_WALLETS, CRYPTO_PAYMENT_ASSETS} from '../server/crypto-oracle.mjs';

const routes = new Map([
  ['/alchemy/eth', ['ETH', ['ETH_MAINNET']]],
  ['/alchemy/avax', ['AVAX_C', ['AVAX_MAINNET', 'AVALANCHE_MAINNET']]],
  ['/alchemy/solana', ['SOLANA', ['SOLANA_MAINNET', 'SOL_MAINNET']]]
]);
const maxBytes = 256 * 1024;
const text = new TextEncoder();
export const response = status => new Response(null, {status, headers: {'Cache-Control':'no-store'}});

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

// The Solana Address Activity envelope contains arrays of transaction, message and meta records.
// A positive native balance delta is only a reason to rescan. The finalized scan decides attribution.
function solanaIncreases(tx) {
  const message = tx?.transaction?.[0]?.message?.[0];
  const meta = tx?.meta?.[0];
  if (!meta || meta.err || tx.is_vote || !Array.isArray(message?.account_keys)) return false;
  const keys = message.account_keys.concat(meta.loaded_writable_addresses || [], meta.loaded_readonly_addresses || []);
  const i = keys.indexOf(TREASURY_WALLETS.SOLANA);
  const before = meta.pre_balances?.[i], after = meta.post_balances?.[i];
  return i >= 0 && Number.isSafeInteger(before) && before >= 0 && Number.isSafeInteger(after) && after > before;
}

export async function verifyActivity(request, credentials) {
  const route = routes.get(new URL(request.url).pathname);
  if (!route) return response(404);
  if (request.method !== 'POST') return response(405);
  const [chain, networks] = route;
  const key = credentials['SIGNING_KEY_' + chain];
  const id = credentials['WEBHOOK_ID_' + chain];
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

  const sol = chain === 'SOLANA';
  const items = sol ? payload.event.transaction : payload.event.activity;
  if (!Array.isArray(items)) return response(400);
  const incoming = items.some(sol ? solanaIncreases : item => inbound(item, chain));
  const kind = incoming ? 'INBOUND' : payload.id.startsWith('whevt_cf03_probe_') ? 'PROBE' : 'IGNORED';
  return {chain, eventId:payload.id, kind};
}

export default {
  async fetch(request, env, ctx) {
    let credentials;
    try { credentials = JSON.parse(env.ALCHEMY_KEYS); } catch { return response(503); }
    if (!credentials || !env.WATCH_HOOK_KEY) return response(503);
    try {
      const verified = await verifyActivity(request, credentials);
      if (verified instanceof Response) return verified;
      const {chain, eventId, kind} = verified;
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(eventId))),
        x => x.toString(16).padStart(2,'0')).join('');
      const service = env[chain];
      // Never forward original headers, query strings, sender addresses, amounts or event bodies.
      const call = (action, data) => service.fetch('https://watch.internal/' + action, {
        method:'POST', redirect:'manual', headers:{'X-Watch-Key':env.WATCH_HOOK_KEY}, body:JSON.stringify(data)
      });
      const recording = call('signal', {chain, digest, kind});
      ctx.waitUntil(recording.then(() => undefined, () => undefined));
      const receipt = await recording;
      if (receipt.status === 202) {
        // Retain the hint even if this immediate attempt fails. The scheduled path owns recovery.
        ctx.waitUntil(call('scan', {chain}).then(r => { if (!r.ok) throw Error('SCAN_DEFERRED'); }));
      } else if (receipt.status !== 204) return response(503);
      return response(200);
    } catch { return response(503); }
  }
};
