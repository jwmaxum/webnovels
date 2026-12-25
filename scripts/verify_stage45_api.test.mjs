import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { computeSettlementTax, formatStatementText } from '../server/settlement-tax.mjs';
import { CRYPTO_PAYMENT_ASSETS, TREASURY_WALLETS } from '../server/crypto-oracle.mjs';
import { base58Decode } from '../server/wallet-crypto.mjs';
import { tronHexToBase58 } from '../server/crypto-onchain.mjs';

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

  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, authorShareBps:6250, taxEntityType: 'INDIVIDUAL' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 1875, localTaxKrw: 187, vatKrw: 0, netPayableKrw: 60438
  });
  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, authorShareBps:6250, taxEntityType: 'CORPORATION' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 0, localTaxKrw: 0, vatKrw: 6250, netPayableKrw: 68750
  });
  assert.deepEqual(computeSettlementTax({ grossPoints: 100000, authorShareBps:6250, taxEntityType: 'FOREIGN' }), {
    grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 0,
    grossKrw: 62500, incomeTaxKrw: 12500, localTaxKrw: 1250, vatKrw: 0, netPayableKrw: 48750
  });
  assert.equal(computeSettlementTax({grossPoints:100000,taxEntityType:'INDIVIDUAL'}).grossKrw,75000);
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

const tronRecipient = await tronHexToBase58(recipient);
const tronHex = base58 => Buffer.from(base58Decode(base58)).subarray(1,21).toString('hex');
function cryptoFixture({currency='USDC', network='ETH', status='APPROVED', adminRole='SUPER_ADMIN', changes=()=>{}, stale=false}={}) {
  const contract = CRYPTO_PAYMENT_ASSETS[currency+'_'+network].contractAddress;
  const stablecoin = {currency,network,tokenContract:contract,recipient:network==='TRON'?tronRecipient:recipient,amountAtomic};
  const statement = {id:stmtId,status,payoutMethod:'CRYPTO_WALLET',payoutCurrency:currency,payoutNetwork:network,
    stablecoin:status==='ISSUED'?null:stablecoin,approvedAt:new Date(when-120000).toISOString()};
  const log = {blockNumber:'0x64',blockHash,transactionHash:hash,logIndex:'0x2',address:contract,removed:false,
    topics:[transferTopic,topicAddress(TREASURY_WALLETS.EVM),topicAddress(recipient)],data:'0x'+BigInt(amountAtomic).toString(16).padStart(64,'0')};
  const chain = {id:network==='AVAX_C'?'0xa86a':'0x1',receipt:{status:'0x1',transactionHash:hash,blockNumber:'0x64',blockHash,logs:[log]},
    block:{number:'0x64',hash:blockHash,timestamp:'0x'+(when/1000).toString(16)},finalized:{number:'0x70'}};
  if (network === 'TRON') {
    chain.genesis = {blockID:'00000000000000001ebf88508a03865c71d452e25f4d51194196a1d22b6653dc'};
    chain.solidReceipt = {id:hash.slice(2),blockNumber:100,blockTimeStamp:when,receipt:{result:'SUCCESS'},log:[
      {address:tronHex(contract),topics:[transferTopic.slice(2),tronHex(TREASURY_WALLETS.TRON).padStart(64,'0'),tronHex(tronRecipient).padStart(64,'0')],data:log.data.slice(2)}
    ]};
    chain.solidBlock = {blockID:'0000000000000064'+'ab'.repeat(24),block_header:{raw_data:{number:100,timestamp:when}},
      transactions:[{txID:hash.slice(2),ret:[{contractRet:'SUCCESS'}]}]};
  }
  changes(chain,statement);
  const writes=[], lookups=[];
  const db=makeFetch({adminRole,rpcHandler:(fn,body)=>{
    assert.equal(fn,['quote','confirm'].includes(body.p_action)?'author_wallet_income':'stage45_payout_workflow');
    if(body.p_action==='transfer-detail')return Response.json({statement});
    writes.push(body);
    return Response.json({statement:{...statement,status:body.p_action==='request'?'PAYOUT_REQUESTED':'PAID'}});
  }});
  const api=createSecureApi({now:()=>when,fetchImpl:async(url,init)=>{
    const host=new URL(url).hostname;
    if(host==='example.supabase.co')return db(url,init);
    if(host==='api.upbit.com')return Response.json([{market:'KRW-'+currency,trade_price:1450.25,trade_timestamp:when-(stale?1800000:1000)}]);
    if(host==='api.bithumb.com'||host==='api.coingecko.com')return Response.json({});
    if(network==='TRON'){
      assert.equal(host,'tron.test');
      const {pathname}=new URL(url), body=JSON.parse(init.body);
      lookups.push(pathname);
      if(pathname==='/walletsolidity/getblockbynum')return Response.json(body.num===0?chain.genesis:chain.solidBlock);
      assert.equal(pathname,'/walletsolidity/gettransactioninfobyid');
      assert.equal(body.value,hash.slice(2));
      return Response.json(chain.solidReceipt);
    }
    assert.equal(host,network==='ETH'?'rpc.test':'avax.test');
    const {method,params}=JSON.parse(init.body);
    lookups.push(method);
    const result = method==='eth_chainId'?chain.id:method==='eth_getTransactionReceipt'?chain.receipt:
      method==='eth_getBlockByNumber'?(params[0]==='finalized'?chain.finalized:chain.block):undefined;
    assert.notEqual(result,undefined);
    return Response.json({jsonrpc:'2.0',id:1,result});
  }});
  return {writes,lookups,run:(route,body)=>api(jsonReq(route,{method:'POST',body:{statementId:stmtId,...body}}),
    {...baseEnv,CRYPTO_RPC_ETH_URL:'https://rpc.test',CRYPTO_RPC_AVAX_URL:'https://avax.test',CRYPTO_RPC_TRON_URL:'https://tron.test'})};
}

test('stablecoin requests use server-sourced fresh KRW prices only for the saved currency', async()=>{
  for(const [network,currency] of [['ETH','USDC'],['ETH','USDT'],['AVAX_C','USDC'],['AVAX_C','USDT'],['TRON','USDT']]) {
    const fixture=cryptoFixture({network,currency,status:'ISSUED'});
    const res=await fixture.run(creatorStatements,{action:'quote'});
    assert.equal(res.status,200);
    assert.deepEqual(fixture.writes[0].p_data,{statementId:stmtId,quoteNetwork:network,quoteCurrency:currency,rateKrw:'1450.25',
      quotedAt:new Date(when).toISOString(),rateSource:'upbit-krw'});
    assert.deepEqual(fixture.lookups,[]);
  }
  const confirmed=cryptoFixture({status:'ISSUED'}),quoteId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  assert.equal((await confirmed.run(creatorStatements,{action:'request'})).status,409);
  assert.equal((await confirmed.run(creatorStatements,{action:'request',quoteId,rateKrw:'1'})).status,400);
  assert.equal((await confirmed.run(creatorStatements,{action:'request',quoteId})).status,200);
  assert.equal(confirmed.writes[0].p_action,'confirm');
  assert.deepEqual(confirmed.writes[0].p_data,{statementId:stmtId,quoteId});
  const unavailable=cryptoFixture({status:'ISSUED',stale:true});
  assert.equal((await (await unavailable.run(creatorStatements,{action:'quote'})).json()).error,'PRICE_ORACLE_UNAVAILABLE');
  assert.equal((await unavailable.run(creatorStatements,{action:'quote',rateKrw:'1'})).status,400);
  assert.equal(unavailable.writes.length,0);
});

test('admin records exact finalized transfer event on the selected EVM network for either stablecoin',async()=>{
  for(const [network,currency] of [['ETH','USDC'],['ETH','USDT'],['AVAX_C','USDC'],['AVAX_C','USDT']]) {
    const fixture=cryptoFixture({network,currency});
    const res=await fixture.run(adminSettlement,{action:'mark-paid',txHash:hash});
    assert.equal(res.status,200);
    assert.deepEqual(fixture.writes[0].p_data,{statementId:stmtId,payoutRef:hash,transfer:{
      network,tokenContract:CRYPTO_PAYMENT_ASSETS[currency+'_'+network].contractAddress.toLowerCase(),
      recipient,amountAtomic,blockNumber:'100',logIndex:'2'}});
    assert.equal(fixture.lookups.length,4);
  }
});

test('network-specific payout profiles, legacy Ethereum default and admin treasury list',async()=>{
  const writes=[];
  const api=createSecureApi({fetchImpl:makeFetch({adminRole:'SUPER_ADMIN',rpcHandler:(_fn,b)=>{
    writes.push(b);return Response.json(b.p_action==='list'?{statements:[]}:{profile:b.p_data});}})});
  const save=(network,currency,payoutMethod='CRYPTO_WALLET')=>api(jsonReq('/api/v2/creator/settlement/tax-profile',{method:'POST',body:{
    taxEntityType:'INDIVIDUAL',payoutMethod,payoutNetwork:network,payoutCurrency:currency,payoutWalletId:walletId
  }}),baseEnv);
  for(const [network,currency] of [[undefined,'USDC'],['AVAX_C','USDC'],['AVAX_C','USDT'],['TRON','USDT']]){
    const res=await save(network,currency);assert.equal(res.status,200);assert.equal(writes.at(-1).p_data.payoutNetwork,network??'ETH');
  }
  const count=writes.length;
  for(const [network,currency,method] of [['TRON','USDC'],['BSC','USDT'],['AVAX_C','AVAX'],['TRON','KRW','BANK'],[null,'USDT']]){
    assert.equal((await save(network,currency,method)).status,400);
  }
  assert.equal(writes.length,count);
  const list=await (await api(jsonReq(adminSettlement),baseEnv)).json();
  assert.deepEqual(list.payoutTreasuries,[{network:'ETH',address:TREASURY_WALLETS.EVM},{network:'AVAX_C',address:TREASURY_WALLETS.EVM},{network:'TRON',address:TREASURY_WALLETS.TRON}]);
  assert.deepEqual(list.payoutTreasury,list.payoutTreasuries[0]);
});

test('Avalanche excludes Ethereum receipts and a snapshot for another network',async()=>{
  for(const [changes,expected] of [
    [c=>{c.id='0x1';},'CHAIN_RPC_UNAVAILABLE'],
    [c=>{c.receipt.logs[0].address=CRYPTO_PAYMENT_ASSETS.USDC_ETH.contractAddress;},'PAYOUT_TRANSFER_MISMATCH'],
    [(_c,s)=>{s.stablecoin.network='ETH';},'PAYOUT_REISSUE_REQUIRED']
  ]){
    const fixture=cryptoFixture({network:'AVAX_C',changes});
    assert.equal((await (await fixture.run(adminSettlement,{action:'mark-paid',txHash:hash})).json()).error,expected);
    assert.equal(fixture.writes.length,0);
  }
});

test('live beta accepts only wallet payout intake while prior bank liabilities remain manageable',async()=>{
  const env={...baseEnv,FREE_BETA_ENABLED:'true',CRYPTO_COMMERCE_ENABLED:'true',WALLET_AUTH_ENABLED:'true'};
  const operations=[];
  let status='ISSUED';
  const api=createSecureApi({fetchImpl:makeFetch({rpcHandler:(name,body)=>{
    if(name==='launch_account_actor')return Response.json({userId:uid,author:{id:1,status:'APPROVED'},admin:{role:'SUPER_ADMIN',is_active:true}});
    if(name==='stage45_tax_profile')return Response.json({profile:{payoutMethod:'BANK'}});
    assert.equal(name,'stage45_payout_workflow');
    const statement={id:stmtId,payoutMethod:'BANK',status};
    if(body.p_action==='transfer-detail')return Response.json({statement});
    operations.push(body.p_action);
    return Response.json({statement});
  }})});
  const profile='/api/v2/creator/settlement/tax-profile';
  const post=(path,body)=>api(jsonReq(path,{method:'POST',body}),env);
  const set=await post(profile,{taxEntityType:'INDIVIDUAL',payoutMethod:'BANK'});
  assert.equal(set.status,409);assert.equal((await set.json()).error,'WEB3_PAYOUT_REQUIRED');
  assert.equal((await (await api(jsonReq(profile),env)).json()).profile.payoutMethod,'BANK');
  for(status of ['ISSUED','CANCELLED']){
    const attempt=await post(creatorStatements,{action:'quote',statementId:stmtId});
    assert.equal(attempt.status,409);assert.equal((await attempt.json()).error,'WEB3_PAYOUT_REQUIRED');
  }
  assert.deepEqual(operations,[]);
  status='PAYOUT_REQUESTED';
  assert.equal((await post(creatorStatements,{action:'request',statementId:stmtId})).status,409);
  assert.equal((await post(adminSettlement,{action:'approve',statementId:stmtId})).status,200);
  status='APPROVED';
  assert.equal((await post(adminSettlement,{action:'mark-paid',statementId:stmtId,payoutRef:'historic-bank-receipt'})).status,200);
  assert.deepEqual(operations,['approve','mark-paid']);
});

test('TRON USDT verifies a solid mainnet transfer with exact base58 destination and bare canonical tx ID',async()=>{
  for(const input of [hash.slice(2),hash.toUpperCase()]){
    const fixture=cryptoFixture({network:'TRON',currency:'USDT'});
    assert.equal((await fixture.run(adminSettlement,{action:'mark-paid',txHash:input})).status,200);
    assert.deepEqual(fixture.writes[0].p_data,{statementId:stmtId,payoutRef:hash.slice(2),transfer:{
      network:'TRON',tokenContract:CRYPTO_PAYMENT_ASSETS.USDT_TRON.contractAddress,recipient:tronRecipient,
      amountAtomic,blockNumber:'100',logIndex:'0'}});
  }
  const paid=cryptoFixture({network:'TRON',currency:'USDT',status:'PAID',changes:(_c,s)=>{s.payoutRef=hash.slice(2);}});
  assert.equal((await paid.run(adminSettlement,{action:'mark-paid',txHash:hash})).status,200);
  assert.equal(paid.writes.length,0);assert.equal(paid.lookups.length,0);
});

test('TRON refuses wrong genesis, missing solid receipt, failed execution, mismatches and pre-approval transfers',async()=>{
  for(const [expected,changes] of [
    ['CHAIN_RPC_UNAVAILABLE',c=>{c.genesis.blockID='0'.repeat(64);}],
    ['TX_NOT_FOUND',c=>{c.solidReceipt={};}],
    ['TX_FAILED',c=>{c.solidReceipt.receipt.result='REVERT';}],
    ['TX_FAILED',c=>{c.solidBlock.transactions[0].ret[0].contractRet='REVERT';}],
    ['TX_CONFIRMATIONS_PENDING',c=>{c.solidBlock.transactions=[];}],
    ['TX_CONFIRMATIONS_PENDING',c=>{c.solidBlock.block_header.raw_data.timestamp=when-1;}],
    ['PAYOUT_TRANSFER_MISMATCH',(_c,s)=>{s.approvedAt=new Date(when+2000).toISOString();}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.solidReceipt.log[0].address='fa'.repeat(20);}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.solidReceipt.log[0].topics[0]='0'.repeat(64);}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.solidReceipt.log[0].topics[1]='fa'.repeat(32);}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.solidReceipt.log[0].topics[2]='aa'.repeat(32);}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.solidReceipt.log[0].data='0'.repeat(63)+'1';}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.solidReceipt.log.push(c.solidReceipt.log[0]);}],
    ['PAYOUT_REISSUE_REQUIRED',(_c,s)=>{s.stablecoin.recipient=s.stablecoin.recipient.toLowerCase();}]
  ]){
    const fixture=cryptoFixture({network:'TRON',currency:'USDT',changes});
    const res=await fixture.run(adminSettlement,{action:'mark-paid',txHash:hash.slice(2)});
    assert.equal((await res.json()).error,expected);assert.equal(fixture.writes.length,0);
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
    ['PAYOUT_TRANSFER_MISMATCH',(_c,s)=>{s.approvedAt=new Date(when+1).toISOString();}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].address=recipient;}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].topics[1]=topicAddress(recipient);}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].topics[2]=topicAddress(TREASURY_WALLETS.EVM);}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].data='0x'+'0'.repeat(63)+'1';}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{c.receipt.logs[0].removed=true;}],
    ['PAYOUT_TRANSFER_MISMATCH',c=>{const log=structuredClone(c.receipt.logs[0]);log.topics[2]=topicAddress('0x'+'7'.repeat(40));log.logIndex='0x4';c.receipt.logs.push(log);}],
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

test('only active super admins can read revenue or change the global unit price',async()=>{
  const path='/api/v2/admin/settlement/reconcile';
  const calls=[];
  const client=adminRole=>createSecureApi({fetchImpl:makeFetch({adminRole,rpcHandler:(name,body)=>{
    calls.push({name,body});return Response.json({points:120});
  }})});
  const api=client('SUPER_ADMIN'),sub=client('SUB_ADMIN');
  const change=points=>jsonReq(path,{method:'POST',body:{action:'set-rate',points,revision:'1'}});
  assert.equal((await sub(change(120),baseEnv)).status,403);
  assert.equal((await sub(jsonReq(path+'?report=rate'),baseEnv)).status,403);
  assert.equal((await api(change(0),baseEnv)).status,400);
  assert.equal((await api(jsonReq(path+'?report=dashboard&from=bad'),baseEnv)).status,400);
  assert.equal(calls.length,0);
  assert.equal((await api(change(120),baseEnv)).status,200);
  assert.deepEqual(calls.pop(),{name:'admin_episode_rate',body:{p_admin:uid,p_points:120,p_revision:'1'}});
  assert.equal((await api(jsonReq(path+'?report=dashboard&from=2026-01&to=2026-03'),baseEnv)).status,200);
  assert.equal(calls.pop().name,'admin_commerce_audit');
  let reads=0;
  const item={requests:22,exceeded:0,p50:0.8,p99:3.4,source:'hidden'};
  const watchEnv={...baseEnv,QA03_MONITOR:{get:async key=>{
    assert.equal(key,'qa03:v1');reads++;
    return {time:Date.now(),history:[],comparison:{cut:1000,end:3000,rows:[{name:'webnovels-wallet-eth',before:item,after:item}]}};
  }}};
  const watchResponse=await api(jsonReq(path+'?report=watch'),watchEnv);
  assert.equal(watchResponse.status,200);
  const responseText=await watchResponse.text();
  assert.match(responseText,/webnovels-wallet-eth/);
  assert.doesNotMatch(responseText,/hidden/);
  assert.equal(calls.pop().name,'admin_watch_alerts');
  assert.equal((await sub(jsonReq(path+'?report=watch'),watchEnv)).status,403);
  assert.equal(reads,1);
});
test('QA-02 compact reconciliation exposes counts only, fails closed and never writes',async()=>{
  const path='/api/v2/admin/settlement/reconcile?report=stability';
  const calls=[];
  const snapshot={
    firstDeposit:{status:'MATCHED',orderId:'internal'},third:{status:'MISMATCH'},
    spend:{orphanDebits:2,authors:[{status:'MISMATCH',author:'internal'},{status:'ESTIMATED'}]},
    statements:[{check:'PROOF',tx:'internal'},{check:'MATCH'},{check:'WAIT'},{check:'MANUAL'}]
  };
  const client=adminRole=>createSecureApi({fetchImpl:makeFetch({adminRole,rpcHandler:(name,body)=>{
    calls.push({name,body});return Response.json(snapshot);
  }})});
  const api=client('SUPER_ADMIN');
  assert.equal((await client('SUB_ADMIN')(jsonReq(path),baseEnv)).status,403);
  assert.equal((await api(jsonReq(path+'&from=2020-02'),baseEnv)).status,400);
  assert.equal(calls.length,0);
  const response=await api(jsonReq(path),baseEnv);
  assert.equal(response.status,200);
  const report=await response.json();
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'admin_commerce_audit');
  assert.deepEqual(calls[0].body,{p_admin:uid,p_from:report.from,p_to:report.to});
  assert.match(report.to,/^\d{4}-\d{2}$/);
  assert.ok(Number.isFinite(Date.parse(report.checkedAt)));
  const {checkedAt,from,to,...summary}=report;
  assert.deepEqual(summary,{first:'MATCHED',third:'MISMATCH',orphanDebits:2,allocations:1,proofs:1});
  snapshot.spend.orphanDebits=null;
  assert.equal((await api(jsonReq(path),baseEnv)).status,503);
});
