import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {creatorWorkApi} from '../server/creator-work-api.mjs';

const js=await readFile('public/js/creator/creator-review-inbox.js','utf8');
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
  assert.equal(result.r,'rpc/creator_review_dashboard');
  assert.deepEqual(result.body,{p_user_id:authUser,p_filter:'unread',p_offset:8,p_seen:seen});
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
  c.window=c;vm.createContext(c);vm.runInContext(translations,c);vm.runInContext(js,c);
  const literal=k=>{const row=c.GlobalMessages.find(r=>r[0]===k);assert.ok(row?.slice(0,5).every(Boolean),k);return row[['ko','en','ja','zh-Hans','ar'].indexOf(language)];};
  c.GlobalUI={literal};
  return {calls,opened,host,button:k=>host.nodes.find(n=>n.tag==='button'&&n.textContent===literal(k)),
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
