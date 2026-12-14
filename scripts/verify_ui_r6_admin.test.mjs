import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';

const sources=Object.fromEntries(await Promise.all(['admin-console','admin-workflow','admin-publication-changes'].map(async name=>[name,await readFile(new URL('../public/js/admin/'+name+'.js',import.meta.url),'utf8')])));
const id='11111111-1111-4111-8111-111111111111';
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
class Node{
  constructor(tag='div'){this.tag=tag;this.children=[];this._text='';this.attributes={};this.dataset={};this.value='';this.disabled=false;}
  set textContent(value){this._text=String(value??'');this.children=[];}get textContent(){return this._text+this.children.map(child=>child.textContent).join(' ');}
  set innerHTML(_){throw Error('Untrusted HTML is forbidden');}append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
  replaceChildren(...nodes){this._text='';this.children=[];this.append(...nodes);}setAttribute(key,value){this.attributes[key]=String(value);}
  querySelectorAll(selector){const tags=selector.split(',');return this.children.flatMap(child=>[...(tags.includes(child.tag)?[child]:[]),...child.querySelectorAll(selector)]);}
}
const record={id,workId:'10',kind:'work',title:'실제 작품',action:'update',decision:null,createdAt:'2026-10-31T00:00:00Z'};
const change={arguments:{action:'update',data:{title:'변경 제목',version:'1'}},baseline:{work:{title:'현재 제목',description:'기존 소개',rating:'ALL',bank_info:'PRIVATE BANK'},state:{visibility:'PUBLIC',serial_state:'ONGOING',cover_file_id:null}},
  candidate:{after:{work:{title:'변경 제목',description:'변경 소개',rating:'AGE_15',bank_info:'PRIVATE BANK'},state:{visibility:'PUBLIC',serial_state:'COMPLETED'}},result:{privateField:'DO NOT DISPLAY'}}};
function setup({permissions=['CONTENT_REVIEW'],handler,superAdmin=false}={}){
  let who={userId:'admin-a',admin:{role:superAdmin?'SUPER_ADMIN':'SUB_ADMIN',is_active:true,permissions}},current=true;
  const root=new Node(),calls=[],destroyed=[],navigations=[],context={URLSearchParams,Date,crypto:webcrypto,
    ReaderI18n:{locale:()=>'ko'},document:{createElement:tag=>new Node(tag)},WEBNOVELS_CONFIG:{publicationChangeReviewEnabled:true,adminWorkflowEnabled:true,adminOperationsEnabled:true},
    WebNovelsAuth:{getActor:()=>who,api:async(url,options)=>{const action=new URL(url,'https://app.test').searchParams.get('action');calls.push({url,action,options});
      if(handler)return handler(action,options,calls.length);return action==='publication-changes'?{changes:[structuredClone(record)]}:action==='publication-change'?{change:structuredClone(change)}:{decision:'APPROVE'};}},
    ReaderContent:{render:(root,_comment,snapshot)=>{root.textContent=snapshot.content||'';}},ReaderWebtoon:{render(){},destroy:root=>destroyed.push(root)},AdminOperations:{navigate:page=>navigations.push(page)}};
  context.window=context;vm.createContext(context);for(const [name,source]of Object.entries(sources))vm.runInContext(source,context,{filename:name+'.js'});
  return {root,context,calls,destroyed,navigations,review:context.AdminPublicationChanges,console:context.AdminConsole,workflow:context.AdminWorkflow,
    valid:()=>current,setCurrent:value=>current=value,setActor:value=>who=value};
}
const button=(root,label)=>root.querySelectorAll('button').find(node=>node.textContent===label);

const conflictSection=root=>root.querySelectorAll('section').find(n=>n.className==='review-conflicts');
const conflictingDetail=()=>({
 ...structuredClone(change),baselineChanged:true,
 conflictFields:[
   {field:'description',before:'Old synopsis',current:'<b>Latest synopsis</b>',requested:'x'.repeat(1700)},
   {field:'tags',before:['old'],current:[],requested:['<tag>','new']},
   {field:'ai_confirmed',before:false,current:true,requested:false},
   {field:'bank_info',before:'secret',current:'secret',requested:'secret'},
   {field:'title',before:'x',current:{value:'secret'},requested:'x'},
   {field:'genre',before:['secret'],requested:['secret']}
 ]
});

test('stale metadata shows only reported conflict fields with three labelled text values',async()=>{
 const response=conflictingDetail();
 const app=setup({handler:a=>a==='publication-changes'?{changes:[record]}:{change:response}});
 await app.review.render(app.root,app.valid,{expand:true});
 const view=conflictSection(app.root);
 assert.ok(view.attributes['aria-labelledby']);
 assert.deepEqual(view.querySelectorAll('h5').map(n=>n.textContent),['작품 소개','태그','AI 사용 표시 확인']);
 const lists=view.querySelectorAll('dl');
 for(const list of lists){
   assert.equal(list.className,'review-conflict-values');
   assert.deepEqual(list.querySelectorAll('dt').map(n=>n.textContent),['접수 당시','현재 공개본','요청값']);
   assert.ok(list.querySelectorAll('dd').every(n=>n.dir==='auto'&&n.attributes.translate==='no'));
 }
 assert.deepEqual(lists[0].querySelectorAll('dd').map(n=>n.textContent),['Old synopsis','<b>Latest synopsis</b>','x'.repeat(1700)]);
 assert.deepEqual(lists[1].querySelectorAll('dd').map(n=>n.textContent),['old','—','<tag> · new']);
 assert.deepEqual(lists[2].querySelectorAll('dd').map(n=>n.textContent),['아니요','예','아니요']);
 assert.equal(view.querySelectorAll('b').length,0);assert.doesNotMatch(view.textContent,/secret/);
 assert.ok(app.root.querySelectorAll('table').every(n=>!n.textContent.includes('작품 소개')));
 for(const [locale,heading] of [['en','Conflicting fields'],['ja','競合している項目'],['zh-Hans','冲突字段'],['ar','الحقول المتعارضة']]){
   app.context.ReaderI18n.locale=()=>locale;
   app.root.replaceChildren();
   await app.review.render(app.root,app.valid,{expand:true});
   assert.equal(conflictSection(app.root).querySelectorAll('h4')[0].textContent,heading);
 }
});

test('healthy, legacy, protected, resolved and non-metadata requests never invent conflict evidence',async()=>{
 for(const [item,patch] of [
   [record,{baselineChanged:false}],[record,{conflictFields:undefined}],[record,{current:{state:{moderation_state:'RESTRICTED'}}}],
   [record,{current:{state:{trashed_at:'2026-01-01'}}}],[{...record,decision:'REJECT'},{}],[{...record,kind:'file'},{}],
   [record,{arguments:{action:'trash'}}]
 ]){
   const app=setup({handler:a=>a==='publication-changes'?{changes:[item]}:{change:{...conflictingDetail(),...patch}}});
   await app.review.render(app.root,app.valid,{expand:true,queue:item.decision?'done':'pending'});
   assert.equal(conflictSection(app.root),undefined);
 }
});

test('an approval race reloads fresh evidence, retries a failed read, and preserves the reason for return',async()=>{
 let reads=0,returned=false;
 const app=setup({handler:(a,opts)=>{
   if(a==='publication-changes')return {changes:returned?[]:[record]};
   if(a==='publication-change'){
     if(++reads===2)throw Error('network');
     return {change:reads===1?change:conflictingDetail()};
   }
   if(JSON.parse(opts.body).decision==='APPROVE')throw Object.assign(Error('stale'),{code:'REVIEW_BASELINE_CHANGED',status:409});
   returned=true;return {decision:'REJECT'};
 }});
 await app.review.render(app.root,app.valid,{expand:true});
 const approve=button(app.root,'승인하고 반영'),reject=button(app.root,'반려·공개본 유지'),reason=app.root.querySelectorAll('textarea')[0];
 reason.value='Keep my review note';
 await approve.onclick();
 assert.equal(reads,2);assert.equal(approve.disabled,true);assert.equal(reject.disabled,false);
 assert.equal(reason.value,'Keep my review note');assert.equal(conflictSection(app.root),undefined);
 await button(app.root,'비교 다시 불러오기').onclick();
 assert.ok(conflictSection(app.root));assert.equal(reads,3);
 assert.equal(reason.value,'Keep my review note');assert.equal(app.calls.filter(c=>c.options).length,1);
 await reject.onclick();
 assert.deepEqual(JSON.parse(app.calls.findLast(c=>c.options).options.body),{changeId:id,decision:'REJECT',reason:'Keep my review note'});
});

test('permissions lost during a conflict refresh clear previously opened values and suppress late evidence',async()=>{
 for(const localRevocation of [true,false]){
   let reads=0;const delayed=deferred();
   const app=setup({handler:a=>{
     if(a==='publication-changes')return {changes:[record]};
     if(a==='publication-change')return ++reads===1?{change}:delayed.promise;
     throw Object.assign(Error('stale'),{code:'REVIEW_BASELINE_CHANGED',status:409});
   }});
   await app.review.render(app.root,app.valid,{expand:true});
   app.root.querySelectorAll('textarea')[0].value='Private note';
   const write=button(app.root,'승인하고 반영').onclick();
   await new Promise(resolve=>setImmediate(resolve));assert.equal(reads,2);
   if(localRevocation){
     app.setActor({userId:'next-account',admin:null});delayed.resolve({change:conflictingDetail()});
   }else delayed.reject(Object.assign(Error('permission'),{status:403}));
   await write;assert.match(app.root.textContent,/권한/);
   assert.equal(app.root.querySelectorAll('article').length,0);
   assert.equal(app.root.querySelectorAll('textarea').length,0);
   assert(!app.root.textContent.includes('synopsis'));
 }
});

test('comparison uses the current version, excludes untouched fields and highlights only changed lines',async()=>{
 const item={...record,kind:'publication',action:'publish'};
 const live={title:'Live',content:'Same intro\nOld line\nSame ending',authorComment:'unchanged'};
 const draft={...live,content:'Same intro\n<em>New line</em>\nSame ending'};
 const response={baseline:{work:{title:'Old title'},draft:{...live,content:'Outdated'}},
   current:{work:{title:'Latest unrelated title'},draft:live},candidate:{after:{work:{title:'Old title'}},draft},baselineChanged:true};
 const app=setup({handler:a=>a==='publication-changes'?{changes:[item]}:{change:response}});
 vm.runInContext(await readFile('public/js/creator/draft-diff.js','utf8'),app.context);
 await app.review.render(app.root,app.valid,{expand:true});
 const table=app.root.querySelectorAll('table')[0];
 assert.match(table.textContent,/현재 공개본/);
 assert.doesNotMatch(table.textContent,/Outdated|Same intro|Same ending|unchanged|Latest unrelated title|Old title/);
 assert.match(table.querySelectorAll('del')[0].textContent,/L2  Old line/);
 assert.match(table.querySelectorAll('ins')[0].textContent,/L2  <em>New line<\/em>/);
 assert.equal(app.root.querySelectorAll('em').length,0);
 assert.equal(button(app.root,'승인하고 반영').disabled,true);assert.equal(button(app.root,'반려·공개본 유지').disabled,false);
 const full=app.root.querySelectorAll('details')[0];
 assert.doesNotMatch(full.textContent,/Same intro/);full.open=true;full.ontoggle();
 assert.match(full.textContent,/Same intro/);
});

test('webtoon comparison loads changed images only until full preview is opened',async()=>{
 const draft=assetIds=>({webtoon:{assetIds,credits:{writer:'A'}}});
 const change={current:{draft:draft(['one','old'])},candidate:{draft:draft(['one','new'])},
  currentPanels:[{assetId:'one'},{assetId:'old'}],afterPanels:[{assetId:'one'},{assetId:'new'}]};
 const app=setup({handler:a=>a==='publication-changes'?{changes:[{...record,kind:'publication'}]}:{change}});
 const seen=[];app.context.ReaderWebtoon.render=(_el,panels)=>seen.push(panels.map(p=>p.assetId).join(','));
 await app.review.render(app.root,app.valid,{expand:true});
 assert.deepEqual(seen,['old','new']);
 const full=app.root.querySelectorAll('details')[0];full.open=true;full.ontoggle();
 assert.deepEqual(seen,['old','new','one,old','one,new']);
});

test('live cover and submitted cover use separate authorized image sides',async()=>{
 const app=setup({handler:a=>a==='publication-changes'?{changes:[{...record,kind:'file'}]}:{change:{
   baseline:{state:{cover_file_id:'a'}},current:{state:{cover_file_id:'b'}},candidate:{after:{state:{cover_file_id:'c'}}}
 }}});
 const loads=[];app.context.ReaderWebtoon.render=(_el,panels,options)=>loads.push(options.load(panels[0]));
 await app.review.render(app.root,app.valid,{expand:true});await Promise.all(loads);
 assert.deepEqual(app.calls.filter(c=>c.action==='publication-image').map(c=>new URL(c.url,'https://app.test').searchParams.get('side')),['current','after']);
});

test('an already reviewed request is refreshed before showing any decision controls',async()=>{
 let resolved=false;
 const app=setup({handler:action=>{
   if(action==='publication-changes')return {pending:resolved?0:1,done:resolved?1:0,changes:resolved?[]:[record]};
   resolved=true;return {change:{resolved:'REJECT'}};
 }});
 await app.review.render(app.root,app.valid,{expand:true});
 assert.ok(!button(app.root,'승인하고 반영'));assert.ok(button(app.root,'검토 완료 1건'));
 assert.equal(app.calls.filter(c=>c.options).length,0);
});

test('publication comparison uses supplied public/request fields and text without exposing arbitrary snapshot properties',async()=>{
  const unsafe=structuredClone(change);unsafe.baseline.work.title='<img onerror=1>';unsafe.candidate.after.work.title='constructor';
  const app=setup({handler:action=>action==='publication-changes'?{changes:[{...record,title:'<svg onload=1>'}]}:{change:unsafe}});
  await app.review.render(app.root,app.valid);await button(app.root,'변경 내용 확인').onclick();
  assert.match(app.root.textContent,/<img onerror=1>/);assert.match(app.root.textContent,/constructor/);assert.doesNotMatch(app.root.textContent,/function Object|PRIVATE BANK|DO NOT DISPLAY/);
  const rows=app.root.querySelectorAll('tr');assert(rows.some(row=>row.textContent.includes('작품명')&&row.textContent.includes('constructor')));
  assert(rows.some(row=>row.textContent.includes('연재 상태')&&row.textContent.includes('완결')));assert.equal(app.root.querySelectorAll('pre').length,0);
  assert(app.root.querySelectorAll('div').some(node=>node.attributes['aria-label']==='변경 요청 비교표'&&node.tabIndex===0));
  assert.deepEqual(app.calls.map(call=>call.action),['publication-changes','publication-change']);
});

test('review permission and reset/account changes prevent privileged reads or stale result presentation',async()=>{
  const denied=setup({permissions:['CASE_READ']});await denied.review.render(denied.root,denied.valid);assert.equal(denied.calls.length,0);assert.match(denied.root.textContent,/권한이 필요/);
  const pending=deferred(),app=setup({handler:()=>pending.promise});const loading=app.review.render(app.root,app.valid);
  app.review.reset();app.setActor({userId:'admin-b',admin:{role:'SUB_ADMIN',is_active:true,permissions:[]}});app.root.replaceChildren();
  await app.review.render(app.root,app.valid);pending.resolve({changes:[record]});await loading;
  assert.doesNotMatch(app.root.textContent,/실제 작품/);assert.match(app.root.textContent,/권한이 필요/);
});

test('lost review response retries the exact original decision/reason and updates the visible final state',async()=>{
  let attempts=0;const app=setup({handler:(action,options)=>{
    if(action==='publication-changes')return attempts===2?{changes:[],pending:0,done:2}:{changes:[structuredClone(record)],pending:2,done:0};if(action==='publication-change')return {change:structuredClone(change)};
    if(++attempts===1)throw Error('NETWORK_LOST');return {decision:JSON.parse(options.body).decision};
  }});await app.review.render(app.root,app.valid);await button(app.root,'변경 내용 확인').onclick();
  const reason=app.root.querySelectorAll('textarea')[0];reason.value='공개본과 요청 내용을 비교했습니다';await button(app.root,'승인하고 반영').onclick();
  assert.equal(reason.disabled,true);assert.equal(button(app.root,'반려·공개본 유지').disabled,true);reason.value='DOM 조작으로 바꾼 이유';
  await button(app.root,'승인하고 반영').onclick();const writes=app.calls.filter(call=>call.options);
  assert.equal(writes.length,2);assert.equal(writes[0].options.body,writes[1].options.body);assert.equal(JSON.parse(writes[0].options.body).reason,'공개본과 요청 내용을 비교했습니다');
  assert.match(app.root.textContent,/승인 완료/);assert.match(app.root.textContent,/승인한 변경을 반영/);assert.match(app.root.textContent,/검토 대기 0건/);
  assert.ok(button(app.root,'검토 완료 2건'));assert.equal(app.root.querySelectorAll('article').length,0);
  assert.equal(app.calls.filter(c=>c.action==='publication-changes').length,2);
});

test('superseded covers are read-only, clearly identified and not relabeled as approvals',async()=>{
 const item={...record,kind:'file',title:'Risk Ahead',action:'commit',decision:'SUPERSEDED'};
 const app=setup({handler:action=>action==='publication-changes'?{pending:3,done:9,changes:[item]}:{change}});
 app.context.ReaderI18n.locale=()=>'en';
 await app.review.render(app.root,app.valid,{queue:'done',workId:'10'});
 assert.ok(button(app.root,'Review requests (3)'));assert.ok(button(app.root,'Reviewed (9)'));
 assert.match(app.root.textContent,/Superseded by a newer cover approval/);
 assert.match(app.root.textContent,/#11111111/);assert.doesNotMatch(app.root.textContent,/[가-힣]|Approved/);
 await button(app.root,'View changes').onclick();
 assert.equal(app.root.querySelectorAll('textarea').length,0);
});

test('stale requests allow a reasoned return only and a concurrent decision refreshes the queue',async()=>{
 let reads=0;
 const app=setup({handler:action=>{
   if(action==='publication-changes')return ++reads===1?{pending:1,done:0,changes:[{...record,baselineChanged:true}]}:{pending:0,done:1,changes:[]};
   if(action==='publication-change')return {change};
   throw Object.assign(Error('resolved'),{code:'DECISION_CONFLICT',status:409});
 }});
 await app.review.render(app.root,app.valid,{workId:'10',expand:true});
 assert.match(app.root.textContent,/재확인 필요/);
 const approve=button(app.root,'승인하고 반영'),note=app.root.querySelectorAll('p').find(p=>p.id===approve.attributes['aria-describedby']);
 assert.equal(approve.disabled,true);assert.equal(note.hidden,false);
 app.root.querySelectorAll('textarea')[0].value='최신 버전으로 다시 요청해주세요';
 await approve.onclick();assert.equal(app.calls.filter(c=>c.action==='publication-decision').length,0);
 await button(app.root,'반려·공개본 유지').onclick();
 assert.match(app.root.textContent,/이미 처리된 요청/);assert.ok(button(app.root,'검토 완료 1건'));
 assert.match(app.calls.at(-1).url,/workId=10/);assert.equal(app.root.querySelectorAll('article').length,0);
});

test('a valid cover can be approved from fresh detail; a conflicting write preserves the review reason and permits only return',async()=>{
 const app=setup({handler:(action,opts)=>{
   if(action==='publication-changes')return {changes:[{...record,kind:'file',baselineChanged:true}]};
   if(action==='publication-change')return {change:{...change,baselineChanged:false}};
   if(JSON.parse(opts.body).decision==='APPROVE')throw Object.assign(Error('changed'),{status:409,code:'REVIEW_BASELINE_CHANGED'});
   return {decision:'REJECT'};
 }});
 await app.review.render(app.root,app.valid,{expand:true});
 const approve=button(app.root,'승인하고 반영'),reject=button(app.root,'반려·공개본 유지'),reason=app.root.querySelectorAll('textarea')[0];
 assert.match(approve.className,/btn-primary/);assert.equal(approve.disabled,false);
 await approve.onclick();
 assert.equal(app.calls.filter(c=>c.action==='publication-decision').length,0);
 reason.value='최근 공개된 표지를 확인해주세요';
 await approve.onclick();
 assert.equal(approve.disabled,true);assert.equal(reject.disabled,false);assert.equal(reason.disabled,false);
 assert.equal(reason.value,'최근 공개된 표지를 확인해주세요');
 assert.equal(app.root.querySelectorAll('p').find(p=>p.id===approve.attributes['aria-describedby']).hidden,false);
 await approve.onclick();
 await reject.onclick();
 assert.deepEqual(app.calls.filter(c=>c.action==='publication-decision').map(c=>JSON.parse(c.options.body).decision),['APPROVE','REJECT']);
});

test('the last request leaving a page returns to the preceding valid page',async()=>{
 const app=setup({handler:(_a,_o,n)=>({pending:25,done:1,changes:n===1?[]:[{...record}]})});
 await app.review.render(app.root,app.valid,{offset:25,workId:'10'});
 assert.equal(app.calls.length,2);assert.match(app.calls.at(-1).url,/offset=0&workId=10/);
 assert.ok(button(app.root,'변경 내용 확인'));
});

test('a failed reload preserves a confirmed decision without offering to post it again',async()=>{
 let lists=0;
 const app=setup({handler:action=>{
   if(action==='publication-change')return {change};
   if(action==='publication-decision')return {decision:'REJECT'};
   if(++lists===2)throw Error('offline');
   return lists===1?{pending:1,done:0,changes:[record]}:{pending:0,done:1,changes:[{...record,kind:'operation',decision:'ALREADY_APPLIED'}]};
 }});
 await app.review.render(app.root,app.valid,{expand:true});
 app.root.querySelectorAll('textarea')[0].value='반려 사유 확인';
 await button(app.root,'반려·공개본 유지').onclick();
 assert.match(app.root.textContent,/반려 완료/);assert.ok(button(app.root,'검토 목록 다시 불러오기'));
 assert.equal(app.root.querySelectorAll('textarea').length,0);
 await button(app.root,'검토 목록 다시 불러오기').onclick();
 await button(app.root,'검토 완료 1건').onclick();
 assert.match(app.root.textContent,/연재 상태가 이미 반영됨/);
 assert.equal(app.calls.filter(c=>c.options).length,1);
});

test('a stale detail or revoked review permission cannot show content or submit a decision',async()=>{
  const detail=deferred();const app=setup({handler:action=>action==='publication-changes'?{changes:[structuredClone(record)]}:detail.promise});
  await app.review.render(app.root,app.valid);const pending=button(app.root,'변경 내용 확인').onclick();app.setCurrent(false);app.review.reset();app.root.replaceChildren();
  detail.resolve({change:structuredClone(change)});await pending;assert.equal(app.root.children.length,0);
  const ready=setup();await ready.review.render(ready.root,ready.valid);await button(ready.root,'변경 내용 확인').onclick();ready.root.querySelectorAll('textarea')[0].value='검토 완료 사유';
  ready.setActor({userId:'admin-a',admin:{role:'SUB_ADMIN',is_active:true,permissions:[]}});await button(ready.root,'승인하고 반영').onclick();assert.equal(ready.calls.filter(call=>call.options).length,0);
});

test('distribution compares explicit requested values without inventing an unavailable prior distribution',async()=>{
  const item={...record,kind:'distribution'},value={...structuredClone(change),arguments:{action:'update',data:{mode:'NON_EXCLUSIVE',externalLinks:['https://www.munpia.com/novel/10']}}};
  const app=setup({handler:action=>action==='publication-changes'?{changes:[item]}:{change:value}});await app.review.render(app.root,app.valid);await button(app.root,'변경 내용 확인').onclick();
  assert.match(app.root.textContent,/요청 연재 형태: 비독점/);assert.match(app.root.textContent,/이전 연재 형태·링크가 포함되지 않습니다/);
  assert.equal(app.root.querySelectorAll('a').length,0,'request URLs are text, not unvalidated navigation');
});

test('review list failure has explicit retry and never appears as a successful empty queue',async()=>{
  let failed=true;const app=setup({handler:()=>{if(failed)throw Error('offline');return {changes:[]};}});await app.review.render(app.root,app.valid);
  assert.match(app.root.textContent,/불러오지 못했습니다/);assert.doesNotMatch(app.root.textContent,/검토할 요청이 없습니다/);failed=false;
  await button(app.root,'검토 목록 다시 불러오기').onclick();assert.match(app.root.textContent,/검토할 요청이 없습니다/);
});

test('dashboard puts actual pending counts and support entry before totals, without manufacturing unavailable counts',async()=>{
  const app=setup({superAdmin:true,handler:()=>({works:3,episodes:10,pendingReviews:7,pendingReports:2})});await app.console.render(app.root,'dashboard');
  const queue=app.root.children.find(node=>node.className==='cms-task-queue'),metrics=app.root.children.find(node=>node.className==='cms-metrics');
  assert(app.root.children.indexOf(queue)<app.root.children.indexOf(metrics));assert.match(queue.textContent,/기존 검수 대기 7건 · 신고 대기 2건/);
  assert.match(metrics.textContent,/확인 필요/);button(queue,'베타 운영 · 오류 및 문의 지원함').onclick();assert.equal(app.navigations[0],'beta-operations');
  assert.equal(app.root.attributes['aria-busy'],'false');
});

test('console/workflow busy states clear after errors and old actor responses never repopulate private rows',async()=>{
  const pending=deferred(),app=setup({superAdmin:true,handler:()=>pending.promise});const first=app.console.render(app.root,'works');assert.equal(app.root.attributes['aria-busy'],'true');
  app.setActor({userId:'admin-a',reader:{id:'reader-profile'}});pending.resolve({items:[{id:'10',title:'OLD PRIVATE ROW'}],total:1});await first;assert.doesNotMatch(app.root.textContent,/OLD PRIVATE ROW/);
  const failed=setup({handler:()=>{throw Error('offline');}});await failed.workflow.render(failed.root,'cases');assert.match(failed.root.textContent,/조회 실패/);assert.equal(failed.root.attributes['aria-busy'],'false');
  assert(button(failed.root,'다시 불러오기'));
});

test('work list opens the highlighted scoped request directly and refreshes counts after a decision',async()=>{
 let approved=false;
 const app=setup({superAdmin:true,handler:action=>{
   if(action==='work-list')return {works:[{id:'10',title:'작품',reviewCounts:{pending:approved?0:1,done:approved?1:0}}]};
   if(action==='publication-changes')return {pending:1,done:0,changes:[{...record}]};
   if(action==='publication-change')return {change};
   if(action==='publication-decision'){approved=true;return {decision:'APPROVE'};}
   throw Error(action);
 }});
 await app.workflow.render(app.root,'works');
 const open=button(app.root,'검토 요청 1건');assert.match(open.className,/review-needed/);await open.onclick();
 assert.match(app.calls[1].url,/workId=10/);
 assert.ok(button(app.root,'승인하고 반영'));
 app.root.querySelectorAll('textarea')[0].value='내용 일치 확인';
 await button(app.root,'승인하고 반영').onclick();
 assert.ok(button(app.root,'검토 완료 1건'));
 assert.ok(!button(app.root,'검토 요청 1건'));
});
test('completed requests show decision reasons and do not offer a second decision',async()=>{
 const app=setup({handler:(action,opts,n)=>action==='publication-changes'?
   {pending:0,done:1,changes:n===1?[]:[{...record,decision:'REJECT',reason:'권리 확인 필요'}]}:{change}});
 await app.review.render(app.root,app.valid);
 await button(app.root,'검토 완료 1건').onclick();
 assert.match(app.calls[1].url,/queue=done/);
 await button(app.root,'변경 내용 확인').onclick();
 assert.match(app.root.textContent,/권리 확인 필요/);assert.ok(!button(app.root,'승인하고 반영'));
});
test('work detail separates individual sales, monthly bundle totals and audited actions',async()=>{
 const app=setup({superAdmin:true,handler:()=>({work:{id:'10',title:'작품',episodeCount:1,
 episodes:[{number:1,title:'시작',views:'22',points:'100',status:'PUBLISHED'}],
 months:[{month:'2026-10',points:'400',bundles:'300',earned:'300',rate:7500,status:'PAID'}],
 events:[{action:'WORK_RESTORE',reason:'보존 확인'}]}})});
 await app.workflow.render(app.root,'works',{workId:'10'});
 for(const s of ['누적 조회 22회','유료 매출 400P','작가 배분 300P','100P','지급 완료','비공개 복원','보존 확인'])assert.ok(app.root.textContent.includes(s),app.root.textContent);
});

test('only a super administrator can explicitly select and permanently empty trash',async()=>{
 const works=[{id:'37',title:'retired',version:'5',trashedAt:'2026-01-01'}];
 const handler=action=>action==='work-list'?{works}:action==='empty-trash'?{items:[{id:'37',status:'deleted'}]}:{items:[]};
 const limited=setup({permissions:['WORK_DELETE'],handler});
 await limited.workflow.render(limited.root,'works',{workStatus:'TRASH'});
 assert.doesNotMatch(limited.root.textContent,/선택 항목 영구 삭제/);
 const app=setup({superAdmin:true,handler});
 await app.workflow.render(app.root,'works',{workStatus:'TRASH'});
 const form=button(app.root,'선택 항목 영구 삭제').parent;
 const [check,reason,pw,again]=form.querySelectorAll('input');
 assert.ok(!check.checked);check.checked=true;reason.value='retired';pw.value=again.value='synthetic';
 app.context.confirm=()=>false;await form.onsubmit({preventDefault(){}});
 assert.ok(!app.calls.some(c=>c.action==='empty-trash'));
 app.context.confirm=()=>true;await form.onsubmit({preventDefault(){}});
 const body=JSON.parse(app.calls.find(c=>c.action==='empty-trash').options.body);
 assert.deepEqual(body.items,[{id:'37',version:'5'}]);assert.equal(pw.value,'');assert.equal(again.value,'');
});
