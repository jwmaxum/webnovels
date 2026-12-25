import test from 'node:test';
import assert from 'node:assert/strict';
import {watcherRpc} from '../wallet-watcher/worker.mjs';
import {scanEvm} from '../wallet-watcher/evm.mjs';

import {collect,probeEthereum} from './qa06-readiness.mjs';

const eth='https://eth-mainnet.g.alchemy.com/v2/synthetic-key';
const hash='0x'+'a'.repeat(64);
const tip={hash,number:'0x7a',timestamp:'0x100'};
function endpoint(ranges,failAt){
 return async(url,{body})=>{
  assert.equal(url,eth);
  const respond=({id,method,params})=>{
   let result;
   switch(method){
    case 'eth_chainId': result='0x1';break;
    case 'eth_getBlockByNumber': result=params[0]==='finalized'?tip:{...tip,number:params[0]};break;
    case 'eth_getBalance':
    case 'eth_getTransactionCount': result='0x0';break;
    case 'eth_getCode':result='0x';break;
    case 'eth_getLogs':{
     const [{fromBlock,toBlock}]=params;
     ranges.push([Number(fromBlock),Number(toBlock)]);
     if(ranges.length===failAt)throw Error('HTTP_429');
     result=[];break;
    }
    default:assert.fail(method);
   }
   return {id,jsonrpc:'2.0',result};
  };
  const messages=JSON.parse(body);
  return Array.isArray(messages)?messages.map(respond).reverse():respond(messages);
 };
}
test('Alchemy Free ETH range pages cover each finalized block once, with no cursor advance on failure',async()=>{
 const cursor={height:100,hash},ranges=[];
 const {next,events}=await scanEvm('ETH',cursor,watcherRpc('ETH',eth,endpoint(ranges)));
 assert.deepEqual(ranges,[[101,110],[111,120],[121,121]]);
 assert.equal(next.height,121);
 assert.deepEqual(events,[]);
 const stopped=[];
 await assert.rejects(scanEvm('ETH',cursor,watcherRpc('ETH',eth,endpoint(stopped,2))),/429/);
 assert.deepEqual(stopped,[[101,110],[111,120]]);
 assert.deepEqual(cursor,{height:100,hash});
});

const env={Account_ID:'a'.repeat(32),CF_ANALYTICS_READ_TOKEN:'read-only',
 NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',SUPABASE_ACCESS_TOKEN:'db-token'};
const start=Date.parse('2026-12-25T13:08:40Z'),day=86400000;
test('Only the dedicated Ethereum chain and a recent finalized header can pass the probe',async()=>{
 const now=Number(tip.timestamp)*1000+900000;
 const read=async(url,init)=>{
  assert.equal(url,eth);
  const req=JSON.parse(init.body);
  assert.deepEqual(req.map(x=>[x.method,x.params]),[['eth_chainId',[]],['eth_getBlockByNumber',['finalized',false]]]);
  return endpoint([])(url,init);
 };
 assert.deepEqual(await probeEthereum(eth,read,now),{chain:1,height:122,ageSeconds:900});
 for(const bad of [null,eth.replace('https','http'),eth.replace('.com/','.com.invalid/'),eth+'?secret=x'])
  await assert.rejects(probeEthereum(bad,read,now),/ENDPOINT/);
 await assert.rejects(probeEthereum(eth,read,now+3600000),/HEADER/);
 await assert.rejects(probeEthereum(eth,async(...args)=>{
  const result=await read(...args);result[1].result='0x38';return result;
 },now),/HEADER/);
});
test('Two-minute lag, exact rolling and post-release windows, no empty-success fallback',async()=>{
 const windows=[];
 async function mock(url,init){
  const body=JSON.parse(init.body);
  if(url==='https://api.cloudflare.com/client/v4/graphql'){
   assert.equal(init.headers.Authorization,'Bearer read-only');
   windows.push(body.variables);
   return Response.json({data:{viewer:{accounts:[{day:[{sum:{requests:82000}}],over:[],
    all:[{dimensions:{scriptName:'webnovels-wallet-eth'},sum:{requests:27},quantiles:{cpuTimeP50:1500,cpuTimeP99:8500}}]}]}}});
  }
  assert.equal(url,'https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/database/query');
  assert.equal(init.headers.Authorization,'Bearer db-token');
  assert.equal(body.read_only,true);
  assert.match(body.query,/authoring\.crypto_watch_runs/);
  assert.doesNotMatch(body.query,/orders|ledger|auth_user|wallet_address/i);
  return Response.json([]);
 }
 const result=await collect(env,mock,start+3600000+120000);
 assert.equal(windows.length,2);
 assert.equal(Date.parse(windows[0].end)-Date.parse(windows[0].start),day);
 assert.equal(Date.parse(windows[1].end)-Date.parse(windows[1].start),3600000);
 assert.equal(result.sinceRelease.complete,false);
 assert.equal(result.rolling.networks.length,4);
 assert.ok(result.rolling.networks.every(n=>n.state==='MISSING'));
 assert.ok(result.rolling.warnings.includes('webnovels-wallet-eth'));
 assert.ok(result.rolling.warnings.includes('DAILY_REQUESTS'));
 assert.doesNotMatch(JSON.stringify(result),/read-only|db-token/);
 const later=await collect(env,mock,start+day+600000);
 assert.equal(later.sinceRelease.complete,true);
 assert.equal(Date.parse(windows[3].end),start+day);
 const custom=await collect(env,mock,start+day+600000,start+day);
 assert.equal(Date.parse(custom.sinceRelease.start),start+day);
 assert.equal(custom.sinceRelease.complete,false);
 await assert.rejects(collect(env,mock,start,NaN),/RELEASE/);
 await assert.rejects(collect(env,async()=>Response.json({errors:['invalid']}),start+day),/METRICS/);
});

test('QA-06 | scheduled ETH Worker uses only the chosen endpoint and retries an interrupted page without advancing',async t=>{
 const {default:worker}=await import('../wallet-watcher/worker.mjs');
 const settings={SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_SECRET_KEY:'synthetic',
  WATCH_NETWORK:'ETH',CRYPTO_RPC_ETH_URL:eth};
 const ranges=[],writes=[];
 let retry=false;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  if(url.startsWith(settings.SUPABASE_URL+'/rest/v1/rpc/')){
   if(url.endsWith('claim'))return Response.json({id:'test',network:'ETH',position:{height:100,hash},focused:false});
   writes.push(JSON.parse(init.body));
   return Response.json(url.endsWith('finish')?true:{applied:true});
  }
  assert.equal(init.redirect,'manual');
  assert.equal(new Headers(init.headers).has('apikey'),false);
  try{return Response.json(await endpoint(ranges,retry?null:2)(url,init));}
  catch(e){if(e.message==='HTTP_429')return new Response(null,{status:429});throw e;}
 });
 await assert.rejects(worker.scheduled({},settings));
 assert.deepEqual(writes.map(w=>w.p_outcome),['LIMIT']);
 retry=true;
 await worker.scheduled({},settings);
 assert.deepEqual(ranges,[[101,110],[111,120],[101,110],[111,120],[121,121]]);
 assert.equal(writes[1].p_next.height,121);
 assert.equal(writes[2].p_outcome,'OK');
 assert.ok(!JSON.stringify(writes).includes(eth));
});
