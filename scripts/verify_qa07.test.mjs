import test from 'node:test';
import assert from 'node:assert/strict';
import {scanEvm} from '../wallet-watcher/evm.mjs';
import {scanTron} from '../wallet-watcher/history.mjs';
import {watcherRpc,tronHistory} from '../wallet-watcher/worker.mjs';
import {collect} from './qa06-readiness.mjs';

const hash='0x'+'1'.repeat(64),cursor={height:100,hash,nativeState:['0x0','0x0','0x']};
function quiet(network,calls,mode){
 return watcherRpc(network,network==='ETH'?'https://eth-mainnet.g.alchemy.com/v2/fixture':undefined,async(url,init)=>{
  const body=JSON.parse(init.body);
  const methods=Array.isArray(body)?body:[body];
  calls.push(methods.map(x=>x.method));
  // Avalanche's public API caps the sum of all eth_getLogs ranges in one POST.
  const span=methods.filter(m=>m.method==='eth_getLogs').reduce((n,m)=>
   n+Number(m.params[0].toBlock)-Number(m.params[0].fromBlock)+1,0);
  if(network==='AVAX_C'&&span>100)return methods.map(({id})=>({id,jsonrpc:'2.0',error:{code:-32602}}));
  const results=methods.map(({method,params,id})=>{
   let result;
   if(method==='eth_chainId')result=network==='ETH'?'0x1':'0xa86a';
   if(method==='eth_getBlockByNumber'){
    const at=params[0]==='finalized'?(network==='ETH'?127:300):Number(params[0]);
    result={number:'0x'+at.toString(16),hash,timestamp:'0x123'};
   }
   if(method==='eth_getCode')result='0x';
   if(method==='eth_getBalance'||method==='eth_getTransactionCount')result='0x0';
   if(method==='eth_getLogs'){
    result=[];
    if(mode==='outside'&&Number(params[0].fromBlock)===101)result=[{blockNumber:network==='ETH'?'0x70':'0xc9'}];
    if(mode==='error')return {jsonrpc:'2.0',id,error:{code:-32000}};
   }
   assert.notEqual(result,undefined);
   return {jsonrpc:'2.0',id,result};
  });
  if(mode==='missing'&&methods.some(x=>x.method==='eth_getLogs'))results.pop();
  return Array.isArray(body)?results.reverse():results[0];
 });
}
for(const network of ['ETH','AVAX_C'])test(network+' groups log pages with the final header and fails closed on a missing or invalid page',async()=>{
 const calls=[];
 const result=await scanEvm(network,cursor,quiet(network,calls));
 assert.deepEqual(result.events,[]);
 assert.equal(result.next.height,network==='ETH'?126:298);
 assert.equal(calls.length,network==='ETH'?3:4);
 assert.equal(calls.flat().filter(m=>m==='eth_getLogs').length,network==='ETH'?3:2);
 for(const mode of ['error','missing','outside']){
  await assert.rejects(scanEvm(network,cursor,quiet(network,[],mode)),/INVALID_RPC_BATCH|INVALID_CHAIN_RESPONSE/);
 }
});

test('TRON reads the solid header once, requests no block body, and keeps the two history passes',async()=>{
 const requests=[],now=Date.now();
 const rpc=tronHistory({CRYPTO_RPC_TRON_SOLIDITY_URL:'https://solid.example',TRONGRID_API_KEY:'fixture'},async(url,init)=>{
  requests.push(url);
  if(url.startsWith('https://solid.example')){
   assert.equal(url,'https://solid.example/walletsolidity/getblock');
   assert.equal(init.headers['TRON-PRO-API-KEY'],undefined);
   assert.deepEqual(JSON.parse(init.body),{detail:false});
   return {block_header:{raw_data:{timestamp:now}}};
  }
  assert.equal(init.headers['TRON-PRO-API-KEY'],'fixture');
  return {success:true,data:[]};
 },fn=>fn);
 const first=await scanTron({ms:now-130000,floor:now-140000},rpc);
 assert.equal(first.next.token,true);
 const second=await scanTron(first.next,rpc);
 assert.equal(second.next.ms,now-60000);
 assert.equal(requests.length,3);
 await assert.rejects(scanTron(first.next,async()=>({Error:'no block'})),/INVALID_CONFIRMED_HISTORY/);
});

test('WebNovels warnings distinguish historical recovery, other applications and actual terminations',async()=>{
 const env={Account_ID:'a'.repeat(32),CF_ANALYTICS_READ_TOKEN:'fixture',NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',SUPABASE_ACCESS_TOKEN:'db'};
 const now=Date.parse('2026-12-29T10:00:00Z');
 const runs=['ETH','TRON','AVAX_C','SOLANA'].map(stream=>({stream,runs:30,ok:30,limited:0,denied:0,streak:0,
  last_ok:new Date(now-125000).toISOString(),gap_seconds:300}));
 Object.assign(runs[0],{ok:29,limited:1});
 Object.assign(runs[1],{ok:27,denied:3,streak:3});
 const metrics=['song-food',...['eth','avax-c','history','ops'].map(n=>'webnovels-wallet-'+n)].map((scriptName,i)=>({
  dimensions:{scriptName},sum:{requests:100},quantiles:{cpuTimeP50:500,cpuTimeP99:i<=1?9000:2000}}));
 const mock=async url=>url.includes('supabase')?Response.json(runs):Response.json({data:{viewer:{accounts:[{
  day:[{sum:{requests:2000}}],all:metrics,over:[{dimensions:metrics[2].dimensions,sum:{requests:1}}]}]}}});
 const {rolling}=await collect(env,mock,now);
 assert.deepEqual(rolling.recovered,['ETH']);
 assert.deepEqual(rolling.otherWorkers,['song-food']);
 assert.deepEqual(rolling.resourceExceeded,['webnovels-wallet-avax-c']);
 assert.deepEqual(rolling.warnings.sort(),['TRON','webnovels-wallet-avax-c','webnovels-wallet-eth']);
});
