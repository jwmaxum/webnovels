// Standalone delivery check. Production uses the service bindings in wallet-watcher/alchemy.toml.
import {verifyActivity, response} from '../../wallet-watcher/alchemy.mjs';

export default {
  async fetch(request, env) {
    const result = await verifyActivity(request, env);
    if (result instanceof Response) return result;
    if (result.kind !== 'INBOUND') return response(200);
    const {chain, eventId} = result;
    if (env.DELIVERY_TEST === 'true') {
      console.info('Verified Alchemy scan hint', chain);
      return response(200);
    }
    // The optional queue consumer must coalesce duplicate hints and independently rescan the chain.
    if (!env.SCAN_HINTS) return response(503);
    try { await env.SCAN_HINTS.send({chain, eventId}); }
    catch { return response(503); }
    return response(200);
  }
};
