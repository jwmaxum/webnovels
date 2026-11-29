// Cloudflare-compatible Web API for Stage 45: Crypto/KRW settlement ledger,
// OP-16 retroactive reconciliation, automated tax statements, and bank/wallet payouts.
// Zero node:* imports.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const BIGINT_RE = /^[1-9]\d{0,18}$/;

export function settlementLedgerV2Enabled(env) {
  return env?.SETTLEMENT_LEDGER_V2_ENABLED === 'true' && env?.P0_API_ENABLED === 'true';
}

function unwrapRpc(res, fail) {
  if (!res || typeof res !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  if (res.error) fail([400, 401, 403, 404, 409, 503].includes(res.status) ? res.status : 400, res.error);
  return res;
}

export async function settlementLedgerApi({ request, env, actor, db, readBody, fail }) {
  if (!settlementLedgerV2Enabled(env)) {
    fail(503, 'SETTLEMENT_LEDGER_V2_NOT_ACTIVATED');
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method !== 'GET' && method !== 'HEAD') {
    if (request.headers.get('origin') !== url.origin) {
      fail(403, 'ORIGIN_REQUIRED');
    }
  }

  if (path === '/api/v2/creator/settlement/tax-profile') {
    const who = await actor(true);
    if (who.author?.status !== 'APPROVED') fail(403, 'AUTHOR_REQUIRED');

    if (method === 'GET') {
      const res = await db('rpc/stage45_tax_profile', {}, {
        method: 'POST',
        body: { p_user: who.userId, p_action: 'get', p_data: {} }
      });
      return unwrapRpc(res, fail);
    }

    if (method === 'POST') {
      const body = await readBody(request);
      if (Object.keys(body).some(k => !['taxEntityType', 'payoutMethod', 'payoutCurrency', 'payoutWalletId'].includes(k))) {
        fail(400, 'INVALID_TAX_PROFILE');
      }
      const pData = {
        taxEntityType: String(body.taxEntityType || ''),
        payoutMethod: String(body.payoutMethod || ''),
        ...(body.payoutCurrency != null ? { payoutCurrency: String(body.payoutCurrency) } : {}),
        ...(body.payoutWalletId != null ? { payoutWalletId: String(body.payoutWalletId) } : {})
      };
      const res = await db('rpc/stage45_tax_profile', {}, {
        method: 'POST',
        body: { p_user: who.userId, p_action: 'set', p_data: pData }
      });
      return unwrapRpc(res, fail);
    }
    fail(405, 'METHOD_NOT_ALLOWED');
  }

  if (path === '/api/v2/creator/settlement/statements') {
    const who = await actor(true);
    if (who.author?.status !== 'APPROVED') fail(403, 'AUTHOR_REQUIRED');

    if (method === 'GET') {
      const res = await db('rpc/stage45_payout_workflow', {}, {
        method: 'POST',
        body: { p_user: who.userId, p_action: 'list', p_data: {} }
      });
      return unwrapRpc(res, fail);
    }

    if (method === 'POST') {
      const body = await readBody(request);
      const action = body.action;
      if (action === 'generate') {
        const idemKey = request.headers.get('idempotency-key') || body.idempotencyKey || '';
        if (!UUID_RE.test(String(idemKey))) fail(400, 'INVALID_IDEMPOTENCY_KEY');
        if (typeof body.periodYm !== 'string' || !PERIOD_RE.test(body.periodYm)) {
          fail(400, 'INVALID_STATEMENT_PERIOD');
        }
        const res = await db('rpc/stage45_generate_statement', {}, {
          method: 'POST',
          body: { p_user: who.userId, p_period_ym: body.periodYm, p_key: String(idemKey) }
        });
        return unwrapRpc(res, fail);
      }

      if (action === 'request' || action === 'cancel') {
        if (typeof body.statementId !== 'string' || !UUID_RE.test(body.statementId)) {
          fail(400, 'INVALID_PAYOUT_STATE');
        }
        const res = await db('rpc/stage45_payout_workflow', {}, {
          method: 'POST',
          body: { p_user: who.userId, p_action: action, p_data: { statementId: body.statementId } }
        });
        return unwrapRpc(res, fail);
      }
      fail(400, 'INVALID_PAYOUT_STATE');
    }
    fail(405, 'METHOD_NOT_ALLOWED');
  }

  if (path === '/api/v2/admin/settlement/reconcile') {
    const who = await actor(true);
    if (who.admin?.role !== 'SUPER_ADMIN' || who.admin?.is_active !== true) {
      fail(403, 'ADMIN_FORBIDDEN');
    }

    if (method === 'GET') {
      const authorId = url.searchParams.get('authorId');
      if (authorId != null && authorId !== '' && !BIGINT_RE.test(authorId)) {
        fail(400, 'INVALID_ID');
      }
      const res = await db('rpc/stage45_payout_workflow', {}, {
        method: 'POST',
        body: { p_user: who.userId, p_action: 'list', p_data: authorId ? { authorId } : {} }
      });
      return unwrapRpc(res, fail);
    }

    if (method === 'POST') {
      const body = await readBody(request);
      const action = body.action;

      if (action === 'reconcile') {
        const idemKey = request.headers.get('idempotency-key') || body.idempotencyKey || '';
        if (!UUID_RE.test(String(idemKey))) fail(400, 'INVALID_IDEMPOTENCY_KEY');
        const res = await db('rpc/stage45_reconcile_ledger', {}, {
          method: 'POST',
          body: {
            p_user: who.userId,
            p_data: {
              authorId: String(body.authorId || ''),
              periodYm: String(body.periodYm || ''),
              sourceLedger: String(body.sourceLedger || 'CRYPTO_ENTITLEMENTS'),
              expectedPoints: Number(body.expectedPoints ?? 0),
              recordedPoints: Number(body.recordedPoints ?? 0),
              deltaKrw: Number(body.deltaKrw ?? 0),
              reasonRef: String(body.reasonRef || ''),
              idempotencyKey: String(idemKey)
            }
          }
        });
        return unwrapRpc(res, fail);
      }

      if (action === 'generate') {
        const idemKey = request.headers.get('idempotency-key') || body.idempotencyKey || '';
        if (!UUID_RE.test(String(idemKey))) fail(400, 'INVALID_IDEMPOTENCY_KEY');
        if (typeof body.periodYm !== 'string' || !PERIOD_RE.test(body.periodYm) || !BIGINT_RE.test(String(body.authorId || ''))) {
          fail(400, 'INVALID_STATEMENT_PERIOD');
        }
        const res = await db('rpc/stage45_generate_statement', {}, {
          method: 'POST',
          body: {
            p_user: who.userId,
            p_period_ym: body.periodYm,
            p_key: String(idemKey),
            p_author_id: String(body.authorId)
          }
        });
        return unwrapRpc(res, fail);
      }

      if (action === 'approve' || action === 'mark-paid' || action === 'cancel') {
        if (typeof body.statementId !== 'string' || !UUID_RE.test(body.statementId)) {
          fail(400, 'INVALID_PAYOUT_STATE');
        }
        const pData = {
          statementId: body.statementId,
          ...(action === 'mark-paid' && body.payoutRef != null ? { payoutRef: String(body.payoutRef) } : {})
        };
        const res = await db('rpc/stage45_payout_workflow', {}, {
          method: 'POST',
          body: { p_user: who.userId, p_action: action, p_data: pData }
        });
        return unwrapRpc(res, fail);
      }

      fail(400, 'INVALID_RECONCILIATION');
    }
    fail(405, 'METHOD_NOT_ALLOWED');
  }

  fail(404, 'NOT_FOUND');
}
