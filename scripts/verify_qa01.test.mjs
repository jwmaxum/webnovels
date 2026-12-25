import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {publicMetadata,approvedCover} from '../server/public-reader-cache.mjs';

const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
function purchase(storage){
  const paths=[];
  let user='reader-1';
  const window={WebNovelsAuth:{getActor:()=>({userId:user})},navigateTo:p=>paths.push(p)};
  runInNewContext(source('public/js/reader/purchase-return.js'),{window,sessionStorage:storage});
  return {flow:window.PurchaseReturn,paths,switchUser:()=>{user='reader-2';}};
}
test('QA-01: a read-only storage area must not replay a stale return or lose the current order',()=>{
  let old;
  const storage={getItem:()=>old,setItem:(_,v)=>{old=v;},removeItem(){old=null;}};
  const {flow,paths,switchUser}=purchase(storage);
  flow.start(7,1);
  storage.setItem=storage.removeItem=()=>{throw Error('storage unavailable');};
  flow.start(42,3);flow.bind({id:'order',status:'PENDING'});
  const credit={balance:3000,recentOrders:[{id:'order',status:'CREDITED'}]};
  assert.equal(flow.reconcile(credit),true);
  assert.equal(flow.reconcile(credit),false);
  assert.equal(flow.current(),null);
  assert.deepEqual(paths,['/read/42/3']);
  flow.start(42,3);switchUser();assert.equal(flow.current(),null);
});
test('QA-01: corrupt or inaccessible storage never grants credit or triggers a purchase',()=>{
  const {flow,paths}=purchase({getItem:()=>'{',setItem(){throw Error();},removeItem(){throw Error();}});
  assert.equal(flow.current(),null);
  flow.start(42,3);
  assert.equal(flow.reconcile({recentOrders:[{id:'other',status:'CREDITED'}]}),false);
  assert.deepEqual(paths,[]);
});
test('QA-01: approved covers and public metadata stay readable when the cache fails',async t=>{
  const before=globalThis.caches;
  t.after(()=>{if(before)globalThis.caches=before;else delete globalThis.caches;});
  const request=new Request('https://qa.invalid/works/42');
  const base='https://db.invalid';
  for(const broken of ['read','write']){
    globalThis.caches={open:async()=>({
      async match(){if(broken==='read')throw Error('offline');},
      async put(){throw Error('quota');}
    })};
    const image=await approvedCover({request,base,id:'approved',load:async()=>new Response('approved')});
    assert.equal(await image.text(),'approved');
    assert.equal(image.headers.get('X-Public-Cache'),'BYPASS');
    const meta=await publicMetadata({base,request,card:{id:'42',locale:'en'},revision:'a'.repeat(32),
      load:async()=>({work:{id:'42',rating:'ALL'}}),reply:data=>Response.json(data)});
    assert.equal((await meta.json()).work.id,'42');
    assert.equal(meta.headers.get('X-Public-Cache'),'BYPASS');
  }
});

test('QA-01: an uncertain sub-admin update never falls back to a direct table deletion',async()=>{
  for (const result of [null,{error:{}},{data:{success:false}},{data:{success:true}}]) {
    const calls=[];
    const client={
      async rpc(name,body) {
        calls.push([name,body.p_id]);
        if (result===null) throw Error('offline');
        return result;
      },
      from() { calls.push('unexpected direct access');throw Error(); }
    };
    const window={addEventListener(){}};
    runInNewContext(source('public/supabase-admin.js')+'\nsupabaseClient=client;', {window,client,console:{warn(){},error(){}}});
    const answer=await window.WebNovelsAdmin.deleteSubAdmin(23);
    assert.equal(answer.success,result?.data?.success===true);
    assert.deepEqual(calls,[['delete_sub_admin','23']]);
  }
});

test('QA-01: studio analytics require an approved author and keep episodes scoped to the selected work',async()=>{
  const count={},progress={},funnel={};
  let actor=null;
  const calls=[];
  const window={
    WebNovelsAuth:{getActor:()=>actor},
    WebNovelsAdmin:{async fetchCreatorReaderAnalytics(id){
      calls.push(id);
      return {
        episodeRows:[{id:99,workId:9,episode_number:1},{id:98,workId:10,episode_number:1}],
        events:[{episode_id:99,event_type:'OPEN',progress:0},{episode_id:98,event_type:'COMPLETE',progress:100}]
      };
    }}
  };
  const document={getElementById:id=>({creatorAnalyticsEvents:count,creatorAverageProgress:progress,creatorFunnelContainer:funnel})[id],addEventListener(){}};
  const SAMPLE_WORKS=[{id:8,authorId:1,author:'Sky'},{id:9,authorId:7},{id:10,authorId:7}];
  runInNewContext(source('public/js/creator/creator.js'),Object.assign(window,{window,document,SAMPLE_WORKS,console}));
  await window.loadCreatorReaderAnalyticsVisuals();
  actor={userId:'studio',author:{id:7,pen_name:'Sky',status:'APPROVED'}};
  await window.loadCreatorReaderAnalyticsVisuals('8');
  assert.deepEqual(calls,[]);
  await window.loadCreatorReaderAnalyticsVisuals('9');
  assert.deepEqual(calls,[7]);
  assert.equal(count.textContent,'1건');
  assert.equal(progress.textContent,'0%');
  assert.doesNotMatch(funnel.innerHTML,/NaN|Infinity/);
});
