import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {creatorWorkApi} from '../server/creator-work-api.mjs';

const js=await readFile('public/js/creator/creator-review-inbox.js','utf8');
const comparison=await readFile('public/js/creator/creator-review-compare.js','utf8');
const differ=await readFile('public/js/creator/draft-diff.js','utf8');
const translations=await readFile('public/js/core/global-messages.js','utf8');
const path='/api/v2/creator/works/reviews', origin='https://example.test';
const authUser=randomUUID(), id=randomUUID(), draftId=randomUUID();
const actor={userId:authUser,author:{id:7,status:'APPROVED'}};
function call({route=path,user=actor,body,from=origin,enabled=true}={}) {
  const request=new Request(origin+route,{method:body?'POST':'GET',headers:{origin:from}});
  return creatorWorkApi({request,env:{AUTHOR_WORKS_ENABLED:'true',AUTHOR_PUBLICATION_REVIEW_ENABLED:String(enabled)},
    actor:async()=>user,fail:(status,code)=>{throw Object.assign(Error(code),{status});},readBody:async()=>body,
    db:async(r,q,{body})=>({r,body,items:[],counts:{},total:0})});
}
test('authenticated author only, request identity comes from the session, bounded reads and same-origin receipts',async()=>{
  const seen=[{id,status:'rejected'}];
  const result=await call({route:path+'?filter=unread&offset=8',body:{seen}});
  assert.equal(result.r,'rpc/creator_review_feed');
  assert.deepEqual(result.body,{p_user_id:authUser,p_filter:'unread',p_offset:8,p_seen:seen,p_query:'',p_episode:null,p_days:null,p_summary:false});
  const search=await call({route:path+'?q=Risk%20Ahead&episode=2&days=3'});
  assert.equal(search.body.p_query,'Risk Ahead');assert.equal(search.body.p_days,3);assert.equal(search.body.p_episode,2);
  for(const query of ['q=one&q=two','q='+('x'.repeat(101)),'q=%00','days=-1','days=4','episode=02','episode=0','compare=bad','compare='+id+'&side=after','summary=1&offset=0'])
    await assert.rejects(call({route:path+'?'+query}),{status:400});
  for(const args of [{route:path+'?userId='+id},{route:path+'?filter=bogus'},{route:path+'?offset=2'},
    {route:path+'?filter=all&filter=pending'},{body:{seen,userId:id}},{body:{seen:Array(9).fill(seen[0])}},
    {body:{seen:[{id,status:'unknown'}]}},{body:{seen:[{id,status:'pending',userId:authUser}]}}])
    await assert.rejects(call(args),{status:400});
  await assert.rejects(call({user:{userId:authUser}}),{status:403});
  await assert.rejects(call({body:{seen},from:'https://other.test'}),{status:403});
  await assert.rejects(call({enabled:false}),{status:503});
  assert.deepEqual((await call({route:'/api/v2/creator/works/9?review='+id})).body.p_data,{reviewId:id});
  await assert.rejects(call({route:'/api/v2/creator/works/9?review=invalid'}),{status:400});
});
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.textContent='';}
  setAttribute(k,v){this[k]=v;}
  removeAttribute(k){delete this[k];}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  focus(){this.focused=true;}
  get nodes(){return [this,...this.children.flatMap(c=>c.nodes)];}
  set innerHTML(_){throw Error('Use text nodes');}
}
const notice={id,kind:'work',workId:'9',status:'rejected',title:'<img src=x>',reason:'<script>bad()</script>',
  edit:{action:'update'},unread:true,eventAt:'2026-12-11T03:00Z'};
function data(items=[notice],total=items.length){
  return {items,total,counts:{pending:1,approved:2,rejected:1,resubmitted:1,resolved:2,unread:1,all:7}};
}
function setup(responses,language='en'){
  let live=true,who=actor;
  const host=new Element('section'),calls=[],opened=[];
  const c={document:{createElement:t=>new Element(t),documentElement:{lang:language}},
    WebNovelsAuth:{getActor:()=>who,api:async(url,opts)=>{calls.push([url,opts]);const next=responses.shift();if(next instanceof Error)throw next;return next;}},
    CreatorWorks:{navigate:url=>opened.push(url)},CreatorFiles:{open:(work,opts)=>opened.push([work,opts.reviewId,opts.section])},
    CreatorDraftEditor:{openWork:(work,draft)=>opened.push([work,draft]),getFileContext:()=>null}};
  c.window=c;vm.createContext(c);vm.runInContext(translations,c);vm.runInContext(differ,c);vm.runInContext(comparison,c);vm.runInContext(js,c);
  const literal=k=>{const row=c.GlobalMessages.find(r=>r[0]===k);assert.ok(row?.slice(0,5).every(Boolean),k);return row[['ko','en','ja','zh-Hans','ar'].indexOf(language)];};
  c.GlobalUI={literal};
  return {c,calls,opened,host,button:k=>host.nodes.find(n=>n.tag==='button'&&n.textContent===literal(k)),
    mount:()=>c.CreatorReviewInbox.mount(host,()=>live),logout:()=>{who=null;live=false;}};
}
test('four status filters, safe author content, separate auto resolutions and explicit read acknowledgements in all languages',async()=>{
  for(const lang of ['en','ko','ja','zh-Hans','ar']){
    const s=setup([data(),data(),data([])],lang);await s.mount();
    for(const k of ['승인 대기','승인 완료','반려됨','재요청 중','자동 처리'])assert.ok(s.button(k));
    assert.ok(s.host.nodes.some(n=>n.textContent===notice.reason&&n.translate==='no'));
    await s.button('반려됨').onclick();assert.ok(s.calls[1][0].endsWith('filter=rejected&offset=0'));
    assert.equal(s.button('반려됨')['aria-pressed'],'true');assert.ok(s.button('반려됨').focused);
    await s.button('이 페이지 읽음 처리').onclick();
    assert.deepEqual(JSON.parse(s.calls[2][1].body),{seen:[{id,status:'rejected'}]});
    assert.ok(!s.button('수정 후 재요청'));
  }
});
test('one click opens the intended editor or a confirmation-only history entry without submitting changes',async()=>{
  for(const kind of ['work','distribution','operation','file','publication']){
    const row={...notice,kind,edit:{draftId}};
    const s=setup([data([row]),{work:{moderation_state:'CLEAR'},changeRequests:[{...row,decision:'REJECT',retry:{fields:{draftId}}}]}]);
    await s.mount();await s.button('수정 후 재요청').onclick();
    assert.deepEqual(s.opened,[kind==='file'?['9',id,'cover']:kind==='publication'?['9',draftId]:'/creator/works/9/settings?review='+id]);
    assert.ok(s.calls.every(([,opts])=>!opts));
  }
  const s=setup([data([{...notice,edit:{fixed:true}}])]);await s.mount();
  await s.button('검토 요청 열기').onclick();assert.deepEqual(s.opened,['/creator/works/9/episodes?review='+id]);
  const stale=setup([data([{...notice,kind:'publication',edit:{draftId}}]),{changeRequests:[]}]);
  await stale.mount();await stale.button('수정 후 재요청').onclick();assert.equal(stale.opened.length,0);
});
test('page fallback, refresh after failure, old filters and signed-out responses cannot repopulate the panel',async()=>{
  let finish;const delayed=new Promise(resolve=>{finish=resolve;});
  const s=setup([new Error(),data([notice],9),data([],8),data(),delayed,data([])]);
  await s.mount();assert.ok(s.host.nodes.find(n=>n.role==='alert').textContent);
  await s.button('새로고침').onclick();await s.button('다음').onclick();
  assert.ok(s.calls[2][0].endsWith('offset=8')&&s.calls[3][0].endsWith('offset=0'));
  const old=s.button('반려됨').onclick();await s.button('새로고침').onclick();
  finish(data());await old;assert.ok(!s.button('수정 후 재요청'));
  let resolve;const lost=setup([new Promise(r=>{resolve=r;})]);const load=lost.mount();
  lost.logout();resolve(data());await load;assert.ok(!lost.button('수정 후 재요청'));
});
test('search applies the work title, exact number and pending age together and preserves them across pages and read actions',async()=>{
  const s=setup([data(),data([notice],9),data([notice],9),data(),data()]);
  await s.mount();
  const form=s.host.nodes.find(n=>n.tag==='form');
  const [q,ep,days]=form.nodes.filter(n=>n.tag==='input'||n.tag==='select');
  q.value='A&B';ep.value='7';days.value='3';
  await form.onsubmit({preventDefault(){}});
  assert.match(s.calls[1][0],/q=A%26B&episode=7&days=3$/);
  assert.equal(s.button('반려됨').disabled,true);
  await s.button('다음').onclick();
  assert.match(s.calls[2][0],/offset=8&q=A%26B&episode=7&days=3$/);
  await s.button('읽음 처리').onclick();
  assert.match(s.calls[3][0],/offset=8&q=A%26B&episode=7&days=3$/);
  await s.button('초기화').onclick();
  assert.equal(s.calls.at(-1)[0],path+'?filter=all&offset=0');
});
test('live invalidations keep a comparison open until the author chooses to refresh',async()=>{
  const row={...notice,reviewOf:randomUUID()};
  const pair={kind:'work',before:{fields:{title:'Before'}},after:{fields:{title:'After'}}};
  const s=setup([data([row]),pair,data([])]);
  let notify;
  s.c.CreatorReviewLive={attach:callback=>{notify=callback;return null;}};
  await s.mount();await s.button('재요청 전후 비교').onclick();
  notify();assert.equal(s.calls.length,2);assert.equal(s.button('새 검토 내역 보기').hidden,false);
  assert.ok(s.host.nodes.some(n=>n.textContent==='After'));
  await s.button('새 검토 내역 보기').onclick();
  assert.equal(s.calls.length,3);assert.equal(s.button('새 검토 내역 보기').hidden,true);
  assert.ok(!s.host.nodes.some(n=>n.textContent==='After'));
});
test('linked requests compare immutable snapshots on demand and dispose private media when closed',async()=>{
  const row={...notice,kind:'publication',reviewOf:randomUUID()};
  const pair={kind:row.kind,reason:'<script>x</script>',before:{fields:{title:'same',content:'common\nold'}},after:{fields:{title:'same',content:'common\nnew'}}};
  const s=setup([data([row]),pair]);
  await s.mount();
  const btn=s.button('재요청 전후 비교');assert.equal(btn['aria-expanded'],'false');
  await btn.onclick();
  assert.equal(s.calls[1][0],path+'?compare='+id);
  assert.equal(btn['aria-expanded'],'true');
  assert.ok(s.host.nodes.some(n=>n.textContent==='L2  old'));
  assert.ok(s.host.nodes.some(n=>n.textContent==='L2  new'));
  assert.ok(s.host.nodes.some(n=>n.textContent===pair.reason&&n.translate==='no'));
  assert.ok(!s.host.nodes.some(n=>n.textContent==='same'));
  await btn.onclick();assert.ok(!s.host.nodes.some(n=>n.textContent===pair.reason));
  const t=setup([data([{...row,kind:'file'}]),{kind:'file',before:{fields:{}},after:{fields:{}}}]);
  let closed=0;
  const loads=[];
  t.c.ReaderWebtoon={render:(root,panels,{load})=>{loads.push(load);return ()=>{closed++;};}};
  await t.mount();await t.button('재요청 전후 비교').onclick();
  assert.equal(loads.length,2);await loads[0]({});await loads[1]({});
  assert.equal(t.calls[2][0],'/api/v2/creator/files/review-image/'+id+'?side=before');
  assert.equal(t.calls[3][1].responseType,'blob');
  await t.button('재요청 전후 비교').onclick();assert.equal(closed,2);
});
test('review events reload authenticated data, deduplicate announcements, defer while comparing and clear the badge on logout',async()=>{
  const live=await readFile('public/js/creator/creator-review-live.js','utf8');
  const nodes={},handlers={},timers=new Map(),events={},messages=[];
  const make=k=>nodes[k]??=new Element('span');
  let next=0,removed=0,subscribed,reads=0,refreshed=0;
  const channel={on(kind,scope,fn){
    assert.equal(kind,'postgres_changes');assert.equal(scope.filter,'owner_id=eq.'+authUser);
    assert.equal(scope.table,'author_review_signals');handlers[scope.event]=fn;return this;
  },subscribe(fn){subscribed=fn;}};
  const sdk={channel:()=>channel,removeChannel:()=>{removed++;}};
  const feed=[{unread:4,revision:'r1',latest:null},
    {unread:4,revision:'r2',latest:{id,status:'approved',title:'Original',unread:true}}];
  const c={crypto:{randomUUID},supabaseClient:sdk,WEBNOVELS_CONFIG:{publicationChangeReviewEnabled:true},
    CreatorDashboard:{active:()=>true},WebNovelsAuth:{getActor:()=>actor,api:async url=>{
      assert.equal(url,path+'?summary=1');return feed[Math.min(reads++,1)];}},
    setTimeout(fn,ms){timers.set(++next,{fn,ms});return next;},clearTimeout(key){timers.delete(key);},
    addEventListener:(k,fn)=>{events[k]=fn;},removeEventListener:k=>{delete events[k];},
    showToast:message=>messages.push(message),switchCreatorTab:tab=>assert.equal(tab,'home')};
  c.document={getElementById:make,addEventListener:c.addEventListener,removeEventListener:c.removeEventListener};
  c.window=c;vm.createContext(c);vm.runInContext(live,c);
  const ui=c.CreatorReviewLive,flush=()=>new Promise(r=>setImmediate(r));
  const tick=async()=>{const [k,t]=[...timers][0];timers.delete(k);await t.fn();await flush();};
  ui.start();await flush();ui.start();assert.equal(reads,1);
  assert.equal(make('creatorReviewBadge').textContent,'4');
  ui.attach(()=>refreshed++);
  handlers.INSERT({new:{owner_id:'wrong'}});assert.equal([...timers.values()][0].ms,30000);
  handlers.UPDATE({new:{owner_id:authUser,status:'rejected',title:'forged'}});await tick();
  assert.deepEqual(messages,['승인 완료 · Original']);assert.equal(refreshed,1);
  subscribed('SUBSCRIBED');await tick();assert.equal(messages.length,1);
  assert.equal([...timers.values()][0].ms,120000);
  subscribed('CHANNEL_ERROR');await tick();assert.equal([...timers.values()][0].ms,30000);
  c.document.hidden=true;events.visibilitychange();assert.equal(timers.size,0);
  c.document.hidden=false;events.visibilitychange();await tick();
  make('creatorReviewMenu').onclick();assert.equal(ui.attach(()=>{}).jump,true);
  ui.stop();assert.equal(removed,1);assert.equal(timers.size,0);assert.equal(make('creatorReviewBadge').textContent,'');
  handlers.UPDATE({new:{owner_id:authUser}});assert.equal(timers.size,0);
});
