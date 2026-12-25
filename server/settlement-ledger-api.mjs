// Cloudflare-compatible Web API for Stage 45: Crypto/KRW settlement ledger,
// OP-16 retroactive reconciliation, automated tax statements, and bank/wallet payouts.
// Zero node:* imports.
import {publicComparison} from '../wallet-watcher/comparison.mjs';
import { fetchKstCryptoQuotes } from './crypto-oracle.mjs';
import { normalizePayoutHash, payoutAsset, payoutTreasuries, verifySettlementTransfer } from './settlement-transfer.mjs';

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

async function readReliability(store){
 if(!store)return null;
 try{
  const state=await store.get('qa03:v1','json');
  if(!state||!Number.isSafeInteger(state.time)||!Array.isArray(state.history))return null;
  const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
  const times=r=>({health:count(r.health),accounts:count(r.accounts),home:count(r.home)});
  const report=state.report;
  return {at:state.time,active:!!state.active,failed:!!(state.failed||state.quota?.failed),
   lastMail:Math.max(count(state.lastMail)||0,count(state.quota?.lastMail)||0),
   comparison:publicComparison(state.comparison),
   daily:count(report?.daily),measured:count(report?.at),
   peak:report?.rows?.length?Math.max(...report.rows.map(r=>Number.isFinite(r.p99)?r.p99:0)):null,
   exceeded:report?.rows?.some(r=>r.exceeded>0)===true,
   history:state.history.slice(-24).map(row=>({time:count(row.time),checks:count(row.checks),
    failures:count(row.failures),slow:count(row.slow),...times(row)}))};
 }catch{return null;}
}

// Limit the operations homepage to counts. It must not receive author names,
// destinations, transaction hashes or reader order IDs from the detailed report.
async function stabilitySummary(db, userId, now, fail) {
  const checked = new Date(now());
  const kst = new Date(checked.getTime() + 9 * 3600000);
  const to = kst.toISOString().slice(0,7);
  const from = new Date(Date.UTC(kst.getUTCFullYear(),kst.getUTCMonth()-1,1)).toISOString().slice(0,7);
  const report = unwrapRpc(await db('rpc/admin_commerce_audit',{},{
    method:'POST',body:{p_admin:userId,p_from:from,p_to:to}
  }),fail);
  const first=report.firstDeposit?.status, third=report.third?.status;
  const {authors,orphanDebits}=report.spend||{};
  if (!['WAITING','OBSERVED','MATCHED','MISMATCH'].includes(first) ||
      !['WAITING','MATCHED','MISMATCH'].includes(third) ||
      !Number.isSafeInteger(orphanDebits) || orphanDebits<0 ||
      !Array.isArray(authors) || !Array.isArray(report.statements) ||
      authors.some(row=>!['MATCHED','ESTIMATED','MISMATCH'].includes(row?.status)) ||
      report.statements.some(row=>!['MATCH','MANUAL','WAIT','LEDGER','QUOTE','PROOF'].includes(row?.check))) {
    fail(503,'RECONCILIATION_INCOMPLETE');
  }
  return {checkedAt:checked.toISOString(),from,to,first,third,orphanDebits,
    allocations:authors.filter(row=>row.status==='MISMATCH').length,
    proofs:report.statements.filter(row=>['LEDGER','QUOTE','PROOF'].includes(row.check)).length};
}

export async function settlementLedgerApi({ request, env, actor, db, readBody, fail, fetchImpl = fetch, now = () => Date.now() }) {
  if (!settlementLedgerV2Enabled(env)) {
    fail(503, 'SETTLEMENT_LEDGER_V2_NOT_ACTIVATED');
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const workflow = async (userId, action, data) => unwrapRpc(await db('rpc/stage45_payout_workflow', {}, {
    method:'POST', body:{p_user:userId,p_action:action,p_data:data}
  }), fail);
  const detail = async (userId, statementId) => {
    const {statement} = await workflow(userId, 'transfer-detail', {statementId});
    if (statement?.id !== statementId.toLowerCase() || !['BANK','CRYPTO_WALLET'].includes(statement.payoutMethod)) fail(503,'DATABASE_UNAVAILABLE');
    return statement;
  };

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
      if (Object.keys(body).some(k => !['taxEntityType', 'payoutMethod', 'payoutCurrency', 'payoutWalletId','payoutNetwork'].includes(k))) {
        fail(400, 'INVALID_TAX_PROFILE');
      }
      const pData = {
        taxEntityType: String(body.taxEntityType || ''),
        payoutMethod: String(body.payoutMethod || ''),
        ...(body.payoutCurrency != null ? { payoutCurrency: String(body.payoutCurrency) } : {}),
        ...(body.payoutWalletId != null ? { payoutWalletId: String(body.payoutWalletId) } : {})
      };
      if (pData.payoutMethod === 'CRYPTO_WALLET') {
        pData.payoutNetwork = body.payoutNetwork === undefined ? 'ETH' : body.payoutNetwork;
        if (!payoutAsset(pData.payoutNetwork,pData.payoutCurrency) || !UUID_RE.test(pData.payoutWalletId)) fail(400,'INVALID_TAX_PROFILE');
      } else {
        if (body.payoutNetwork != null || pData.payoutMethod !== 'BANK') fail(400,'INVALID_TAX_PROFILE');
        fail(409,'WEB3_PAYOUT_REQUIRED');
      }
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

    const income=async(action,data)=>unwrapRpc(await db('rpc/author_wallet_income',{},{
      method:'POST',body:{p_user:who.userId,p_action:action,p_data:data}
    }),fail);
    if (method === 'GET') {
      if(url.searchParams.has('periodYm')){
        const periodYm=url.searchParams.get('periodYm');
        if(!PERIOD_RE.test(periodYm))fail(400,'INVALID_STATEMENT_PERIOD');
        return income('income',{periodYm});
      }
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

      if (['quote','request','cancel'].includes(action)) {
        if (typeof body.statementId !== 'string' || !UUID_RE.test(body.statementId)) {
          fail(400, 'INVALID_PAYOUT_STATE');
        }
        if(action==='request'){
          if(Object.keys(body).some(k=>!['action','statementId','quoteId'].includes(k)))fail(400,'INVALID_PAYOUT_STATE');
          if(!UUID_RE.test(body.quoteId||''))fail(409,'QUOTE_REQUIRED');
          return income('confirm',{statementId:body.statementId,quoteId:body.quoteId});
        }
        if (Object.keys(body).some(key => !['action','statementId'].includes(key))) fail(400,'INVALID_PAYOUT_STATE');
        const pData = {statementId:body.statementId};
        if (action === 'quote') {
          const statement = await detail(who.userId, body.statementId);
          if (statement.payoutMethod === 'BANK' && !['PAYOUT_REQUESTED','APPROVED','PAID'].includes(statement.status)) {
            fail(409,'WEB3_PAYOUT_REQUIRED');
          }
          if (statement.payoutMethod === 'CRYPTO_WALLET' && ['ISSUED','CANCELLED'].includes(statement.status)) {
            const currency = statement.payoutCurrency;
            const network = statement.payoutNetwork ?? 'ETH';
            if (!payoutAsset(network,currency)) fail(409,'PAYOUT_REISSUE_REQUIRED');
            const quote = await fetchKstCryptoQuotes({env, fetchImpl, now, allowPartial:true, maxAgeMs:300000})
              .catch(() => fail(503,'PRICE_ORACLE_UNAVAILABLE'));
            if (!Number.isFinite(quote.prices[currency]) || quote.prices[currency] <= 0) fail(503,'PRICE_ORACLE_UNAVAILABLE');
            Object.assign(pData,{quoteNetwork:network,quoteCurrency:currency,rateKrw:String(quote.prices[currency]),quotedAt:quote.quotedAt,rateSource:quote.sources[currency]});
          }
        }
        return action==='quote'?income('quote',pData):workflow(who.userId, action, pData);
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
      const params=url.searchParams;
      if(params.has('report')){
        const report=params.get('report');
        const keys=report==='dashboard'?['report','from','to']:['report'];
        if([...params.keys()].some(k=>!keys.includes(k)||params.getAll(k).length!==1))fail(400,'INVALID_QUERY');
        if(report==='stability')return stabilitySummary(db,who.userId,now,fail);
        if(report==='watch'){
          const [watch,reliability]=await Promise.all([
            db('rpc/admin_watch_alerts',{},{method:'POST',body:{p_admin:who.userId}}),
            readReliability(env.QA03_MONITOR)
          ]);
          return {...unwrapRpc(watch,fail),reliability};
        }
        if(report==='rate')return unwrapRpc(await db('rpc/admin_episode_rate',{},{
          method:'POST',body:{p_admin:who.userId,p_points:null,p_revision:null}
        }),fail);
        const from=params.get('from'),to=params.get('to');
        if(report!=='dashboard'||!PERIOD_RE.test(from)||!PERIOD_RE.test(to)||from>to)fail(400,'INVALID_PERIOD');
        return {...unwrapRpc(await db('rpc/admin_commerce_audit',{},{
          method:'POST',body:{p_admin:who.userId,p_from:from,p_to:to}
        }),fail),payoutTreasuries};
      }
      const authorId = url.searchParams.get('authorId');
      if (authorId != null && authorId !== '' && !BIGINT_RE.test(authorId)) {
        fail(400, 'INVALID_ID');
      }
      const res = await db('rpc/stage45_payout_workflow', {}, {
        method: 'POST',
        body: { p_user: who.userId, p_action: 'list', p_data: authorId ? { authorId } : {} }
      });
      return {...unwrapRpc(res,fail),payoutTreasury:payoutTreasuries[0],payoutTreasuries,
        payoutContracts:payoutTreasuries.flatMap(({network})=>['USDC','USDT'].flatMap(currency=>{
          const asset=payoutAsset(network,currency);
          return asset?[{network,currency,contract:asset.contractAddress}]:[];
        }))};
    }

    if (method === 'POST') {
      const body = await readBody(request);
      const action = body.action;

      if(action==='schedule-rate'||action==='cancel-rate'){
        const cancel=action==='cancel-rate';
        if(typeof body.revision!=='string'||!BIGINT_RE.test(body.revision)||
           Object.keys(body).some(k=>!(cancel?['action','revision']:['action','revision','points','at']).includes(k))||
           (!cancel&&(!Number.isInteger(body.points)||body.points<1||body.points>10000||
            typeof body.at!=='string'||!Number.isFinite(Date.parse(body.at))||new Date(body.at).toISOString()!==body.at)))fail(400,'INVALID_PRICE');
        return unwrapRpc(await db('rpc/admin_rate_plan',{},{
          method:'POST',body:{p_admin:who.userId,p_points:cancel?null:body.points,p_revision:body.revision,p_at:cancel?null:body.at,p_cancel:cancel}
        }),fail);
      }
      if(action==='set-rate'){
        if(Object.keys(body).some(k=>!['action','points','revision'].includes(k))||
           !Number.isInteger(body.points)||body.points<1||body.points>10000||
           typeof body.revision!=='string'||!BIGINT_RE.test(body.revision))fail(400,'INVALID_PRICE');
        return unwrapRpc(await db('rpc/admin_episode_rate',{},{
          method:'POST',body:{p_admin:who.userId,p_points:body.points,p_revision:body.revision}
        }),fail);
      }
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
        const pData = {statementId:body.statementId};
        if (action === 'mark-paid') {
          if (Object.keys(body).some(key=>!['action','statementId','payoutRef','txHash'].includes(key))) fail(400,'INVALID_PAYOUT_TRANSFER');
          const statement = await detail(who.userId,body.statementId);
          if (statement.payoutMethod === 'CRYPTO_WALLET') {
            const network = statement.payoutNetwork ?? 'ETH';
            pData.payoutRef = normalizePayoutHash(network,body.txHash);
            if (body.payoutRef != null || !pData.payoutRef) fail(400,'INVALID_TX_HASH');
            if (statement.status === 'PAID' && statement.stablecoin && statement.payoutRef === pData.payoutRef) return {statement};
            if (statement.status !== 'APPROVED') fail(409,'INVALID_PAYOUT_STATE');
            pData.transfer = await verifySettlementTransfer({statement,txHash:pData.payoutRef,env,fetchImpl,fail});
          } else {
            if (body.txHash != null || typeof body.payoutRef !== 'string') fail(400,'INVALID_PAYOUT_TRANSFER');
            pData.payoutRef = body.payoutRef;
          }
        }
        return workflow(who.userId,action,pData);
      }

      fail(400, 'INVALID_RECONCILIATION');
    }
    fail(405, 'METHOD_NOT_ALLOWED');
  }

  fail(404, 'NOT_FOUND');
}
