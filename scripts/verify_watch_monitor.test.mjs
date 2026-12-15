import test from 'node:test';
import assert from 'node:assert/strict';
import {cpuReport,songSample} from '../wallet-watcher/metrics.mjs';
import {operationsDb,pollOperations,auditReceipt} from '../wallet-watcher/operations.mjs';
import {CRYPTO_PAYMENT_ASSETS} from '../server/crypto-oracle.mjs';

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
