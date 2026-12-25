import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyRelease} from './qa03-release.mjs';
import {advance, usage, probe} from '../wallet-watcher/reliability.mjs';

const sha='a'.repeat(40);
test('QA-03 waits for this production build, tests the active public home and checks for drift',async()=>{
 let n=0,checks=0;
 const params={sha,pause:async()=>{},latest:async()=>sha,attempts:3,
   fetchImpl:async(url,opts)=>{
     assert.equal(opts.method,'GET');assert.equal(opts.credentials,'omit');
     assert.equal(opts.redirect,'error');
     if(url.includes('qa03-release'))return Response.json({sha:++n===1?'old':sha});
     return Response.json({sections:{popular:[{id:'45'}],webtoons:[]}});
   },audit:async({workId})=>{checks++;assert.equal(workId,'45');return {ok:true}}};
 assert.equal(await verifyRelease(params),'VERIFIED');
 assert.equal(checks,1);
 await assert.rejects(verifyRelease({...params,audit:async()=>({ok:false,failures:['home']})}),/DELIVERY/);
 assert.equal(await verifyRelease({...params,latest:async()=>'b'.repeat(40)}),'SUPERSEDED');
 await assert.rejects(verifyRelease({...params,fetchImpl:async()=>new Response(null,{status:404})}),/TIMEOUT/);
});
test('QA-03 monitors only fixed public paths, including the active home shape, without user data',async()=>{
 const result=await probe(async(url,init)=>{
  assert.equal(init.redirect,'manual');assert.equal(init.credentials,'omit');
  assert.equal(new URL(url).origin,'https://webnovels.uk');
  if(url.includes('/accounts/'))return Response.json({status:'ok',scope:'accounts',authorWorkspaceReady:false});
  if(url.includes('/catalog'))return Response.json({sections:{popular:[],webtoons:[]},secret:'hidden'});
  return Response.json({status:'ok'});
 });
 assert.ok(result.health>=0&&result.home>=0);
 assert.equal(result.accounts,-1);
 assert.ok(!JSON.stringify(result).includes('hidden'));
});
test('QA-03 budget uses UTC counters across the account, separate from rolling data and unrelated CPU',()=>{
 const rows=[{name:'webnovels-wallet-ops',p99:8.1,exceeded:0},{name:'song-food',p99:30,exceeded:50}];
 assert.deepEqual(usage({rows,daily:81000}),['CPU','REQUESTS']);
 assert.deepEqual(usage({rows:rows.slice(1),daily:700}),[]);
 assert.deepEqual(usage({rows:[],daily:null}),['METRICS']);
});
const start=Date.UTC(2026,11,27),ok={health:125,accounts:1100,home:1600},bad={...ok,home:-1};
test('QA-03 confirms incidents, retries using the same key, recovers once, and bounds history',()=>{
 let state;
 const step=(n,timing)=>state=advance(state,timing,[],start+n*300000);
 assert.equal(step(0,bad).pending,null);
 const incident=step(1,bad).pending;
 assert.equal(incident.kind,'ALERT');assert.deepEqual(incident.reasons,['HOME']);
 assert.equal(step(2,bad).pending.id,incident.id);
 state.notified=true;state.pending=null;
 assert.equal(step(3,bad).pending,null);
 assert.equal(step(4,ok).pending,null);
 assert.equal(step(5,ok).pending.kind,'RECOVERY');
 state.notified=false;state.pending=null;
 for(let i=6;i<110;i++)step(i,ok);
 assert.equal(state.pending,null);assert.ok(state.history.length<=24);
 assert.ok(!JSON.stringify(state).includes('hidden'));
});

import {monitor} from '../wallet-watcher/reliability.mjs';
import {publicHome,publicHomeRequest} from '../server/public-home.mjs';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';

test('QA-03 private monitor persists aggregates, sends one incident and one recovery and stays idle between ticks',async()=>{
 const hourOffset=3600000;
 let data=null,accounts=0,emails=0,writes=0,failed=true;
 const store={get:async()=>data,put:async(k,s)=>{assert.equal(k,'qa03:v1');assert.doesNotMatch(s,/hidden|@|token/i);data=JSON.parse(s);writes++;}};
 const env={QA03_MONITOR:store,RESEND_API_KEY:'hidden',OPS_ALERT_TO:'ops@example.test',CF_ACCOUNT_ID:'hidden',CF_ANALYTICS_READ_TOKEN:'hidden'};
 const keys=[];
 const request=async(url,init)=>{
  assert.equal(init.redirect,'manual');
  if(url==='https://api.resend.com/emails'){
   emails++;keys.push(init.headers['Idempotency-Key']);
   assert.deepEqual(JSON.parse(init.body).to,['ops@example.test']);
   assert.ok(!init.body.includes('hidden'));
   return Response.json({id:'ack'});
  }
  if(url==='https://api.cloudflare.com/client/v4/graphql'){
   accounts++;
   return Response.json({data:{viewer:{accounts:[{day:[{sum:{requests:244}}],
    all:[{dimensions:{scriptName:'webnovels-wallet-ops'},sum:{requests:20},quantiles:{cpuTimeP50:100,cpuTimeP99:400}}],over:[]}]}}});
  }
  assert.equal(init.headers,undefined);
  if(url.includes('catalog'))return failed?new Response('hidden',{status:503}):Response.json({sections:{popular:[],webtoons:[]}});
  return Response.json({status:'ok',scope:'accounts',authorWorkspaceReady:true});
 };
 for(const minutes of [0,1,5,10,15,20,25,30]){
  if(minutes===20)failed=false;
  await monitor(env,request,start+hourOffset+minutes*60000);
 }
 assert.equal(writes,7);
 assert.equal(emails,2);assert.notEqual(keys[0],keys[1]);assert.equal(accounts,1);
 assert.equal(data.history[0].failures,4);assert.equal(data.notified,false);
 assert.equal(data.report.daily,244);
});

test('QA-03 an overlapping anonymous home read uses one pending request, never a stale or authenticated response',async()=>{
 const config={readerDiscoveryEnabled:true,adultSelfAttestationEnabled:true};
 const window={WEBNOVELS_CONFIG:config,ReaderI18n:{locale:()=>'en'}};
 let count=0;
 runInNewContext(readFileSync(new URL('../public/js/reader/reader-catalog.js',import.meta.url),'utf8'),{window,URLSearchParams,fetch:async()=>{
  count++;return Response.json({sections:{popular:[],recommended:[],new:[],completed:[]}});
 }});
 const load=()=>window.ReaderCatalog.home(false,true);
 await Promise.all([load(),load(),load()]);assert.equal(count,1);
 await load();assert.equal(count,2);
 const old=load();
 await Promise.all([old,window.ReaderCatalog.home(false,true,true),load()]);
 assert.equal(count,4);
 window.WebNovelsAuth={getActor:()=>({userId:1}),api:async()=>{throw Error('separate');}};
 await assert.rejects(load(),/separate/);
});

test('QA-03 every edge hit checks current publication, metadata and CMS before reuse',async t=>{
 const orig=globalThis.caches;
 let saved=null,reads=0,rev='a'.repeat(32),ready=true;
 const work={id:'1',author:'A',content_type:'NOVEL',status:'PUBLISHED',title:'Visible',rating:'ALL',episode_count:1,private:'hidden'};
 globalThis.caches={open:async()=>({match:async()=>saved?.clone(),put:async(k,r)=>{saved=r;}})};
 t.after(()=>{if(orig)globalThis.caches=orig;else delete globalThis.caches;});
 const url=new URL('https://example.test/api/v2/catalog?action=home&locale=en');
 const env={P0_API_ENABLED:'true',READER_DISCOVERY_ENABLED:'true',AUTHOR_PUBLISH_ENABLED:'true',READER_SERVICE_ENABLED:'true',WEBTOON_SERVICE_ENABLED:'true',
   AUTHOR_WORKS_ENABLED:'true',AUTHOR_DRAFTS_ENABLED:'true',AUTHOR_FILES_ENABLED:'true',READER_METADATA_LOCALIZATION_ENABLED:'true'};
 const request=new Request(url);
 for(const headers of [{cookie:'a'},{authorization:'Bearer b'},{range:'bytes=1-2'}])
   assert.equal(publicHomeRequest(new Request(url,{headers}),url,env),false);
 assert.equal(publicHomeRequest(request,url,env),true);
 const call=()=>publicHome({request,url,env,base:'https://example.supabase.co',reply:Response.json,fail:(_,msg)=>{throw Error(msg);},
   db:async(name,_,{body})=>{
    if(name==='rpc/reader_catalog_translations')return {works:[],episodes:[]};
    assert.equal(name,'rpc/qa03_public_home');reads++;
    const sections={recommended:[],completed:[],popular:rev[0]==='a'?[work]:[],webtoons:[],new:[]};
    const ranking={asOf:new Date().toISOString(),minSample:5,periodDays:7,metric:'uniqueReaders'};
    return {ready,revision:rev,managed:true,display:{ready:true,home:{hero:reads===1?work:null,featured:[]}},
      catalog:body.p_revision===rev?null:{sections,ranking}};
   }});
 const a=await call();assert.equal(a.headers.get('X-Public-Cache'),'MISS');
 assert.equal((await a.json()).sections.recommended.length,1);
 assert.doesNotMatch(await saved.clone().text(),/hidden/);
 const b=await call();assert.equal(b.headers.get('X-Public-Cache'),'HIT');
 const sections=(await b.json()).sections;
 assert.equal(sections.popular.length,1);assert.equal(sections.recommended.length,0);
 rev='b'.repeat(32);
 assert.equal((await (await call()).json()).sections.popular.length,0);
 ready=false;await assert.rejects(call(),/MIGRATION_REQUIRED/);
 assert.equal(reads,4);
});
import {settlementLedgerApi} from '../server/settlement-ledger-api.mjs';

test('QA-03 only an active super admin can read bounded monitoring data, and KV failure leaves network alerts intact',async()=>{
 let reads=0;
 const env={P0_API_ENABLED:'true',SETTLEMENT_LEDGER_V2_ENABLED:'true',QA03_MONITOR:{get:async()=>{
  reads++;
  return {time:start,active:true,extra:'hidden',report:{at:start,daily:401,rows:[{name:'hidden',p99:5.3,exceeded:0}]},
   history:Array.from({length:26},()=>({time:start,checks:1,failures:1,slow:0,home:-1,accounts:43,health:14,secret:'hidden'}))};
 }}};
 const check=role=>settlementLedgerApi({request:new Request('https://example.test/api/v2/admin/settlement/reconcile?report=watch'),
  env,actor:async()=>({userId:'admin',admin:{role,is_active:true}}),fail:(_,msg)=>{throw Error(msg);},
  db:async()=>({delayed:['ETH']})});
 await assert.rejects(check('SUB_ADMIN'),/ADMIN_FORBIDDEN/);
 assert.equal(reads,0);
 const snapshot=await check('SUPER_ADMIN');
 assert.equal(snapshot.reliability.history.length,24);
 assert.equal(snapshot.reliability.peak,5.3);
 assert.equal(snapshot.reliability.history[0].home,null);
 assert.ok(!JSON.stringify(snapshot).includes('hidden'));
 env.QA03_MONITOR.get=async()=>{throw Error('hidden');};
 assert.deepEqual(await check('SUPER_ADMIN'),{delayed:['ETH'],reliability:null});
});

test('QA-03 UTC reset waits for today’s analytics and a failed mail retries at 15 minutes with the same key',async()=>{
 let data=null,analytics=0;
 const messages=[];
 const env={CF_ACCOUNT_ID:'fake',CF_ANALYTICS_READ_TOKEN:'fake',QA03_MONITOR:{
  get:async()=>data,put:async(k,s)=>{data=JSON.parse(s);}
 },RESEND_API_KEY:'fake',OPS_ALERT_TO:'ops@example.test'};
 const request=async(url,init)=>{
  if(url.endsWith('/graphql')){
   analytics++;
   assert.equal(JSON.parse(init.body).variables.today,'2026-12-27T00:00:00Z');
   return Response.json({data:{viewer:{accounts:[{day:[{sum:{requests:21}}],over:[],all:[
     {dimensions:{scriptName:'webnovels-wallet-ops'},sum:{requests:21},quantiles:{cpuTimeP50:50,cpuTimeP99:200}}
   ]}]}}});
  }
  if(url.endsWith('/emails')){
   messages.push([init.headers['Idempotency-Key'],init.body]);
   return messages.length===1?new Response(null,{status:429}):Response.json({id:'ack'});
  }
  return new Response('Unavailable',{status:503});
 };
 await monitor(env,request,start);
 assert.equal(analytics,0);
 for(const n of [1,2,3])await assert.rejects(monitor(env,request,start+n*300000),/OPS_MAIL_FAILED/);
 assert.equal(messages.length,1);
 await monitor(env,request,start+1200000);
 assert.equal(messages.length,2);
 assert.deepEqual(messages[0],messages[1]);
 assert.equal(analytics,1);
 assert.equal(data.failed,false);
 assert.equal(data.report.daily,21);
});
