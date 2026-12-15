import test from 'node:test';
import assert from 'node:assert/strict';
import {cpuReport,songSample} from '../wallet-watcher/metrics.mjs';
import {operationsDb,pollOperations,auditReceipt} from '../wallet-watcher/operations.mjs';
import {CRYPTO_PAYMENT_ASSETS} from '../server/crypto-oracle.mjs';
import hook from '../wallet-watcher/alchemy.mjs';
import watcher from '../wallet-watcher/worker.mjs';
import {createHmac,randomUUID} from 'node:crypto';

test('CF-03 signed Solana notifications cross the private binding, with replay and failed storage protection',async t=>{
 const key=randomUUID(),link=randomUUID(),id='wh_fixture',calls=[],tasks=[],seen=new Set();
 const wallet=CRYPTO_PAYMENT_ASSETS.SOL_SOLANA.treasuryAddress;
 const env={WATCH_NETWORK:'HISTORY',WATCH_HOOK_KEY:link,SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SECRET_KEY:'fixture'};
 const pub={WATCH_HOOK_KEY:link,ALCHEMY_KEYS:JSON.stringify({SIGNING_KEY_SOLANA:key,WEBHOOK_ID_SOLANA:id}),
   SOLANA:{fetch:(url,init)=>watcher.fetch(new Request(url,init),env)}};
 let unavailable=false;
 const real=globalThis.fetch;t.after(()=>{globalThis.fetch=real;});
 globalThis.fetch=async(url,init)=>{
  const data=JSON.parse(init.body);
  calls.push(data);
  if(url.endsWith('/crypto_watch_claim'))return Response.json(null);
  if(unavailable)return new Response(null,{status:503});
  assert.equal(data.p_network,'SOLANA');
  assert.match(data.p_digest,/^[0-9a-f]{64}$/);
  const first=!seen.has(data.p_digest);seen.add(data.p_digest);
  return Response.json(first&&data.p_kind==='INBOUND');
 };
 const send=async(eventId,post=23,tail='',age=0)=>{
  const raw=JSON.stringify({webhookId:id,id:eventId,type:'ADDRESS_ACTIVITY',createdAt:new Date(Date.now()-age).toISOString(),
    event:{network:'SOLANA_MAINNET',transaction:[{transaction:[{message:[{account_keys:['other',wallet]}]}],
     meta:[{pre_balances:[120,20],post_balances:[117,post]}]}]}});
  const request=new Request('https://example.org/alchemy/solana',{method:'POST',headers:{
   'x-alchemy-signature':createHmac('sha256',key).update(raw).digest('hex')},body:raw+tail});
  const res=await hook.fetch(request,pub,{waitUntil:p=>tasks.push(p)});await Promise.all(tasks);
  return res.status;
 };
 assert.equal((await watcher.fetch(new Request('https://watch.internal/scan',{method:'POST'}),env)).status,404);
 assert.equal(await send('tamper',30,' '),401);
 assert.equal(await send('expired',30,'',1000000),403);
 assert.equal(calls.length,0);
 assert.equal(await send('out',4),200);assert.equal(calls.at(-1).p_kind,'IGNORED');
 unavailable=true;assert.equal(await send('again'),503);unavailable=false;
 assert.equal(await send('again'),200);assert.equal(await send('again'),200);
 assert.equal(calls.filter(x=>x.p_worker==='HOOK_SOLANA').length,1);
 assert.ok(!JSON.stringify(calls).includes(wallet));
});

test('CF-02 rejects redirects without forwarding database or metrics credentials on the deployed Workers compatibility date',async()=>{
 let calls=0;
 const redirect=async(url,init)=>{
  assert.equal(init.redirect,'manual');
  calls++;
  return new Response(null,{status:302,headers:{location:'https://other.example/'}});
 };
 const db=operationsDb({SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SECRET_KEY:'test'},redirect);
 await assert.rejects(db('watch_ops_tick',{p_mail:false}),/OPS_DATABASE/);
 await assert.rejects(cpuReport('account','test',redirect),/METRICS_HTTP/);
 assert.equal(calls,2);
});

test('CF-02 separates CPU limits from other errors and reports milliseconds',async()=>{
 const accounts=[{all:[{dimensions:{scriptName:'song-food'},sum:{requests:24},quantiles:{cpuTimeP50:0,cpuTimeP99:21500}},
  {dimensions:{scriptName:'unrelated'}}],over:[{dimensions:{scriptName:'song-food'},sum:{requests:2}}]}];
 const result=await cpuReport('account','test',async(url,init)=>{
  const {query,variables}=JSON.parse(init.body);
  assert.equal(Date.parse(variables.end)-Date.parse(variables.start),86400000);
  assert.match(query,/exceededResources/);assert.equal(init.redirect,'manual');
  return Response.json({data:{viewer:{accounts}}});
 });
 assert.deepEqual(result.rows,[{name:'song-food',requests:24,exceeded:2,p50:0,p99:21.5}]);
 await assert.rejects(cpuReport('account','test',async()=>Response.json({errors:[{}]})),/METRICS/);
});

test('CF-02 sample only counts measured requests in fixed groups and never retains headers or URLs',()=>{
 const sample=songSample();
 for(const [group,cpu] of [['home',0],['home',4],['home',14],['home',null],['private',7]]){
  sample.record({cpuTime:cpu,wallTime:300,logs:[{message:['sf.route.'+group]}],url:'private',outcome:cpu===14?'exceededCpu':'ok'});
 }
 assert.deepEqual(sample.report().rows,[{name:'home',requests:3,p50:4,p99:14,exceeded:1}]);
 assert.equal(sample.report().unmeasured,2);assert.ok(!JSON.stringify(sample.report()).includes('private'));
});

test('CF-02 email retries reuse one incident key, never include customer evidence and record rejection',async()=>{
 const env={OPS_ALERT_TO:'ops@example.test',RESEND_API_KEY:'test'};
 const finish=[],ids=[];
 const db=async(name,data)=>{
  if(name==='watch_ops_tick')return {ticket:'t',incident:{network:'ETH',since:'2026-12-01T00:00:00Z',id:'a'.repeat(36)},secret:'hidden'};
  assert.equal(name,'watch_ops_finish');finish.push(data);return true;
 };
 const request=async(url,init)=>{
  assert.equal(url,'https://api.resend.com/emails');assert.equal(init.redirect,'manual');
  ids.push(init.headers['Idempotency-Key']);
  assert.ok(!init.body.includes('hidden'));assert.deepEqual(JSON.parse(init.body).to,[env.OPS_ALERT_TO]);
  return ids.length===1?new Response(null,{status:429}):Response.json({id:'test'});
 };
 await assert.rejects(pollOperations(env,request,db),/OPS_MAIL_FAILED/);
 await pollOperations(env,request,db);
 assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);assert.deepEqual(finish.map(r=>r.p_sent),[false,true]);
 assert.throws(()=>operationsDb({SUPABASE_URL:'https://example.test',SUPABASE_SECRET_KEY:'fixture'}),/OPS_CONFIG/);
 await pollOperations({},()=>assert.fail('unexpected request'),async(name,body)=>{assert.equal(body.p_mail,false);return null;});
});

test('CF-02 read-only first receipt check distinguishes mismatch and upstream failure',async()=>{
 const row={asset:'ETH_ETH',sender:'0x'+'aa'.repeat(20),recipient:CRYPTO_PAYMENT_ASSETS.ETH_ETH.treasuryAddress,units:'42',hash:'0x'+'b'.repeat(64)};
 const request=async(url,init)=>{
  assert.equal(init.redirect,'manual');
  const {method}=JSON.parse(init.body);
  const replies={eth_getTransactionByHash:{from:row.sender,to:row.recipient,value:'0x2a'},
   eth_getTransactionReceipt:{blockNumber:'0x10',status:'0x1',from:row.sender},eth_blockNumber:'0x40'};
  assert.ok(Object.hasOwn(replies,method));return Response.json({result:replies[method]});
 };
 assert.equal(await auditReceipt(row,{},request),'MATCHED');
 for(const mismatch of [{units:'43'},{sender:'unknown'},{recipient:'unknown'}]){
   assert.equal(await auditReceipt({...row,...mismatch},{},request),'MISMATCH');
 }
 assert.equal(await auditReceipt(row,{},async()=>new Response(null,{status:429})),'RETRY');
});
