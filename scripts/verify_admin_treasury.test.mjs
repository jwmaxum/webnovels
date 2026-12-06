import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { adminCmsV2Api } from '../server/admin-cms-v2-api.mjs';
import { CRYPTO_PAYMENT_ASSETS } from '../server/crypto-oracle.mjs';
import { readTreasuryBalances } from '../server/treasury-balances.mjs';

const clock = () => Date.parse('2026-12-02T05:00:00Z');
const env = {
  ADMIN_CMS_V2_ENABLED: 'true', ADMIN_OPERATIONS_ENABLED: 'true', P0_API_ENABLED: 'true',
  CRYPTO_RPC_ETH_URL: 'https://eth.test/', CRYPTO_RPC_BSC_URL: 'https://bsc.test/',
  CRYPTO_RPC_AVAX_URL: 'https://avax.test/', CRYPTO_RPC_TRON_URL: 'https://tron.test/',
  CRYPTO_RPC_SOLANA_URL: 'https://solana.test/'
};
const assets = Object.values(CRYPTO_PAYMENT_ASSETS);
function fixtures(url, options, { bscWrong = false, solUnavailable = false } = {}) {
  const target = new URL(url);
  const body = JSON.parse(options.body);
  assert.equal(options.method, 'POST');
  if(options.redirect==='error')throw TypeError('Unsupported redirect mode on the deployed compatibility date');
  assert.equal(options.redirect, 'manual');
  if (target.hostname === 'tron.test') {
    if (target.pathname === '/walletsolidity/getnowblock') return Response.json({block_header:{raw_data:{number:98765}}});
    if (target.pathname === '/walletsolidity/getaccount') return Response.json({address:body.address,balance:1250000});
    assert.equal(target.pathname, '/walletsolidity/triggerconstantcontract');
    assert.equal(body.function_selector, 'balanceOf(address)');
    assert.match(body.parameter, /^0{24}[0-9a-f]{40}$/);
    return Response.json({result:{result:true},constant_result:['1'.padStart(64, '0')]});
  }
  const response = result => Response.json({jsonrpc:'2.0',result});
  const chain = {'eth.test':'0x1','bsc.test':bscWrong?'0x1':'0x38','avax.test':'0xa86a'}[target.hostname];
  switch(body.method){
    case 'eth_chainId': return response(chain);
    case 'eth_getBlockByNumber': assert.equal(body.params[0], 'finalized'); return response({number:'0x123'});
    case 'eth_getBalance': assert.equal(body.params[1], '0x123'); return response('0x0');
    case 'eth_call':
      assert.equal(body.params[1], '0x123');assert.match(body.params[0].data,/^0x70a08231[0-9a-f]{64}$/);
      return response('0x'+(10n**18n+7n).toString(16).padStart(64,'0'));
    case 'getGenesisHash': return response('5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
    case 'getBalance':
      assert.equal(body.params[1].commitment,'finalized');
      return solUnavailable?Response.json({error:{code:-1}}):response({context:{slot:345},value:999999999});
    case 'getTokenAccountsByOwner': {
      assert.equal(body.params[2].commitment,'finalized');
      const [owner,{mint}]=body.params;
      const token=amount=>({account:{data:{parsed:{info:{owner,mint,tokenAmount:{decimals:6,amount}}}}}});
      return response({context:{slot:345},value:mint===CRYPTO_PAYMENT_ASSETS.USDT_SOLANA.contractAddress?[token('1200000'),token('300001')]:[]});
    }
    default: assert.fail('Unexpected chain read method '+body.method);
  }
}

test('treasury reads every supported asset with finalized snapshots and keeps exact token quantities', async () => {
  const snapshot=await readTreasuryBalances({env,now:clock,fetchImpl:async (...args)=>fixtures(...args)});
  assert.equal(snapshot.balances.length, assets.length);
  assert.ok(snapshot.balances.every(row=>row.status==='OK'));
  const rows=Object.fromEntries(snapshot.balances.map(row=>[row.code,row]));
  assert.equal(rows.TRX_TRON.balance,'1.25');
  assert.equal(rows.USDT_TRON.balance,'0.000001');
  assert.equal(rows.SOL_SOLANA.balance,'0.999999999');
  assert.equal(rows.USDT_SOLANA.balance,'1.500001');
  assert.equal(rows.USDT_TRON.height,'98765');
  assert.equal(rows.USDC_SOLANA.balance,'0');
  assert.equal(rows.ETH_ETH.height,'291');
  assert.equal(rows.USDT_BSC.balance,'1.000000000000000007');
  assert.equal(rows.USDC_ETH.balance,'1000000000000.000007');
});

test('wrong chain and a single unavailable asset are marked unavailable, never zero',async()=>{
  const {balances}=await readTreasuryBalances({
    env,now:clock,fetchImpl:async(url,options)=>fixtures(url,options,{bscWrong:true,solUnavailable:true})
  });
  for(const row of balances.filter(row=>row.network==='BSC'||row.code==='SOL_SOLANA')){
    assert.equal(row.status,'UNAVAILABLE');assert.equal(row.balance,null);assert.equal(row.observedAt,null);
  }
  assert.ok(balances.filter(row=>row.network!=='BSC'&&row.code!=='SOL_SOLANA').every(row=>row.status==='OK'));
});

test('a redirect from a configured provider is rejected without following it',async()=>{
  const calls=[];
  const result=await readTreasuryBalances({env,now:clock,fetchImpl:async(url,options)=>{
    calls.push(new URL(url).hostname);
    if(new URL(url).hostname==='tron.test')return Response.redirect('https://untrusted.test/',302);
    return fixtures(url,options);
  }});
  assert.ok(result.balances.filter(row=>row.network==='TRON').every(row=>row.status==='UNAVAILABLE'));
  assert.ok(result.balances.filter(row=>row.network!=='TRON').every(row=>row.status==='OK'));
  assert.ok(!calls.includes('untrusted.test'));
});

test('public RPC fallback keeps verified balances while retrying only the missing assets',async()=>{
  const visited=[];
  const options={...env};delete options.CRYPTO_RPC_ETH_URL;delete options.CRYPTO_RPC_SOLANA_URL;
  const result=await readTreasuryBalances({env:options,now:clock,fetchImpl:async(url,request)=>{
    const host=new URL(url).hostname,body=JSON.parse(request.body);
    visited.push([host,body.method]);
    if(['ethereum.drpc.org','api.mainnet.solana.com'].includes(host))return new Response('',{status:429});
    if(host==='public-ethereum-mainnet.rpcnode.dev')return fixtures('https://eth.test',request);
    if(host==='solana.api.pocket.network'){
      if(body.method==='getTokenAccountsByOwner')return Response.json({error:{code:-32010}});
      return fixtures('https://solana.test',request);
    }
    if(host==='public-solana-mainnet.rpcnode.dev')return fixtures('https://solana.test',request);
    return fixtures(url,request);
  }});
  assert.ok(result.balances.every(row=>row.status==='OK'));
  const retried=visited.filter(([host])=>host==='public-solana-mainnet.rpcnode.dev').map(([,method])=>method);
  assert.deepEqual(retried,['getGenesisHash','getTokenAccountsByOwner','getTokenAccountsByOwner']);
  assert.ok(!visited.some(([host])=>host==='solana-rpc.publicnode.com'));
});

test('treasury API is a super-admin GET and ignores browser-supplied addresses by rejecting parameters',async()=>{
  let calls=0;
  const fetchImpl=async(...args)=>{calls++;return fixtures(...args);};
  const invoke=(role,query='',method='GET')=>adminCmsV2Api({
    request:new Request('https://app.test/api/v2/admin/cms/treasury-balances'+query,{method}),env,now:clock,fetchImpl,
    actor:async()=>({admin:{role,is_active:true},userId:'verified'}),
    fail:(status,code)=>{throw Object.assign(Error(code),{status});}
  });
  await assert.rejects(invoke('ADMIN'),{status:403});
  await assert.rejects(invoke('SUPER_ADMIN','?address=another'),{status:400});
  await assert.rejects(invoke('SUPER_ADMIN','','POST'),{status:405});
  assert.equal(calls,0);
  assert.equal((await invoke('SUPER_ADMIN')).balances.length, assets.length);
  const first=calls;
  await invoke('SUPER_ADMIN');
  assert.equal(calls,first);
});

class Node {
  constructor(tag){this.tag=tag;this.children=[];this._text='';this.isConnected=true;}
  append(node){this.children.push(node);}
  replaceChildren(){this.children=[];this._text='';}
  setAttribute(){}
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return [this._text,...this.children.map(node=>node.textContent)].join(' ');}
}
const descendants=node=>node.children.flatMap(child=>[child,...descendants(child)]);

test('finance shows the fourth column when quotes fail, retains last confirmed readings and stops on exit',async()=>{
  const root=new Node('div');
  let timer, balanceReads=0, clearCalls=0;
  const good={currency:'TRX',network:'TRON',status:'OK',balance:'0',observedAt:new Date(clock()).toISOString()};
  const document={createElement:tag=>new Node(tag),visibilityState:'visible'};
  const ctx={document,setTimeout:fn=>{timer=fn;return 1;},clearTimeout:()=>{clearCalls++;timer=null;},
    WebNovelsAuth:{getActor:()=>({userId:'super',admin:{role:'SUPER_ADMIN',is_active:true}}),
      api:async path=>{
        if(path.endsWith('/crypto-finance'))return {oracleStatus:{available:false}};
        if(path.endsWith('/treasury-balances'))return {balances:++balanceReads===1?[good]:[],checkedAt:good.observedAt};
        return {};
      }},
    WEBNOVELS_CONFIG:{adminCmsV2Enabled:true}};
  ctx.window=ctx;vm.createContext(ctx);
  vm.runInContext(await readFile(new URL('../public/js/admin/admin-crypto-finance.js',import.meta.url),'utf8'),ctx);
  await ctx.AdminCryptoFinance.render(root);
  assert.match(root.textContent,/관리 지갑 잔액/);
  assert.match(root.textContent,/0 TRX/);
  assert.match(root.textContent,/조회 불가/);
  const scheduled=timer;
  await scheduled();
  assert.match(root.textContent,/갱신 실패 · 마지막 확인/);
  assert.match(root.textContent,/0 TRX/);
  ctx.AdminCryptoFinance.leave();
  assert.ok(clearCalls);
  await scheduled();
  assert.equal(balanceReads,2);
  assert.equal(descendants(root).length,0);
});
