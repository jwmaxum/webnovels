import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {webcrypto} from 'node:crypto';
const file=new URL('../public/js/admin/admin-workflow.js',import.meta.url),source=readFileSync(file,'utf8');
const id='11111111-1111-4111-8111-111111111111';
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.attributes={};this.value='';this.disabled=false;this.checked=false;this.classList={add(){}};}
 append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=[...nodes];this.textContent='';}
 setAttribute(k,v){this.attributes[k]=v;}
 focus(){this.focused=true;}
 querySelectorAll(selector){const tags=selector.split(',');return this.children.flatMap(child=>[...(tags.includes(child.tag)?[child]:[]),...child.querySelectorAll(selector)]);}
 set innerHTML(value){assert.fail('Untrusted HTML must never be used: '+value);}
}
const text=node=>node.textContent+' '+node.children.map(text).join(' ');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const caseItem={id,source:'CONTENT_REVIEW',label:'<script>untrusted</script>',status:'PENDING',target:'WORK:10',createdAt:'2026-10-09T00:00:00Z',
 workflow:{revision:'0',assigneeId:null,priority:'NORMAL',dueAt:null,evidence:'검토 근거',duplicateId:null}};
const workItem={id:'10',title:'작품',state:'PUBLIC',status:'PUBLISHED',version:'1',moderation:'CLEAR',contentType:'NOVEL',episodeCount:2,canTrash:true};
const read=(action)=>({cases:{cases:[caseItem]},assignees:{assignees:[]},appeals:{appeals:[]},accounts:{accounts:[{id,name:'독자',status:'ACTIVE'}]},
 'account-support':{linked:true,emailConfirmed:true,authBlocked:false,status:'ACTIVE'},'work-list':{works:[workItem]},'work-detail':{work:workItem},
 curation:{placements:[]},preview:{placements:[]},audit:{events:[],missingSources:[]}})[action]||{};
function setup({permission,handler,enabled=true}={}){
 const root=new Node('div'),calls=[];let who={userId:id,admin:{role:permission?'SUB_ADMIN':'SUPER_ADMIN',is_active:true,permissions:permission||[]}};
 const context={URL,URLSearchParams,Date,crypto:webcrypto,document:{createElement:t=>new Node(t)},WEBNOVELS_CONFIG:{adminWorkflowEnabled:enabled,adminOperationsEnabled:true},
  WebNovelsAuth:{getActor:()=>who,api:async(url,options)=>{const action=new URL(url,'https://example.test').searchParams.get('action');const call={action,options,url};calls.push(call);return handler?handler(call):read(action);}}};
 context.window=context;vm.createContext(context);vm.runInContext(source,context,{filename:fileURLToPath(file)});
 return {root,calls,context,api:context.AdminWorkflow,setActor:value=>{who=value;}};
}
const findField=(form,label)=>form.querySelectorAll('input,select,textarea').find(x=>x.attributes['aria-label']===label);
const submit=form=>form.onsubmit({preventDefault(){}});
const reason=form=>{findField(form,'조치 사유 (3~500자)').value='자료 확인 완료';};
test('published-work deletion is visible by capability, and both password fields clear on submit',async()=>{
 const limited=setup({permission:['CONTENT_METADATA_READ','CONTENT_MODERATE']});
 await limited.api.render(limited.root,'works',{workId:'10'});
 assert.doesNotMatch(text(limited.root),/발행작 삭제/);
 const done=deferred();
 const t=setup({handler:call=>call.action==='work-trash'?done.promise:read(call.action)});
 await t.api.render(t.root,'works',{workId:'10'});
 const toggle=t.root.querySelectorAll('button').find(node=>node.textContent==='발행작 삭제');
 const form=t.root.querySelectorAll('form').find(f=>findField(f,'삭제 사유 (3~500자)'));
 assert.equal(form.hidden,true);
 toggle.onclick();assert.equal(form.hidden,false);
 findField(form,'삭제 사유 (3~500자)').value='운영 검토 완료';
 const first=findField(form,'관리자 비밀번호 (1차)'),second=findField(form,'관리자 비밀번호 다시 입력 (2차)');
 first.value='test secret';second.value='wrong';
 await submit(form);assert.equal(t.calls.filter(x=>x.action==='work-trash').length,0);
 second.value=first.value;
 const request=submit(form);assert.equal(first.value,'');assert.equal(second.value,'');
 assert.equal(t.calls.filter(x=>x.action==='work-trash').length,1);
 done.resolve({workId:'10',trashedAt:'2026-12-02T00:00:00Z'});await request;
 assert.match(text(t.root),/작품을 휴지통으로 옮겼습니다/);
 const granted=setup({permission:['WORK_DELETE'],handler:call=>call.action==='work-detail'?
   {work:{...workItem,status:'DRAFT',state:'RESTRICTED'}}:read(call.action)});
 await granted.api.render(granted.root,'works',{workId:'10'});
 assert.match(text(granted.root),/발행작 삭제/);
 const draft=setup({handler:()=>({work:{...workItem,status:'DRAFT',state:'PRIVATE',canTrash:false}})});
 await draft.api.render(draft.root,'works',{workId:'10'});
 assert.doesNotMatch(text(draft.root),/발행작 삭제/);
});
test('trashed work detail shows authorized records and opens the linked support case',async()=>{
 const trashedAt='2026-12-02T00:00:00Z',pages={total:1,offset:0,nextOffset:null};
 const app=setup({handler:call=>{
  if(call.action==='work-detail')return {work:{...workItem,state:'TRASH',status:'DRAFT',trashedAt,canTrash:false}};
  if(call.action==='work-trash-context')return {workId:'10',trashedAt,
   audit:{...pages,items:[{id,source:'ADMIN',operator:'관리자',reason:'정리 사유',at:trashedAt}]},
   purchases:{...pages,points:'100',items:[{id,kind:'EPISODE',method:'OWN',points:'100',state:'REVOKED',episodeNumber:3,at:trashedAt}]},
   support:{...pages,items:[{id,title:'연결 문의',status:'OPEN',at:trashedAt}]}};
  return read(call.action);
 }});
 let navigated;
 app.context.AdminOperations={openRoute:path=>{navigated=path;}};
 await app.api.render(app.root,'works',{workId:'10',workStatus:'TRASH'});
 assert.match(text(app.root),/정리 사유/);
 assert.match(text(app.root),/3화 · 소장 · 100P · 열람권 취소/);
 assert.match(text(app.root),/관련 회원 문의 · 1건/);
 const link=app.root.querySelectorAll('a').find(node=>node.textContent==='문의 열기');
 await link.onclick({preventDefault(){}});
 assert.equal(navigated,'/admin/inbox?tab=support&caseId='+id);
});
test('private restore requires a fresh purchase and schedule review, then links to the audit record',async()=>{
 const trashedAt='2026-12-02T00:00:00Z';
 const review={workId:'10',trashedAt,version:'2',reviewToken:'a'.repeat(64),purchaseCount:2,purchasePoints:'220',
  schedules:{pending:1,running:1,cancelled:2,failed:0,published:1,legacy:1,archivedLegacy:0}};
 let restoreAttempts=0,nav;
 function handler(call){
  if(call.action==='work-detail')return {work:{...workItem,trashedAt,state:'TRASH',canTrash:false}};
  if(call.action==='work-trash-context')return {workId:'10',trashedAt};
  if(call.action==='work-restore-check')return review;
  if(call.action==='work-restore'){
   const data=JSON.parse(call.options.body);
   assert.equal(data.confirmed,true);assert.equal(data.reviewToken,review.reviewToken);
   assert.equal(data.reason,'운영 복원 완료');
   if(++restoreAttempts===1)throw Error('RESTORE_REVIEW_CHANGED');
   return {workId:'10',visibility:'PRIVATE',restoredAt:trashedAt};
  }
 }
 const denied=setup({permission:['WORK_DELETE'],handler});
 await denied.api.render(denied.root,'works',{workId:'10'});
 assert.doesNotMatch(text(denied.root),/구매·예약 상태 확인/);
 const t=setup({handler});
 const named=label=>t.root.querySelectorAll('button').find(node=>node.textContent===label);
 const options={workId:'10',workStatus:'TRASH',workSearch:'작품',offset:30,onNavigate:(page,state)=>{nav={page,state};}};
 await t.api.render(t.root,'works',options);
 assert.equal(named('비공개로 복원'),undefined);
 await named('구매·예약 상태 확인').onclick();
 assert.match(text(t.root),/구매 2건 · 장부 차감 220P/);
 assert.match(text(t.root),/처리 중 1건/);
 assert.equal(named('비공개로 복원'),undefined);
 review.schedules.running=0;
 await named('구매·예약 상태 확인').onclick();
 let form=t.root.querySelectorAll('form')[0];
 findField(form,'복원 사유 (3~500자)').value='운영 복원 완료';
 await submit(form);assert.equal(restoreAttempts,0);
 form.querySelectorAll('input')[0].checked=true;
 await submit(form);
 assert.match(text(t.root),/상태가 변경되었습니다/);
 assert.equal(named('비공개로 복원'),undefined);
 review.reviewToken='b'.repeat(64);
 await named('구매·예약 상태 확인').onclick();
 form=t.root.querySelectorAll('form')[0];
 assert.equal(findField(form,'복원 사유 (3~500자)').value,'운영 복원 완료');
 assert.equal(form.querySelectorAll('input')[0].checked,false);
 form.querySelectorAll('input')[0].checked=true;
 await submit(form);assert.equal(restoreAttempts,2);
 assert.match(text(t.root),/비공개로 복원했습니다/);
 await named('관련 감사 기록').onclick();
 assert.equal(nav.page,'audit');assert.equal(nav.state.target,'WORK:10');
 await named('목록으로 돌아가기').onclick();
 assert.equal(nav.page,'works');assert.equal(nav.state.workId,undefined);
 assert.equal(nav.state.workStatus,'TRASH');assert.equal(nav.state.offset,30);assert.equal(nav.state.workSearch,'작품');
});
test('work directory retains filter controls and page after inspecting a record',async()=>{
 const t=setup();
 const buttonNamed=label=>t.root.querySelectorAll('button').find(n=>n.textContent===label);
 const request=()=>new URL(t.calls.at(-1).url,'https://example.test').searchParams;
 await t.api.render(t.root,'works',{workSearch:'판타지',workStatus:'PUBLIC',offset:30});
 assert.match(text(t.root),/2페이지/);
 await buttonNamed('작품 상세').onclick();
 assert.equal(request().get('action'),'work-detail');assert.equal(request().get('workId'),'10');
 assert.equal(request().get('q'),null);
 assert.match(text(t.root),/등록 회차/);
 await buttonNamed('목록으로 돌아가기').onclick();
 assert.deepEqual([...request()], [['action','work-list'],['q','판타지'],['status','PUBLIC'],['offset','30']]);
 const form=t.root.querySelectorAll('form')[0];
 assert.equal(findField(form,'작품명·작가·작품 ID').value,'판타지');
 assert.equal(findField(form,'작품 상태').value,'PUBLIC');
 findField(form,'작품 상태').value='TRASH';
 await submit(form);
 assert.equal(request().get('status'),'TRASH');assert.equal(request().get('offset'),'0');
 await buttonNamed('초기화').onclick();
 assert.equal(request().get('status'),'ALL');assert.equal(request().get('q'),'');
});
test('read-only cases render untrusted text, metadata and paging without mutation or private draft controls',async()=>{
 const t=setup({permission:['CASE_READ']});await t.api.render(t.root,'cases');
 assert.match(text(t.root),/<script>untrusted<\/script>/);assert.equal(t.root.querySelectorAll('form').length,0);
 assert.ok(t.calls.every(x=>!x.options));
 const disabled=setup({enabled:false});await disabled.api.render(disabled.root,'cases');assert.equal(disabled.calls.length,0);
});
test('lost response retries the frozen request UUID and payload once, disabling edits during uncertain outcome',async()=>{
 let attempts=0;
 const t=setup({handler:call=>{if(call.options){if(++attempts===1)throw Error('NETWORK_LOST');return {saved:true};}return read(call.action);}});
 await t.api.render(t.root,'cases');const form=t.root.querySelectorAll('form')[0];reason(form);
 await submit(form);const save=form.querySelectorAll('button')[0];assert.match(save.textContent,/같은 요청/);
 assert.ok(form.querySelectorAll('input,select,textarea').every(x=>x.disabled));
 findField(form,'검토 근거 (3~2000자)').value='DOM 조작으로 변경';await submit(form);
 const writes=t.calls.filter(x=>x.options);assert.equal(writes.length,2);assert.equal(writes[0].options.body,writes[1].options.body);
 assert.equal(JSON.parse(writes[0].options.body).assigneeId,null);assert.equal(JSON.parse(writes[0].options.body).revision,'0');
});
test('concurrent submit is suppressed; conflict keeps user input and offers an explicit refresh',async()=>{
 const pending=deferred();const t=setup({handler:call=>call.options?pending.promise:read(call.action)});await t.api.render(t.root,'cases');
 const form=t.root.querySelectorAll('form')[0];reason(form);const first=submit(form);await submit(form);assert.equal(t.calls.filter(x=>x.options).length,1);
 pending.reject(Object.assign(Error('CASE_CONFLICT'),{status:409,code:'CASE_CONFLICT'}));await first;
 assert.equal(findField(form,'조치 사유 (3~500자)').value,'자료 확인 완료');assert.match(text(form),/최신 상태 불러오기/);
});
test('late reads and mutations cannot repopulate a different account or navigation; reset clears manuscript',async()=>{
 const pending=deferred();const t=setup({handler:call=>call.action==='cases'?pending.promise:read(call.action)});
 const first=t.api.render(t.root,'cases');await t.api.render(t.root,'audit');pending.resolve(read('cases'));await first;assert.doesNotMatch(text(t.root),/untrusted/);
 const delayed=deferred();const u=setup({handler:call=>call.options?delayed.promise:read(call.action)});await u.api.render(u.root,'cases');
 const form=u.root.querySelectorAll('form')[0];reason(form);const save=submit(form);u.setActor({userId:'different',admin:{role:'SUPER_ADMIN'}});u.api.reset();delayed.resolve({saved:true});await save;assert.equal(u.root.children.length,0);
 const p=setup({handler:call=>call.options?{draft:{title:'PRIVATE TITLE',revision:'1',content:'PRIVATE BODY'}}:read(call.action)});await p.api.render(p.root,'cases');
 const draft=p.root.querySelectorAll('form').at(-1);reason(draft);findField(draft,'작가가 전달한 초안 UUID').value=id;await submit(draft);assert.match(text(p.root),/PRIVATE BODY/);p.api.reset();assert.equal(p.root.children.length,0);
});
test('appeal review and followup are separate forms; account support does not send recovery email',async()=>{
 const t=setup({handler:call=>call.action==='appeals'?{appeals:[{id,source:'WORK_MODERATION',sourceId:id,status:'ACCEPTED',reason:'이의 제기',targetVersion:'2'}]}:read(call.action)});
 await t.api.render(t.root,'appeals');const form=t.root.querySelectorAll('form')[0];reason(form);await submit(form);
 assert.equal(t.calls.find(x=>x.options).action,'appeal-followup');assert.equal(JSON.parse(t.calls.find(x=>x.options).options.body).decision,'MAINTAIN');
 const u=setup({permission:['ACCOUNTS_READ']});await u.api.render(u.root,'accounts');assert.equal(u.root.querySelectorAll('form').length,0);assert.match(text(u.root),/비밀번호 재설정/);
 await u.root.querySelectorAll('button').find(x=>x.textContent==='연결·복구 상태 확인').onclick();assert.match(text(u.root),/이메일 인증 확인/);assert.ok(u.calls.every(x=>!x.options));
});
test('curation preview uses server projection and its save carries UTC interval, slot and revision',async()=>{
 const t=setup({handler:call=>call.action==='preview'?{placements:[{slot:'HOME_SPOTLIGHT',position:1,work:{id:'10',title:'<img onerror=bad>'}}]}:call.options?{saved:true}:read(call.action)});
 await t.api.render(t.root,'curation');await t.root.querySelectorAll('button').find(x=>x.textContent==='미리보기').onclick();assert.match(text(t.root),/<img onerror=bad>/);assert.equal(t.root.querySelectorAll('a')[0].href,'/works/10');
 const form=t.root.querySelectorAll('form')[0];reason(form);await submit(form);const data=JSON.parse(t.calls.find(x=>x.options).options.body);
 assert.equal(data.revision,'0');assert.equal(data.slot,'HOME_RECOMMENDED');assert.match(data.startsAt,/Z$/);assert.ok(Date.parse(data.endsAt)>Date.parse(data.startsAt));assert.equal(data.workId,'10');
});
test('workflow source, paging and audit links delegate navigation while detached controls stay inactive',async()=>{
 const t=setup({permission:['CASE_READ','AUDIT_READ'],handler:call=>call.action==='cases'?{cases:[caseItem],nextOffset:100}:read(call.action)}),routes=[];
 await t.api.render(t.root,'cases',{offset:50,onNavigate:(page,options)=>routes.push({page,source:options.source,offset:options.offset,target:options.target})});
 const controls=['작품 댓글 신고','다음 페이지','관련 감사 기록'].map(label=>t.root.querySelectorAll('button').find(node=>node.textContent===label));
 assert.ok(controls.every(Boolean));const reads=t.calls.length;
 for(const control of controls)await control.onclick();
 assert.deepEqual(routes,[{page:'cases',source:'COMMENT_REPORT',offset:0,target:undefined},{page:'cases',source:undefined,offset:100,target:undefined},{page:'audit',source:undefined,offset:0,target:'CONTENT_REVIEW:'+id}]);
 assert.equal(t.calls.length,reads,'outer navigation owns the next load');
 t.api.reset();for(const control of controls)await control.onclick();assert.equal(routes.length,3,'reset invalidates old navigation controls');
 const account=setup({permission:['ACCOUNTS_READ']});await account.api.render(account.root,'accounts',{externalAccountTabs:true});
 assert.ok(!account.root.querySelectorAll('button').some(node=>['독자','작가'].includes(node.textContent)),'the outer member tabs replace duplicate inner tabs');
});
test('six primary admin menus preserve legacy workflow links, canonical filters and settlement/role console',async()=>{
 const t=setup();const nodes=Object.fromEntries(['adminOperationsContent','adminOperationsShell','adminOperationsNav','view-admin-cms','adminConsoleIdentity'].map(id=>[id,new Node('div')]));
 t.context.document.getElementById=id=>nodes[id];t.context.location=new URL('https://example.test/admin');
 t.context.history={pushState(_state,_title,path){t.context.location=new URL(path,t.context.location);},replaceState(_state,_title,path){t.context.location=new URL(path,t.context.location);}};
 const consoleCalls=[];t.context.AdminConsole={reset(){},render:async(root,page)=>consoleCalls.push(page)};t.context.VirtualAccounts={reset(){},render(){}};
 vm.runInContext(readFileSync(new URL('../public/js/admin/admin-navigation.js',import.meta.url),'utf8'),t.context);
 vm.runInContext(readFileSync(new URL('../public/js/admin/admin-operations.js',import.meta.url),'utf8'),t.context);
 for(const tab of ['review','comments','authors','works','curation','audit'])await t.context.AdminOperations.navigate(tab,false);
 assert.ok(t.calls.some(c=>c.url.includes('action=cases&source=COMMENT_REPORT')));assert.ok(t.calls.some(c=>c.url.includes('action=accounts&kind=author')));
 for(const tab of ['subadmins','settlements','episodes'])await t.context.AdminOperations.navigate(tab,false);
 assert.deepEqual(consoleCalls,['roles','settlements','episodes']);
 assert.deepEqual(nodes.adminOperationsNav.querySelectorAll('a').map(node=>node.textContent),['운영 홈','콘텐츠·전시','회원 관리','결제·정산','통합처리함','설정']);
 await t.context.AdminOperations.navigate('/admin/inbox?tab=cases&source=REPORT&offset=50',false);
 assert.ok(t.calls.some(call=>{const url=new URL(call.url,t.context.location);return url.searchParams.get('action')==='cases'&&url.searchParams.get('source')==='REPORT'&&url.searchParams.get('offset')==='50';}));
 await t.context.AdminOperations.navigate('/admin/settings?tab=audit&target=WORK%3A10&offset=50');
 assert.equal(t.context.location.pathname,'/admin/settings');assert.equal(t.context.location.searchParams.get('target'),'WORK:10');
 const audit=new URL(t.calls.at(-1).url,t.context.location);assert.equal(audit.searchParams.get('action'),'audit');assert.equal(audit.searchParams.get('target'),'WORK:10');assert.equal(audit.searchParams.get('offset'),'50');
 t.context.AdminOperations.reset();assert.equal(nodes.adminOperationsContent.children.length,0);
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const loader=readFileSync(new URL('../public/js/core/role-modules.js',import.meta.url),'utf8');
 const workflow=loader.indexOf('/js/admin/admin-workflow.js');assert.ok(workflow>=0 && workflow<loader.indexOf('/js/admin/admin-operations.js'));
 const navigation=loader.indexOf('/js/admin/admin-navigation.js');assert.ok(navigation>=0 && navigation<loader.indexOf('/js/admin/admin-operations.js'));
});

test('work list hides the entire work only after a password and clears the input immediately',async()=>{
 const t=setup();await t.api.render(t.root,'works',{});
 const toggle=t.root.querySelectorAll('button').find(n=>n.textContent==='작품 전체 숨김');
 toggle.onclick();
 const f=t.root.querySelectorAll('form').find(n=>findField(n,'현재 관리자 비밀번호'));
 findField(f,'숨김 또는 해제 사유 (3~500자)').value='관리자 검토 중';
 await submit(f);assert.equal(t.calls.filter(x=>x.action==='moderate').length,0);
 const password=findField(f,'현재 관리자 비밀번호');password.value='synthetic';
 const pending=submit(f);assert.equal(password.value,'');await pending;
 assert.equal(JSON.parse(t.calls.find(x=>x.action==='moderate').options.body).decision,'RESTRICT');
});
