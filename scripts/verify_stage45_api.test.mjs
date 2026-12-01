import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { computeSettlementTax, formatStatementText } from '../server/settlement-tax.mjs';
import { CRYPTO_PAYMENT_ASSETS, TREASURY_WALLETS } from '../server/crypto-oracle.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const stmtId = '22222222-2222-4222-8222-222222222222';
const walletId = '33333333-3333-4333-8333-333333333333';

const baseEnv = {
  P0_API_ENABLED: 'true',
  SETTLEMENT_LEDGER_V2_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

function makeFetch({ isAuthor = true, adminRole = null, rpcHandler } = {}) {
  return async (url, init) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/rest/v1/p0_migration_status') {
      return Response.json([{ version: 'p0-20260921', phase: 'locked' }]);
    }
    if (parsed.pathname === '/auth/v1/user') {
      return Response.json({ id: uid, email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: false });
    }
    if (parsed.pathname === '/rest/v1/readers') {
      return Response.json([{ id: 1, auth_user_id: uid, username: 'u1', nickname: '회원', status: 'ACTIVE' }]);
    }
    if (parsed.pathname === '/rest/v1/authors') {
      return Response.json(isAuthor ? [{ id: 1, auth_user_id: uid, username: 'a1', pen_name: '필명', status: 'APPROVED' }] : []);
    }
    if (parsed.pathname === '/rest/v1/admin_users') {
      return Response.json(adminRole ? [{ id: uid, auth_user_id: uid, username: 'adm', nickname: '관리자', role: adminRole, is_active: true }] : []);
    }
    if (parsed.pathname.startsWith('/rest/v1/rpc/')) {
      const body = init?.body ? JSON.parse(init.body) : {};
      return rpcHandler(parsed.pathname.replace('/rest/v1/rpc/', ''), body);
    }
    return Response.json({ error: 'UNEXPECTED_' + parsed.pathname }, { status: 500 });
  };
}

const jsonReq = (path, { method = 'GET', origin = 'https://app.test', auth = true, idemKey, body } = {}) => new Request(
  'https://app.test' + path,
  {
    method,
    headers: {
      ...(auth ? { Authorization: 'Bearer h.p.s' } : {}),
      ...(idemKey ? { 'Idempotency-Key': idemKey } : {}),
      ...(method === 'POST' ? { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  }
);

test('settlement-tax.mjs and settlement-ledger-api.mjs have zero node:* imports and match tax rules', async () => {
  for (const file of ['../server/settlement-tax.mjs', '../server/settlement-ledger-api.mjs']) {
    const src = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.equal(/from\s+['"]node:/.test(src), false);
  }

  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, taxEntityType: 'INDIVIDUAL' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 1875, localTaxKrw: 187, vatKrw: 0, netPayableKrw: 60438
  });
  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, taxEntityType: 'CORPORATION' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 0, localTaxKrw: 0, vatKrw: 6250, netPayableKrw: 68750
  });
  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, taxEntityType: 'FOREIGN' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 12500, localTaxKrw: 1250, vatKrw: 0, netPayableKrw: 48750
  });
  assert.match(formatStatementText({ id: stmtId, periodYm: '2026-11', netPayableKrw: 60438 }), /60,438 KRW/);
});

test('public-config exposes settlementLedgerV2Enabled strictly when flags are true and endpoints fail closed when off', async () => {
  for (const missing of ['SETTLEMENT_LEDGER_V2_ENABLED', 'P0_API_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    const ctx = { window: {} };
    vm.runInNewContext(await res.text(), ctx);
    assert.equal(ctx.window.WEBNOVELS_CONFIG.settlementLedgerV2Enabled, missing === null);
  }

  const api = createSecureApi({ fetchImpl: makeFetch({ adminRole: 'SUPER_ADMIN', rpcHandler: () => Response.json({}) }) });
  const envOff = { ...baseEnv, SETTLEMENT_LEDGER_V2_ENABLED: 'false' };
  for (const req of [
    jsonReq('/api/v2/creator/settlement/tax-profile'),
    jsonReq('/api/v2/creator/settlement/statements'),
    jsonReq('/api/v2/admin/settlement/reconcile')
  ]) {
    const res = await api(req, envOff);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'SETTLEMENT_LEDGER_V2_NOT_ACTIVATED');
  }
});

test('creator settlement routes validate author role, Origin, periodYm, and UUID Idempotency-Key', async () => {
  const calls = [];
  const api = createSecureApi({
    fetchImpl: makeFetch({
      isAuthor: true,
      rpcHandler: (fn, body) => {
        calls.push({ fn, body });
        if (fn === 'stage45_tax_profile') return Response.json({ profile: { taxEntityType: 'INDIVIDUAL', payoutMethod: 'CRYPTO_WALLET', payoutCurrency: 'USDT', payoutWalletId: walletId } });
        if (fn === 'stage45_generate_statement') return Response.json({ statement: { id: stmtId, periodYm: body.p_period_ym, status: 'ISSUED', netPayableKrw: 60438 }, frozen: false });
        return Response.json({ statements: [], reconciliations: [] });
      }
    })
  });

  // Missing Origin rejected on POST
  const noOrigin = await api(
    jsonReq('/api/v2/creator/settlement/tax-profile', { method: 'POST', origin: '', body: { taxEntityType: 'INDIVIDUAL', payoutMethod: 'BANK' } }),
    baseEnv
  );
  assert.equal(noOrigin.status, 403);
  assert.equal((await noOrigin.json()).error, 'ORIGIN_REQUIRED');

  // Generate without UUID Idempotency-Key rejected
  const noKey = await api(
    jsonReq('/api/v2/creator/settlement/statements', { method: 'POST', body: { action: 'generate', periodYm: '2026-11' } }),
    baseEnv
  );
  assert.equal(noKey.status, 400);
  assert.equal((await noKey.json()).error, 'INVALID_IDEMPOTENCY_KEY');

  // Valid tax-profile POST & statement generate POST
  const saveProf = await api(
    jsonReq('/api/v2/creator/settlement/tax-profile', { method: 'POST', body: { taxEntityType: 'INDIVIDUAL', payoutMethod: 'CRYPTO_WALLET', payoutCurrency: 'USDT', payoutWalletId: walletId } }),
    baseEnv
  );
  assert.equal(saveProf.status, 200);
  assert.equal((await saveProf.json()).profile.payoutCurrency, 'USDT');

  const genRes = await api(
    jsonReq('/api/v2/creator/settlement/statements', { method: 'POST', idemKey: crypto.randomUUID(), body: { action: 'generate', periodYm: '2026-11' } }),
    baseEnv
  );
  assert.equal(genRes.status, 200);
  assert.equal((await genRes.json()).statement.netPayableKrw, 60438);
});

test('admin reconcile route restricts access to active SUPER_ADMIN and forwards reconcile/approve/mark-paid', async () => {
  const calls = [];
  const subAdminApi = createSecureApi({ fetchImpl: makeFetch({ isAuthor: false, adminRole: 'SUB_ADMIN', rpcHandler: () => Response.json({}) }) });
  const superAdminApi = createSecureApi({
    fetchImpl: makeFetch({
      isAuthor: false,
      adminRole: 'SUPER_ADMIN',
      rpcHandler: (fn, body) => {
        calls.push({ fn, body });
        if (fn === 'stage45_reconcile_ledger') return Response.json({ reconciliation: { id: stmtId, deltaKrw: 10000 }, replayed: false });
        return Response.json({ statement: { id: stmtId, payoutMethod:'BANK', status: body.p_action === 'mark-paid' ? 'PAID' : 'APPROVED' } });
      }
    })
  });

  const subDenied = await subAdminApi(jsonReq('/api/v2/admin/settlement/reconcile'), baseEnv);
  assert.equal(subDenied.status, 403);
  assert.equal((await subDenied.json()).error, 'ADMIN_FORBIDDEN');

  const recRes = await superAdminApi(
    jsonReq('/api/v2/admin/settlement/reconcile', {
      method: 'POST',
      idemKey: crypto.randomUUID(),
      body: { action: 'reconcile', authorId: '1', periodYm: '2026-11', sourceLedger: 'CRYPTO_ENTITLEMENTS', expectedPoints: 116000, recordedPoints: 100000, deltaKrw: 10000, reasonRef: 'OP16-AUDIT' }
    }),
    baseEnv
  );
  assert.equal(recRes.status, 200);
  assert.equal(calls[0].fn, 'stage45_reconcile_ledger');

  const paidRes = await superAdminApi(
    jsonReq('/api/v2/admin/settlement/reconcile', { method: 'POST', body: { action: 'mark-paid', statementId: stmtId, payoutRef: 'TX-HASH-01' } }),
    baseEnv
  );
  assert.equal(paidRes.status, 200);
  assert.equal((await paidRes.json()).statement.status, 'PAID');
});

const creatorStatements = '/api/v2/creator/settlement/statements';
const adminSettlement = '/api/v2/admin/settlement/reconcile';
const when = Date.parse('2026-12-01T04:00:00Z');
const hash = '0x' + 'ab'.repeat(32);
const blockHash = '0x' + 'cd'.repeat(32);
const recipient = '0x' + '12'.repeat(20);
const amountAtomic = '45454545';
const topicAddress = a => '0x' + a.toLowerCase().slice(2).padStart(64,'0');
const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

function cryptoFixture({currency='USDC', status='APPROVED', adminRole='SUPER_ADMIN', changes=()=>{}, stale=false}={}) {
  const contract = CRYPTO_PAYMENT_ASSETS[currency+'_ETH'].contractAddress;
  const stablecoin = {currency,network:'ETH',tokenContract:contract,recipient,amountAtomic};
  const statement = {id:stmtId,status,payoutMethod:'CRYPTO_WALLET',payoutCurrency:currency,
    stablecoin:status==='ISSUED'?null:stablecoin,approvedAt:new Date(when-120000).toISOString()};
  const log = {blockNumber:'0x64',blockHash,transactionHash:hash,logIndex:'0x2',address:contract,removed:false,
    topics:[transferTopic,topicAddress(TREASURY_WALLETS.EVM),topicAddress(recipient)],data:'0x'+BigInt(amountAtomic).toString(16).padStart(64,'0')};
  const chain = {id:'0x1',receipt:{status:'0x1',transactionHash:hash,blockNumber:'0x64',blockHash,logs:[log]},
    block:{number:'0x64',hash:blockHash,timestamp:'0x'+(when/1000).toString(16)},finalized:{number:'0x70'}};
  changes(chain,statement);
  const writes=[], lookups=[];
  const db=makeFetch({adminRole,rpcHandler:(fn,body)=>{
    assert.equal(fn,'stage45_payout_workflow');
    if(body.p_action==='transfer-detail')return Response.json({statement});
    writes.push(body);
    return Response.json({statement:{...statement,status:body.p_action==='request'?'PAYOUT_REQUESTED':'PAID'}});
  }});
  const api=createSecureApi({now:()=>when,fetchImpl:async(url,init)=>{
    const host=new URL(url).hostname;
    if(host==='example.supabase.co')return db(url,init);
    if(host==='api.upbit.com')return Response.json([{market:'KRW-'+currency,trade_price:1450.25,trade_timestamp:when-(stale?1800000:1000)}]);
    if(host==='api.bithumb.com'||host==='api.coingecko.com')return Response.json({});
    assert.equal(host,'rpc.test');
    const {method,params}=JSON.parse(init.body);
    lookups.push(method);
    const result = method==='eth_chainId'?chain.id:method==='eth_getTransactionReceipt'?chain.receipt:
      method==='eth_getBlockByNumber'?(params[0]==='finalized'?chain.finalized:chain.block):undefined;
    assert.notEqual(result,undefined);
    return Response.json({jsonrpc:'2.0',id:1,result});
  }});
  return {writes,lookups,run:(route,body)=>api(jsonReq(route,{method:'POST',body:{statementId:stmtId,...body}}),
    {...baseEnv,CRYPTO_RPC_ETH_URL:'https://rpc.test'})};
}

test('stablecoin requests use server-sourced fresh KRW prices only for the saved currency', async()=>{
  for(const currency of ['USDC','USDT']) {
    const fixture=cryptoFixture({currency,status:'ISSUED'});
    const res=await fixture.run(creatorStatements,{action:'request'});
    assert.equal(res.status,200);
    assert.deepEqual(fixture.writes[0].p_data,{statementId:stmtId,quoteCurrency:currency,rateKrw:'1450.25',
      quotedAt:new Date(when).toISOString(),rateSource:'upbit-krw'});
    assert.deepEqual(fixture.lookups,[]);
  }
  const unavailable=cryptoFixture({status:'ISSUED',stale:true});
  assert.equal((await (await unavailable.run(creatorStatements,{action:'request'})).json()).error,'PRICE_ORACLE_UNAVAILABLE');
  assert.equal((await unavailable.run(creatorStatements,{action:'request',rateKrw:'1'})).status,400);
  assert.equal(unavailable.writes.length,0);
});

test('admin records exact finalized transfer event from the treasury, for either stablecoin',async()=>{
  for(const currency of ['USDC','USDT']) {
    const fixture=cryptoFixture({currency});
    const res=await fixture.run(adminSettlement,{action:'mark-paid',txHash:hash});
    assert.equal(res.status,200);
    assert.deepEqual(fixture.writes[0].p_data,{statementId:stmtId,payoutRef:hash,transfer:{
      network:'ETH',tokenContract:CRYPTO_PAYMENT_ASSETS[currency+'_ETH'].contractAddress.toLowerCase(),
      recipient,amountAtomic,blockNumber:'100',logIndex:'2'}});
    assert.equal(fixture.lookups.length,4);
  }
});

test('unverified, mismatched or pre-approval transfers keep the approved statement unpaid',async()=>{
  const cases=[
    ['CHAIN_RPC_UNAVAILABLE',c=>{c.id='0x38';}],
    ['TX_FAILED',c=>{c.receipt.status='0x0';}],
    ['TX_NOT_FOUND',c=>{c.receipt=null;}],
    ['TX_CONFIRMATIONS_PENDING',c=>{c.finalized.number='0x62';}],
    ['TX_CONFIRMATIONS_PENDING',c=>{c.block.hash=hash;}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.block.timestamp='0x1';}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].address=recipient;}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].topics[1]=topicAddress(recipient);}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].topics[2]=topicAddress(TREASURY_WALLETS.EVM);}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].data='0x'+'0'.repeat(63)+'1';}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].removed=true;}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs.push({...c.receipt.logs[0],logIndex:'0x3'});}],
    ['PAYOUT_REISSUE_REQUIRED',(_c,s)=>{s.stablecoin=null;}]
  ];
  for(const [expected,changes] of cases) {
    const fixture=cryptoFixture({changes});
    const res=await fixture.run(adminSettlement,{action:'mark-paid',txHash:hash});
    assert.equal((await res.json()).error,expected);
    assert.equal(fixture.writes.length,0);
  }
});

test('payout verification requires authorized admin, approved snapshot and server evidence',async()=>{
  const body={action:'mark-paid',txHash:hash};
  const limited=cryptoFixture({adminRole:'SUB_ADMIN'});
  assert.equal((await limited.run(adminSettlement,body)).status,403);
  const premature=cryptoFixture({status:'PAYOUT_REQUESTED'});
  assert.equal((await premature.run(adminSettlement,body)).status,409);
  const clientProof=cryptoFixture();
  assert.equal((await clientProof.run(adminSettlement,{...body,transfer:{amountAtomic:'9'}})).status,400);
  assert.equal((await clientProof.run(adminSettlement,{action:'mark-paid',payoutRef:hash})).status,400);
  const paid=cryptoFixture({status:'PAID',changes:(_c,s)=>{s.payoutRef=hash;}});
  assert.equal((await paid.run(adminSettlement,body)).status,200);
  assert.equal((await paid.run(adminSettlement,{...body,txHash:blockHash})).status,409);
  for(const fixture of [limited,premature,clientProof,paid])assert.deepEqual([fixture.writes.length,fixture.lookups.length],[0,0]);
});
