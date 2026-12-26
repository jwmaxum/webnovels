import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {comparison,publicComparison} from '../wallet-watcher/comparison.mjs';
import {monitor} from '../wallet-watcher/reliability.mjs';
import {watcherRpc,tronHistory} from '../wallet-watcher/worker.mjs';

const day=86400000,cut=Date.parse('2026-12-25T12:43:00Z');
const env={CF_ACCOUNT_ID:'fixture',CF_ANALYTICS_READ_TOKEN:'private',QA05_COMPARE_FROM:new Date(cut).toISOString()};
const metric=(name,cpu)=>({dimensions:{scriptName:name},sum:{requests:120},quantiles:{cpuTimeP50:1000,cpuTimeP99:cpu}});
const samples=cpu=>Response.json({data:{viewer:{accounts:[{day:[],over:[],all:[
 metric('webnovels-wallet-eth',cpu),metric('webnovels-wallet-history',cpu),
 metric('webnovels-wallet-avax-c',cpu),metric('song-food',90000)]}]}}});
test('CPU windows share one boundary, expose only matching workers and freeze after 24 hours',async()=>{
 const spans=[];
 const read=async(url,init)=>{
   assert.equal(url,'https://api.cloudflare.com/client/v4/graphql');
   assert.equal(init.redirect,'manual');
   const {start,end}=JSON.parse(init.body).variables;
   spans.push([Date.parse(start),Date.parse(end)]);
   return samples(Date.parse(end)===cut?13000:8000);
 };
 const half=await comparison(env,null,read,cut+day/2+120000);
 assert.deepEqual(spans,[[cut-day,cut],[cut,cut+day/2]]);
 assert.equal(half.complete,false);
 assert.equal(half.rows.length,3);
 assert.equal(half.rows[0].before.requests,120);assert.equal(half.rows[0].after.p99,8);
 assert.ok(!JSON.stringify(half).includes('song-food'));
 const failed=await comparison(env,half,async()=>{throw Error('no data');},cut+day+120000);
 assert.equal(failed.complete,false);assert.equal(failed.end,half.end);assert.ok(failed.unavailable);
 const full=await comparison(env,failed,read,cut+day+600000);
 assert.deepEqual(spans.at(-1),[cut,cut+day]);assert.equal(full.complete,true);
 assert.equal(full.rows[0].before.p99,13);
 assert.equal(full.rows[0].after.p99,8);
 assert.deepEqual(await comparison(env,full,read,cut+day*2),full);
 assert.equal(spans.length,3);
 const body=publicComparison({...full,key:'hidden',rows:[...full.rows,{name:'hidden'}]});
 assert.doesNotMatch(JSON.stringify(body),/hidden|private/);
 assert.equal(publicComparison({...full,end:cut+1}).complete,false);
 assert.equal(await comparison({},full,read,cut+day*2),null);
});

test('partial coverage cannot impersonate a completed comparison, even after the deadline',async()=>{
 const read=async()=>Response.json({data:{viewer:{accounts:[{over:[],all:[metric('webnovels-wallet-eth',9000)]}]}}});
 const partial=await comparison(env,null,read,cut+day+120000);
 assert.equal(partial.complete,false);
 assert.ok(partial.rows.some(r=>r.after===null));
 assert.equal(partial.unavailable,true);
});
test('separate analytics failure keeps current budget and services available, one KV write per tick',async()=>{
 let state,writes=0,queries=0;
 const store={get:async()=>state,put:async(k,v)=>{writes++;state=JSON.parse(v);}};
 const request=async(url,init)=>{
   if(url.includes('graphql')){
     if(++queries>1)throw Error('unavailable');
     return Response.json({data:{viewer:{accounts:[{day:[{sum:{requests:900}}],over:[],all:[metric('webnovels-wallet-history',1300)]}]}}});
   }
   if(url.includes('catalog'))return Response.json({sections:{popular:[],webtoons:[]}});
   return Response.json({status:'ok',scope:'accounts',authorWorkspaceReady:true});
 };
 const config={...env,QA03_MONITOR:store};
 await monitor(config,request,cut+1800000);await monitor(config,request,cut+1810000);
 assert.equal(state.report.daily,900);assert.equal(state.comparison.unavailable,true);
 assert.equal(writes,1);assert.equal(state.history[0].failures,0);
 assert.doesNotMatch(JSON.stringify(state),/private|fixture/);
});
test('a deployment with fresh daily counters starts the comparison on the next scheduled tick',async()=>{
 let calls=0,state={report:{at:cut+10000,daily:900,rows:[]}};
 const store={get:async()=>state,put:async(k,v)=>{state=JSON.parse(v);}};
 const request=async url=>{
   if(url.includes('graphql')){calls++;return samples(4000);}
   if(url.includes('catalog'))return Response.json({sections:{popular:[],webtoons:[]}});
   return Response.json({status:'ok',scope:'accounts',authorWorkspaceReady:true});
 };
 for(const minutes of [6,11])await monitor({...env,QA03_MONITOR:store},request,cut+minutes*60000);
 assert.equal(calls,2);assert.equal(state.comparison.cut,cut);
 assert.equal(state.report.daily,900);
});
test('TRON routes both history methods through TronGrid only and never passes a key to the dedicated head',async()=>{
 const sent=[];
 const tron=tronHistory({TRONGRID_API_KEY:'fixture',CRYPTO_RPC_TRON_SOLIDITY_URL:'https://solid.example'},async(url,init)=>{
   sent.push([url,init.headers?.['TRON-PRO-API-KEY']]);return {};
 },x=>x);
 await tron('/walletsolidity/getblock',{detail:false});
 await tron('/v1/accounts/example/transactions');await tron('/v1/accounts/example/transactions/trc20');
 assert.deepEqual(sent.map(x=>x[1]),[undefined,'fixture','fixture']);
 assert.equal(new URL(sent[1][0]).origin,'https://api.trongrid.io');
 assert.throws(()=>tronHistory({CRYPTO_RPC_TRON_URL:'http://unsafe.example'},async()=>{}),/CONFIG/);
});
test('a rate-limited public node is not called again during fallback, reset at the next tick',async()=>{
 let hits=0;
 const request=async url=>{
   if(url.includes('publicnode')){hits++;throw Object.assign(Error('HTTP_429'),{retry:175});}
   throw Error('HTTP_503');
 };
 const first=watcherRpc('ETH',null,request);
 await assert.rejects(first.batch([['eth_chainId',[]],['eth_getBlockByNumber',['finalized',false]]]),e=>e.retry===175);
 assert.equal(hits,1);
 await assert.rejects(watcherRpc('ETH',null,request)('eth_chainId',[]));assert.equal(hits,2);
});
test('five locales show a clear pause, account budget and sample coverage without a premature delta',()=>{
 const code=readFileSync(new URL('../public/js/admin/admin-operations.js',import.meta.url),'utf8');
 const dictionary=readFileSync(new URL('../public/js/core/global-messages.js',import.meta.url),'utf8');
 for(const [idx,locale] of ['ko','en','ja','zh','ar'].entries()){
   const window={ReaderI18n:{locale:()=>locale}};
   const elements=[];
   const createElement=tag=>{
     const el={tag,append(){},replaceChildren(){},setAttribute(k,v){this[k]=v;}};
     elements.push(el);return el;
   };
   const context={window,document:{createElement},URL,URLSearchParams};
   runInNewContext(dictionary,context);
   const translate=s=>window.GlobalMessages.find(x=>x[0]===s)?.[idx]||s;
   window.GlobalUI={literal:translate};
   runInNewContext(code.replace('window.AdminOperations = Object.freeze({','window.preview=watchMetrics;window.AdminOperations = Object.freeze({'),context);
   const view={at:Date.now(),measured:Date.now(),daily:82000,comparison:{
     cut,end:cut+day/2,complete:false,rows:[{name:'webnovels-wallet-eth',before:{p99:11,requests:300,exceeded:1},after:{p99:5,requests:280,exceeded:0}}]
   }};
   const show=()=>{
     elements.length=0;
     window.preview(createElement('section'),[{network:'TRON',lastResult:'LIMIT',delayed:true},{network:'ETH',lastResult:'OK'}],[],view);
     return elements.map(e=>e.textContent||'').join('|');
   };
   const text=show();
   for(const key of ['신규 주문 중지','24시간 집계 중','무료 요청 사용량']){
     assert.ok(text.includes(translate(key)));if(idx!==0)assert.notEqual(translate(key),key);
   }
   assert.equal(elements.filter(e=>e.tag==='td'&&e.textContent==='—').length,1);assert.equal(elements.find(e=>e.tag==='progress').value,82000);
   view.comparison.end=cut+day;view.comparison.complete=true;
   assert.ok(show().includes(translate('24시간 비교 완료')));
   view.measured=Date.now()-7200000;
   show();assert.ok(!elements.find(e=>e.tag==='progress'));
 }
});
