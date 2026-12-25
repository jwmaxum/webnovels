import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import watcher,{runWatcher} from '../wallet-watcher/worker.mjs';

const base={SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SECRET_KEY:'fixture'};
const state=['0xa','0x0','0x'];
const hash='0x'+'a'.repeat(64);
const start={height:100,hash,blockTimeMs:100000,nativeState:state};
for(const network of ['ETH','AVAX_C'])test(network+' quiet window batches read-only calls, accepts shuffled responses and validates the cursor',async t=>{
 const calls=[],writes=[];
 let mode='normal';
 t.mock.method(globalThis,'fetch',async(url,init)=>{
   const data=JSON.parse(init.body);
   if(url.startsWith(base.SUPABASE_URL)){
     if(url.endsWith('claim'))return Response.json({id:'fixture',network,position:start,focused:false});
     writes.push(data);
     return Response.json(url.endsWith('finish')?true:{applied:true});
   }
   assert.equal(init.headers.apikey,undefined);
   calls.push(data);
   const answer=({method,params,id})=>{
     let result;
     if(method==='eth_chainId')result=network==='ETH'?'0x1':'0xa86a';
     if(method==='eth_getBlockByNumber'){
       const n=params[0]==='finalized'?115:Number(params[0]);
       result={number:'0x'+n.toString(16),timestamp:'0x100',hash:mode==='fork'&&n===100?'0x'+'f'.repeat(64):hash};
     }
     if(method==='eth_getLogs')result=[];
     if(method==='eth_getBalance')result=state[0];
     if(method==='eth_getTransactionCount')result=state[1];
     if(method==='eth_getCode')result=state[2];
     return {jsonrpc:'2.0',id,result};
   };
   if(!Array.isArray(data))return Response.json(answer(data));
   if(mode==='unsupported')return new Response(null,{status:400});
   if(mode==='limit')return new Response(null,{status:429,headers:{'retry-after':'185'}});
   const results=data.map(answer).reverse();
   if(mode==='broken')results[0].id=results[1].id;
   return Response.json(results);
 });
 const tick=()=>watcher.scheduled({}, {...base,WATCH_NETWORK:network,CRYPTO_RPC_ETH_URL:'https://node.example',CRYPTO_RPC_AVAX_URL:'https://node.example'});
 await tick();
 assert.ok(calls.length<=4,'quiet scan should use at most four RPC requests, got '+calls.length);
 assert.equal(writes[0].p_next.height,network==='ETH'?114:113);
 assert.equal(writes[1].p_outcome,'OK');
 for(mode of ['broken','fork','limit']){
   writes.length=calls.length=0;
   await assert.rejects(tick());
   assert.equal(writes.length,1);
   assert.notEqual(writes[0].p_outcome,'OK');
   if(mode==='limit'){
     assert.equal(writes[0].p_retry_seconds,185);
     assert.ok(calls.length<=2);
   }
 }
 mode='unsupported';writes.length=calls.length=0;
 await tick();
 assert.equal(writes.at(-1).p_outcome,'OK');
 assert.equal(calls.filter(Array.isArray).length,1);
});

test('idle history saves one final checkpoint, failed pages resume without advancing past an error',async()=>{
 const commits=[];
 let stop=false;
 const tick=()=>runWatcher({network:'SOLANA',position:{ms:1},focused:false,db:async(name,args)=>{
    assert.equal(name,'crypto_watch_cursor');commits.push(args);return {applied:true};
 },scan:async c=>{
    if(stop && c.i===1)throw Error('HTTP_429');
    return {events:[],next:c.i===2?{ms:2}:{...c,i:(c.i||0)+1,end:2},caughtUp:c.i===2};
 }});
 await tick();
 assert.equal(commits.length,1);assert.deepEqual(commits[0].p_next,{ms:2});
 stop=true;commits.length=0;
 await assert.rejects(tick(),/429/);
 assert.equal(commits.length,1);assert.equal(commits[0].p_next.i,1);assert.equal(commits[0].p_next.ms,1);
});

test('a lost commit after credit replays the same receipt without a second award',async()=>{
 const receipts=new Set(),durable=[];
 let balance=0,fail=true;
 const tick=()=>runWatcher({network:'TRON',position:{ms:1},focused:false,scan:async()=>({
   events:[{hash:'fixture',asset:'TRX_TRON'}],next:{ms:2},caughtUp:true
 }),db:async(name,args)=>{
   if(name==='crypto_watch_observe'){
     const key=args.p_event.hash;
     if(receipts.has(key))return {status:'DUPLICATE'};
     receipts.add(key);balance+=10000;return {status:'CREDITED'};
   }
   if(fail)throw Error('DB');
   durable.push(args.p_next);return {applied:true};
 }});
 await assert.rejects(tick(),/DB/);
 assert.equal(durable.length,0);fail=false;
 await tick();assert.equal(balance,10000);assert.deepEqual(durable,[{ms:2}]);
});

import {shard,awaitChecks} from './qa04-build.mjs';
test('release shards are disjoint and together run every release script once',async()=>{
 const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url)));
 const tests=[0,1,2,3].flatMap(shard);
 assert.equal(new Set(tests).size,tests.length);
 assert.ok(tests.includes('test:qa04'));
 assert.deepEqual(tests.map(x=>'npm run '+x).sort(),pkg.scripts['test:release'].split(' && ').sort());
 assert.throws(()=>shard(4));
 const workflow=await readFile(new URL('../.github/workflows/ci.yml',import.meta.url),'utf8');
 assert.match(workflow,/shard: \[0, 1, 2, 3\]/);
 assert.match(workflow,/build-and-test:\s+needs: \[release, native-settlement-recovery\]/);
});
test('Pages requires an exact trusted main push and a successful build, handles delays and skips obsolete builds',async()=>{
 const sha='a'.repeat(40),repo={full_name:'jwmaxum/webnovels'};
 const run={id:41,head_sha:sha,head_branch:'main',event:'push',repository:repo,head_repository:repo};
 const gate={name:'build-and-test',run_id:41,head_sha:sha,status:'completed',conclusion:'success'};
 let calls=0,latest=sha;
 const opts={pause:async()=>{},attempts:4,fetchImpl:async(url,init)=>{
   assert.equal(init.headers.Authorization,undefined);
   assert.equal(init.redirect,'error');
   if(url.endsWith('commits/main'))return Response.json({sha:latest});
   if(url.includes('runs?'))return Response.json({workflow_runs:[run]});
   assert.ok(url.includes('runs/41/jobs'));
   if(!calls++)return new Response(null,{status:502});
   return Response.json({jobs:[gate]});
 }};
 await awaitChecks(sha,opts);assert.equal(calls,2);
 latest='b'.repeat(40);await assert.rejects(awaitChecks(sha,opts),/SUPERSEDED/);latest=sha;
 for(const value of ['failure','skipped','cancelled']){
   gate.conclusion=value;
   await assert.rejects(awaitChecks(sha,opts),/CI_REJECTED/);
 }
 gate.conclusion='success';gate.head_sha='c'.repeat(40);await assert.rejects(awaitChecks(sha,opts),/CI_TIMEOUT/);
 gate.head_sha=sha;run.event='pull_request';await assert.rejects(awaitChecks(sha,opts),/CI_TIMEOUT/);
 await assert.rejects(awaitChecks('wrong',opts),/INVALID_REVISION/);
});
