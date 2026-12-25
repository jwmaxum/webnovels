import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const files=Object.fromEntries(['admin-navigation','admin-operations','admin-display'].map(name=>[name,readFileSync(new URL('../public/js/admin/'+name+'.js',import.meta.url),'utf8')]));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
class Node{
  constructor(tag='div'){
    this.tag=tag;this.tagName=tag.toUpperCase();this.children=[];this._text='';this.attributes={};this.dataset={};this.value='';this.hidden=false;this.disabled=false;this.events={};
    this.classList={add:(...names)=>this.classes(names,true),remove:(...names)=>this.classes(names,false),contains:name=>(this.className||'').split(/\s+/).includes(name),toggle:(name,force)=>{const yes=force??!this.classList.contains(name);this.classes([name],yes);return yes;}};
  }
  classes(names,add){const classes=new Set((this.className||'').split(/\s+/).filter(Boolean));for(const name of names)add?classes.add(name):classes.delete(name);this.className=[...classes].join(' ');}
  set textContent(value){this._text=String(value??'');this.children=[];}get textContent(){return this._text+this.children.map(node=>node.textContent).join(' ');}
  set innerHTML(_){assert.fail('Shell must use text nodes, never HTML strings');}
  append(...nodes){for(const node of nodes){node.parentNode=this;this.children.push(node);}}appendChild(node){this.append(node);return node;}
  replaceChildren(...nodes){this._text='';this.children=[];this.append(...nodes);}
  setAttribute(key,value){this.attributes[key]=String(value);if(key==='id')this.id=String(value);if(key==='class')this.className=String(value);if(key==='href')this.href=String(value);if(key.startsWith('data-'))this.dataset[key.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=String(value);}
  getAttribute(key){return this.attributes[key]??null;}removeAttribute(key){delete this.attributes[key];}
  addEventListener(type,handler){(this.events[type]??=[]).push(handler);}removeEventListener(type,handler){this.events[type]=(this.events[type]||[]).filter(item=>item!==handler);}
  async fire(type,extra={}){const event={target:this,currentTarget:this,preventDefault(){},...extra};const result=this['on'+type]?.(event);for(const handler of this.events[type]||[])await handler(event);return result;}
  focus(options){this.focused=true;this.focusOptions=options;this.focusCount=(this.focusCount||0)+1;}contains(node){return node===this||this.children.some(child=>child.contains(node));}
  matches(selector){
    const found=selector.match(/^(?<tag>[a-z]+)?(?<klass>\.[\w-]+)?(?:\[(?<attr>[\w-]+)(?:=["']?(?<value>[^\]"']+)["']?)?\])?$/i);
    if(!found)return selector[0]==='#'&&this.id===selector.slice(1);
    const {tag,klass,attr,value}=found.groups;
    return (!tag||this.tag===tag)&&(!klass||this.classList.contains(klass.slice(1)))&&(!attr||this.getAttribute(attr)!==null)&&(value===undefined||this.getAttribute(attr)===value);
  }
  querySelectorAll(selector){const choices=selector.split(',').map(value=>value.trim());return this.children.flatMap(child=>[...(choices.some(choice=>child.matches(choice))?[child]:[]),...child.querySelectorAll(selector)]);}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
}
function setup({permissions,operations=true,workflow=true,onModule,handler}={}){
  const ids=['adminOperationsContent','adminOperationsShell','adminOperationsNav','view-admin-cms','adminConsoleIdentity','adminSectionTabs','adminBreadcrumbs','adminWorkspaceHeading','adminWorkspaceDescription','adminGlobalSearch','adminGlobalSearchInput','adminGlobalSearchResults'];
  const nodes=Object.fromEntries(ids.map(id=>{const node=new Node(id==='adminGlobalSearch'?'form':id==='adminGlobalSearchInput'?'input':'div');node.id=id;return [id,node];}));
  nodes.adminGlobalSearchInput.type='search';nodes.adminGlobalSearch.append(nodes.adminGlobalSearchInput);nodes.adminGlobalSearchResults.hidden=true;
  let actor={userId:'admin-a',accountServiceReady:true,admin:{role:permissions?'SUB_ADMIN':'SUPER_ADMIN',permissions:permissions||[],nickname:'운영자'}};
  const calls=[],moduleCalls=[],resetCalls=[],historyCalls=[],legacyCalls=[];
  const location={origin:'https://webnovels.uk',pathname:'/admin',search:'',hash:''};
  const update=(kind,state,title,path)=>{const url=new URL(path,location.origin);Object.assign(location,{pathname:url.pathname,search:url.search,hash:url.hash});historyCalls.push({kind,path:url.pathname+url.search,state});};
  const context={URL,URLSearchParams,Date,location,history:{pushState:(...args)=>update('push',...args),replaceState:(...args)=>update('replace',...args)},
    document:{createElement:tag=>new Node(tag),getElementById:id=>nodes[id]||Object.values(nodes).flatMap(node=>[node,...node.querySelectorAll('[id]')]).find(node=>node.id===id)||null},
    WEBNOVELS_CONFIG:{adminOperationsEnabled:operations,adminWorkflowEnabled:workflow},
    WebNovelsAuth:{getActor:()=>actor,api:async(url,options)=>{calls.push({url,options});return handler?handler(url,options):{works:0,readers:0,authors:0,pendingReviews:0,pendingReports:0,failedSchedules:0,cases:[],accounts:[],appeals:[],events:[]};}},
    switchAdminSubTab:(...args)=>legacyCalls.push(args),loadAdminDashboard:()=>legacyCalls.push(['dashboard'])};
  function module(name,hasPage=true){return {active:()=>true,reset:()=>resetCalls.push(name),render:async(root,pageOrOptions,options)=>{
    const call={name,page:hasPage?pageOrOptions:name,options:hasPage?options:pageOrOptions,root};moduleCalls.push(call);
    if(onModule)await onModule(call);
    if(!call.options?.isCurrent||call.options.isCurrent()){root.replaceChildren();root.textContent='MODULE '+name+' '+call.page;}
  }};}
  Object.assign(context,{AdminWorkflow:{...module('workflow'),active:()=>workflow},AdminConsole:module('console'),AdminRecovery:module('recovery',false),AdminBetaOperations:module('beta',false),VirtualAccounts:module('virtual',false)});
  context.window=context;vm.createContext(context);for(const [name,source]of Object.entries(files))vm.runInContext(source,context,{filename:name+'.js'});
  return {context,nodes,calls,moduleCalls,resetCalls,historyCalls,legacyCalls,api:context.AdminOperations,setActor:value=>{actor=value;},location};
}
const navLinks=app=>app.nodes.adminOperationsNav.querySelectorAll('a,button');
const last=app=>app.moduleCalls.at(-1);
const denied=app=>assert.match(app.nodes.adminOperationsContent.textContent,/권한|접근/);

test('operations home links all four count cards to their corresponding pending lists',async()=>{
  const queues={publicationChanges:0,support:2,deposits:4,payouts:1};
  const app=setup({handler:url=>url.endsWith('/work-queues')?{queues}:{works:8}});
  app.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  app.context.AdminCryptoFinance={render:async(root,options)=>{root.cryptoOptions=options;}};
  await app.api.openRoute('/admin',false);
  const root=app.nodes.adminOperationsContent;
  const cards=root.querySelectorAll('a').slice(0,4);
  assert.deepEqual(cards.map(card=>[card.href,card.querySelector('strong')?.textContent]),[
    ['/admin/inbox?tab=cases&source=CONTENT_REVIEW&status=PENDING','0건'],
    ['/admin/inbox?tab=support&status=NEEDS_ACTION','2건'],
    ['/admin/finance?tab=reconciliation&status=PENDING_REVIEW','4건'],
    ['/admin/finance?tab=payouts&status=PAYOUT_REQUESTED','1건']
  ]);
  const click={preventDefault(){}};
  await cards[0].onclick(click);
  assert.equal(last(app).options.pendingChanges,true);
  await app.api.openRoute('/admin',false);
  await cards[1].onclick(click);
  assert.equal(last(app).options.needsAction,true);
  await cards[2].onclick(click);
  assert.equal(root.cryptoOptions.tab,'reconciliation');
  assert.equal(root.cryptoOptions.pendingOnly,true);
  await cards[3].onclick(click);
  assert.equal(last(app).page,'settlements');
  assert.equal(last(app).options.pendingPayouts,true);
  assert.equal(app.location.search,'?tab=payouts&status=PAYOUT_REQUESTED');
  await app.api.openRoute('/admin/finance?tab=payouts',false);
  assert.equal(last(app).options.pendingPayouts,false);
});

test('a failed or late queue response does not show fictitious zero counts or stale financial data',async()=>{
  const response=deferred();
  let loads=0;
  const app=setup({
    permissions:['OPERATIONS_READ','CASE_READ'],
    handler:url=>url.endsWith('/work-queues')?(++loads===1?Promise.reject(Error('offline')):response.promise):{works:8}
  });
  app.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  await app.api.openRoute('/admin',false);
  const root=app.nodes.adminOperationsContent;
  assert.match(root.textContent,/처리 대기 건수를 불러오지 못했습니다/);
  assert.doesNotMatch(root.textContent,/0건/);
  const retry=root.querySelectorAll('button').find(button=>button.textContent==='다시 불러오기');
  const loaded=retry.onclick();
  await app.api.openRoute('/admin/inbox?tab=support',false);
  response.resolve({queues:{support:999,deposits:800}});await loaded;
  assert.doesNotMatch(root.textContent,/999|800/);
  await app.api.openRoute('/admin',false);
  assert.match(root.textContent,/999건/);
  assert.doesNotMatch(root.textContent,/800건/);
});

test('policy queue opens the exact publication history and only grants links to policy readers',async()=>{
  const terms='31a2d102-2e04-48d9-a7b0-ed9452d84952',refund='01fcfb04-2f1c-421e-8b17-21cb4a16ed45';
  const items=[{policyType:'TERMS',versionLabel:'terms-current',publicationId:terms,unconfirmed:1,unresolvedMismatch:0},
    {policyType:'REFUND',versionLabel:'refund-current',publicationId:refund,unconfirmed:0,unresolvedMismatch:1}];
  const handler=url=>{
    if(url.endsWith('/policy-verification-queue'))return {items};
    if(url.startsWith('/api/v2/admin/cms/policy-checks?')){
      const params=new URL(url,'https://webnovels.uk').searchParams,id=params.get('publicationId');
      return {items:id?[{publicationId:id,policyType:id===terms?'TERMS':'REFUND',expectedVersion:id===terms?'terms-current':'refund-current',
        result:id===terms?'UNAVAILABLE':'MISMATCH',publishedAt:'2026-12-03T00:00:00Z'}]:[]};
    }
    if(url.startsWith('/api/v2/admin/cms/policies'))throw Error('Separate policy list unavailable');
    return {queues:{},works:8};
  };
  const app=setup({permissions:['OPERATIONS_READ'],handler});app.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  const root=app.nodes.adminOperationsContent;
  await app.api.openRoute('/admin',false);
  const table=root.querySelector('table.admin-policy-queue');
  assert.equal(table.hidden,false);
  assert.equal(table.querySelectorAll('tbody')[0].children.length,5);
  assert.match(table.textContent,/terms-current.*1건.*0건/);
  assert.match(table.textContent,/refund-current.*0건.*1건/);
  const [pending,mismatch]=table.querySelectorAll('a');
  assert.match(pending.getAttribute('aria-label'),/이용약관 terms-current 미확인 1건/);
  assert.match(mismatch.getAttribute('aria-label'),/환불정책 refund-current 미해결 불일치 1건/);
  const click={preventDefault(){}};
  await mismatch.onclick(click);
  assert.equal(app.location.search,'?tab=pages&publicationId='+refund+'&policyResult=MISMATCH');
  const historyRequest=()=>app.calls.filter(call=>call.url.startsWith('/api/v2/admin/cms/policy-checks?')).at(-1).url;
  assert.equal(historyRequest(),'/api/v2/admin/cms/policy-checks?result=MISMATCH&offset=0&publicationId='+refund);
  assert.match(root.textContent,/refund-current/);assert.doesNotMatch(root.textContent,/terms-current/);
  const heading=root.querySelector('#adminPolicyCheckHistoryHeading');
  assert.equal(heading.textContent,'정책 발행·공개 확인 이력');
  assert.equal(heading.focused,true);assert.equal(root.focusCount,undefined);
  await app.api.openRoute(app.location.pathname+app.location.search,false);
  assert.match(historyRequest(),new RegExp(refund+'$'));
  await pending.onclick(click);
  assert.equal(historyRequest(),'/api/v2/admin/cms/policy-checks?result=ALL&offset=0&publicationId='+terms);
  assert.match(root.textContent,/조회 실패/);
  const viewAll=root.querySelectorAll('a').find(node=>node.textContent==='전체 정책 발행 이력 보기');
  await viewAll.onclick(click);
  assert.equal(app.location.search,'?tab=pages');

  const restricted=setup({permissions:['DASHBOARD'],handler});restricted.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  await restricted.api.openRoute('/admin',false);
  assert.ok(restricted.calls.every(call=>!call.url.endsWith('/policy-verification-queue')));
  await restricted.api.openRoute(mismatch.href,false);denied(restricted);
  assert.equal(app.context.AdminNavigation.parse('/admin/content?tab=pages&publicationId=bad').valid,false);
  assert.equal(app.context.AdminNavigation.parse('/admin/content?tab=pages&policyResult=UNKNOWN').valid,false);
  assert.equal(app.context.AdminNavigation.parse('/admin/content?tab=works&publicationId='+terms).href,'/admin/content?tab=works');
});

test('policy queue keeps an unavailable response distinct from zero counts',async()=>{
  const app=setup({handler:url=>{
    if(url.endsWith('/policy-verification-queue'))throw Error('offline');
    return {queues:{},works:8};
  }});
  app.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  await app.api.openRoute('/admin',false);
  const root=app.nodes.adminOperationsContent;
  assert.match(root.textContent,/정책 공개 확인 건수를 불러오지 못했습니다/);
  assert.ok(root.querySelector('table.admin-policy-queue').hidden);
  assert.doesNotMatch(root.textContent,/0건/);
});

test('production settings exclude sandbox tools and a missing live module offers a retry on the same ledger',async()=>{
  const app=setup(),root=app.nodes.adminOperationsContent;
  app.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  app.context.AdminTopups={leave(){},render:()=>assert.fail('unexpected TEST payments')};
  await app.api.openRoute('/admin/settings?tab=service',false);
  assert.match(root.textContent,/작품 발행 정책/);
  assert.doesNotMatch(app.nodes.adminSectionTabs.textContent,/제한된 시험 도구/);
  await app.api.openRoute('/admin/settings?tab=tools',false);denied(app);
  await app.api.openRoute('/admin/finance?tab=refunds',false);
  assert.equal(app.location.search,'?tab=payments');
  assert.doesNotMatch(app.nodes.adminSectionTabs.textContent,/환불·포인트/);
  assert.match(root.textContent,/금융 원장을 불러오지 못했습니다/);
  app.context.AdminCryptoFinance={render:async(host,options)=>{host.textContent='live '+options.tab;}};
  await root.querySelector('button').onclick();assert.equal(root.textContent,'live payments');
});

test('primary navigation has exactly six accessible groups with a single current group',async()=>{
  const app=setup();await app.api.openRoute('/admin/content?tab=works',false);
  const links=navLinks(app);
  assert.equal(links.length,6);
  assert.deepEqual(links.map(node=>node.textContent),['운영 홈','콘텐츠·전시','회원 관리','결제·정산','통합처리함','설정']);
  assert.equal(links.filter(node=>node.getAttribute('aria-current')==='page').length,1);
  assert.equal(links.find(node=>node.getAttribute('aria-current')==='page').textContent,'콘텐츠·전시');
  assert.equal(last(app).page,'works');assert.equal(app.nodes.adminOperationsShell.hidden,false);
  assert.ok(app.nodes.adminConsoleIdentity.textContent.includes('운영자'));
});

test('copyright review opens a work and supports a controlled republish or password-confirmed deletion',async()=>{
  const saved=[];
  let pending=2;
  const handler=(url,options)=>{
    if(url.includes('action=copyright-list&')&&!url.includes('workId=')){
      return {items:[{workId:'42',title:'Reported work',pendingCount:pending,latestAt:'2026-12-03T02:40:00Z'}]};
    }
    if(url.includes('action=copyright-list&'))return {work:{workId:'42',title:'Reported work',workVersion:'7',pendingCount:pending,canRepublish:true,canDelete:true},
      reports:[{reportId:'receipt',reporterType:'GUEST',contactEmail:'reporter@example.test',relationship:'RIGHTS_HOLDER',details:'Reported passage and original work'}]};
    if(/action=copyright-(republish|delete)$/.test(url)){
      saved.push(JSON.parse(options.body));pending=0;
      const deleting=url.endsWith('-delete');return {saved:true,workId:'42',decision:deleting?'DELETE':'REPUBLISH',visible:!deleting};
    }
    return {works:8};
  };
  const app=setup({handler});app.context.crypto=globalThis.crypto;
  const root=app.nodes.adminOperationsContent;
  await app.api.openRoute('/admin/inbox?tab=copyright',false);
  await root.querySelectorAll('a').find(link=>link.textContent==='Reported work').onclick({preventDefault(){}});
  assert.match(root.textContent,/회신용 이메일 reporter@example.test/);
  assert.match(root.textContent,/미처리 신고 2건/);
  const [republish,deletion]=root.querySelectorAll('form');
  republish.querySelector('textarea').value='원본과 비교하여 재게시 결정';
  await republish.onsubmit({preventDefault(){}});
  assert.match(root.textContent,/작품을 다시 게시했습니다/);
  assert.equal(saved[0].workId,'42');assert.equal(saved[0].version,'7');assert.equal(saved[0].password,undefined);
  pending=2;await app.api.openRoute('/admin/inbox?tab=copyright&workId=42',false);
  const deleteForm=root.querySelectorAll('form')[1];
  const passwords=deleteForm.querySelectorAll('input');
  deleteForm.querySelector('textarea').value='저작권 침해 사실 확인';
  passwords[0].value='test-password';passwords[1].value='mismatch';
  await deleteForm.onsubmit({preventDefault(){}});assert.equal(saved.length,1);
  passwords[1].value='test-password';
  await deleteForm.onsubmit({preventDefault(){}});
  assert.equal(saved[1].passwordConfirmation,'test-password');
  assert.match(root.textContent,/작품을 휴지통으로 옮겼습니다/);
  assert.equal(passwords[0].value,'');
  assert.ok(deletion);
  const deniedApp=setup({permissions:['CASE_READ'],handler});
  await deniedApp.api.openRoute('/admin/inbox?tab=copyright',false);
  denied(deniedApp);assert.equal(deniedApp.calls.length,0);
});
test('work detail navigation, explicit list return and browser history keep the same filters and page',async()=>{
  const app=setup();
  await app.api.openRoute('/admin/content?tab=works&offset=30&status=TRASH&q=Fantasy%2FStory',false);
  const list=app.location.pathname+app.location.search;
  const original=last(app).options;
  assert.deepEqual([original.workSearch,original.workStatus,original.offset,original.workId],['Fantasy/Story','TRASH',30,undefined]);
  await original.onNavigate('works',{...original,workId:'10'});
  const detail=app.location.pathname+app.location.search;
  assert.notEqual(detail,list);
  assert.deepEqual([last(app).options.workSearch,last(app).options.workStatus,last(app).options.offset,last(app).options.workId],['Fantasy/Story','TRASH',30,'10']);
  await app.api.refresh();
  assert.equal(last(app).options.workId,'10');
  await last(app).options.onNavigate('works',{...last(app).options,workId:undefined});
  assert.equal(app.location.pathname+app.location.search,list);
  await app.api.openRoute(detail,false);
  assert.equal(last(app).options.workId,'10');
  await app.api.openRoute(list,false);
  assert.deepEqual([last(app).options.workSearch,last(app).options.workStatus,last(app).options.offset,last(app).options.workId],['Fantasy/Story','TRASH',30,undefined]);
});

test('member kind and sub-tabs are permission filtered while explicit denied routes never fall back',async()=>{
  const app=setup({permissions:['CREATOR_MGMT']});
  await app.api.openRoute('/admin',false);
  assert.equal(last(app).page,'accounts');assert.equal(last(app).options.accountKind,'author');
  assert.deepEqual(navLinks(app).map(node=>node.textContent),['회원 관리']);
  assert.deepEqual(app.nodes.adminSectionTabs.querySelectorAll('a').map(node=>node.textContent),['작가']);
  const count=app.moduleCalls.length;
  await app.api.openRoute('/admin/members?kind=reader',false);
  assert.equal(app.moduleCalls.length,count);assert.equal(app.calls.length,0);denied(app);
  await app.api.openRoute('/admin/users',false);assert.equal(app.moduleCalls.length,count);denied(app);
  await app.api.openRoute('/admin/members',false);assert.equal(last(app).options.accountKind,'author');
  const auditor=setup({permissions:['AUDIT_READ']});await auditor.api.openRoute('/admin/settings',false);
  assert.equal(last(auditor).page,'audit');
  const before=auditor.moduleCalls.length;await auditor.api.openRoute('/admin/settings?tab=roles',false);assert.equal(auditor.moduleCalls.length,before);denied(auditor);
});

test('comment-only reviewers get a working inbox link while explicit other sources stay denied',async()=>{
  const app=setup({permissions:['COMMENT_REPORT']});await app.api.openRoute('/admin/inbox',false);
  assert.equal(last(app).page,'cases');assert.equal(last(app).options.source,'COMMENT_REPORT');
  const primary=navLinks(app).find(node=>node.textContent==='통합처리함');assert.ok(primary);
  assert.equal(new URL(primary.href,app.location.origin).searchParams.get('source'),'COMMENT_REPORT');
  const cases=app.nodes.adminSectionTabs.querySelectorAll('a').find(node=>node.href.includes('tab=cases'));
  assert.equal(new URL(cases.href,app.location.origin).searchParams.get('source'),'COMMENT_REPORT');
  const count=app.moduleCalls.length;await app.api.openRoute('/admin/inbox?tab=cases&source=CONTENT_REVIEW',false);
  assert.equal(app.moduleCalls.length,count);denied(app);
});

test('navigation delivers supported safe route filters to the matching leaf module only',async()=>{
  const app=setup();
  await app.api.openRoute('/admin/inbox?tab=cases&source=COMMENT_REPORT&offset=20&workId=10',false);
  assert.equal(last(app).page,'cases');assert.equal(last(app).options.source,'COMMENT_REPORT');
  assert.equal(last(app).options.workId,undefined,'an unsupported API filter is not forwarded');
  await app.api.openRoute('/admin/members?kind=author&offset=50',false);
  assert.equal(last(app).page,'accounts');assert.equal(last(app).options.accountKind,'author');assert.equal(String(last(app).options.offset),'50');
  await app.api.openRoute('/admin/settings?tab=audit&target=WORK%3A10&offset=50',false);
  assert.equal(last(app).page,'audit');assert.equal(last(app).options.target,'WORK:10');assert.equal(String(last(app).options.offset),'50');
  await app.api.openRoute('/admin/content?tab=works',false);
  assert.equal(last(app).page,'works');assert.equal(last(app).options.target,undefined);assert.equal(last(app).options.accountKind,undefined);
});

test('leaf workflow links navigate through canonical routes with supported filters',async()=>{
  const app=setup();await app.api.openRoute('/admin/content?tab=works',false);
  assert.equal(typeof last(app).options.onNavigate,'function');
  await last(app).options.onNavigate('audit',{target:'WORK:10',offset:50});
  assert.equal(last(app).page,'audit');assert.equal(last(app).options.target,'WORK:10');assert.equal(last(app).options.offset,50);
  assert.equal(app.historyCalls.at(-1).path,'/admin/settings?tab=audit&target=WORK%3A10&offset=50');
  await app.api.refresh();assert.equal(last(app).options.target,'WORK:10');assert.equal(last(app).options.offset,50);
});

test('legacy routes replace canonical URLs and ordinary changes push one canonical history entry',async()=>{
  const app=setup();Object.assign(app.location,{pathname:'/admin/comments',search:'?caseId=10'});
  await app.api.openRoute('/admin/comments?caseId=10',false);
  assert.equal(last(app).page,'cases');assert.equal(last(app).options.source,'COMMENT_REPORT');
  assert.ok(app.historyCalls.some(call=>call.kind==='replace'&&call.path==='/admin/inbox?tab=cases&source=COMMENT_REPORT&caseId=10'));
  app.historyCalls.length=0;
  await app.api.navigate('authors');assert.equal(last(app).page,'accounts');assert.equal(last(app).options.accountKind,'author');
  assert.equal(app.historyCalls.filter(call=>call.kind==='push').length,1);
  assert.equal(app.historyCalls.at(-1).path,'/admin/members?kind=author');
  await app.api.refresh();assert.equal(app.historyCalls.filter(call=>call.kind==='push').length,1);
});

test('dashboard loader from a non-admin page opens the default accessible admin screen',async()=>{
  const app=setup();Object.assign(app.location,{pathname:'/library',search:'?q=private'});
  await app.context.loadAdminDashboard();
  assert.match(app.nodes.adminOperationsContent.textContent,/운영 현황/);
  assert.doesNotMatch(app.nodes.adminOperationsContent.textContent,/초기 운영 범위/);
  assert.equal(app.historyCalls.at(-1).path,'/admin');assert.equal(app.historyCalls.at(-1).kind,'replace');
  assert.equal(app.calls.length,1);assert.equal(new URL(app.calls[0].url,app.location.origin).searchParams.get('action'),'dashboard');
  assert.equal(app.legacyCalls.length,0);
  const author=setup({permissions:['CREATOR_MGMT']});author.location.pathname='/library';
  await author.context.loadAdminDashboard();
  assert.equal(last(author).page,'accounts');assert.equal(last(author).options.accountKind,'author');
  assert.equal(author.historyCalls.at(-1).path,'/admin/members?kind=author');
});

test('group-only inbox source and offset survive canonical default selection and dashboard reload',async()=>{
  const app=setup();await app.api.openRoute('/admin/inbox?source=REPORT&offset=25',false);
  assert.equal(last(app).page,'cases');assert.equal(last(app).options.source,'REPORT');assert.equal(last(app).options.offset,25);
  const canonical='/admin/inbox?tab=cases&source=REPORT&offset=25';
  assert.equal(app.historyCalls.at(-1).path,canonical);
  app.historyCalls.length=0;await app.context.loadAdminDashboard();
  assert.equal(last(app).page,'cases');assert.equal(last(app).options.source,'REPORT');assert.equal(last(app).options.offset,25);
  assert.equal(app.location.pathname+app.location.search,canonical);assert.equal(app.historyCalls.length,0);
});

test('user navigation focuses the stable workspace while route restoration leaves focus untouched',async()=>{
  const app=setup();const workspace=app.nodes.adminOperationsContent;
  await app.api.openRoute('/admin/content?tab=works',false);assert.equal(workspace.focusCount,undefined);
  await app.api.openRoute('/admin/settings?tab=audit',true);
  assert.equal(app.nodes.adminOperationsContent,workspace);assert.equal(workspace.focusCount,1);assert.equal(workspace.focusOptions.preventScroll,true);
  await app.api.openRoute('/admin/content?tab=works',false);assert.equal(workspace.focusCount,1);
});

test('invalid routes do not call modules, backend, or unsafe navigation',async()=>{
  const app=setup();
  for(const path of ['/admin/unknown','/admin/content?tab=missing','https://evil.example/admin/works','/admin/works?workId=-1','/admin/members?kind=admin']){
    await app.api.openRoute(path,false);
    assert.equal(app.moduleCalls.length,0,path);assert.equal(app.calls.length,0,path);assert.equal(app.historyCalls.length,0,path);
    assert.match(app.nodes.adminOperationsContent.textContent,/경로|화면|메뉴|주소/);
  }
});

test('unimplemented finance and policy tabs show preparation without calling fake backend actions',async()=>{
  const app=setup();
  for(const path of ['/admin/finance?tab=payments','/admin/finance?tab=refunds','/admin/finance?tab=reconciliation','/admin/content?tab=pages']){
    await app.api.openRoute(path,false);
    assert.equal(app.moduleCalls.length,0,path);assert.equal(app.calls.length,0,path);
    assert.match(app.nodes.adminOperationsContent.textContent,/준비|예정|개발/);
  }
  await app.api.openRoute('/admin/finance?tab=payouts',false);assert.equal(last(app).page,'settlements');
});

test('menu finder works locally with text-only output and never searches account records',async()=>{
  const app=setup();await app.api.openRoute('/admin/content?tab=works',false);
  const finder=app.nodes.adminGlobalSearchInput,form=app.nodes.adminGlobalSearch;
  assert.equal(typeof form.onsubmit,'function','the local menu finder is wired');
  const count=app.moduleCalls.length;
  finder.value='작가';await form.fire('submit');
  assert.match(app.nodes.adminGlobalSearchResults.textContent,/작가/);
  assert.equal(app.calls.length,0);assert.equal(app.moduleCalls.length,count);
  finder.value='<img onerror=1>';await form.fire('submit');
  assert.match(app.nodes.adminGlobalSearchResults.textContent,/일치하는 메뉴가 없습니다/);
  assert.equal(app.calls.length,0);assert.equal(app.moduleCalls.length,count);
  assert.ok(!app.historyCalls.some(call=>call.path.includes('onerror')));
  const author=setup({permissions:['CREATOR_MGMT']});await author.api.openRoute('/admin/members',false);
  author.nodes.adminGlobalSearchInput.value='독자';await author.nodes.adminGlobalSearch.fire('submit');
  assert.equal(author.nodes.adminGlobalSearchResults.querySelectorAll('a').length,0);
});

test('reset clears shell, menus, identity and invalidates every delegated read',async()=>{
  const waiting=deferred();const app=setup({onModule:()=>waiting.promise});
  const pending=app.api.openRoute('/admin/content?tab=works',false);
  assert.equal(last(app).options.isCurrent(),true);
  app.api.reset();assert.equal(last(app).options.isCurrent(),false);
  waiting.resolve();await pending;
  assert.equal(app.nodes.adminOperationsContent.textContent,'');assert.equal(app.nodes.adminOperationsNav.children.length,0);
  assert.equal(app.nodes.adminSectionTabs.children.length,0);assert.equal(app.nodes.adminBreadcrumbs.children.length,0);
  assert.equal(app.nodes.adminGlobalSearchInput.value,'');assert.equal(app.nodes.adminGlobalSearchResults.children.length,0);
  assert.equal(app.nodes.adminConsoleIdentity.textContent,'');assert.equal(app.nodes.adminOperationsShell.hidden,true);
  for(const name of ['recovery','beta','virtual','console','workflow'])assert.ok(app.resetCalls.includes(name),name);
});

test('navigation and actor changes suppress stale module responses',async()=>{
  const waiting=deferred();const app=setup({onModule:call=>call.page==='works'?waiting.promise:undefined});
  const first=app.api.openRoute('/admin/content?tab=works',false);const previous=last(app);
  await app.api.openRoute('/admin/settings?tab=audit',false);assert.equal(previous.options.isCurrent(),false);
  waiting.resolve();await first;assert.match(app.nodes.adminOperationsContent.textContent,/audit/);assert.doesNotMatch(app.nodes.adminOperationsContent.textContent,/works/);
  const delayed=deferred(),other=setup({onModule:()=>delayed.promise});const loading=other.api.openRoute('/admin/content?tab=works',false);
  const call=last(other);other.setActor({userId:'admin-b',admin:{role:'SUPER_ADMIN'}});assert.equal(call.options.isCurrent(),false);
  other.api.reset();delayed.resolve();await loading;assert.equal(other.nodes.adminOperationsContent.textContent,'');
});

test('late internal dashboard reads cannot overwrite a newer leaf or repopulate a reset shell',async()=>{
  const waiting=deferred(),app=setup({handler:()=>waiting.promise});
  const first=app.api.openRoute('/admin',false);assert.equal(app.calls.length,1);
  await app.api.openRoute('/admin/content?tab=works',false);waiting.resolve({works:777});await first;
  assert.match(app.nodes.adminOperationsContent.textContent,/workflow works/);assert.doesNotMatch(app.nodes.adminOperationsContent.textContent,/777/);
  const delayed=deferred(),other=setup({handler:()=>delayed.promise});const loading=other.api.openRoute('/admin',false);
  other.api.reset();delayed.resolve({works:999});await loading;
  assert.equal(other.nodes.adminOperationsContent.textContent,'');assert.equal(other.nodes.adminOperationsShell.hidden,true);
});

test('inactive administrator metadata does not grant access to any screen',async()=>{
  const app=setup();app.setActor({userId:'admin-a',accountServiceReady:true,admin:{role:'SUPER_ADMIN',is_active:false}});
  await app.api.openRoute('/admin/content?tab=works',false);
  assert.equal(app.moduleCalls.length,0);assert.equal(app.calls.length,0);assert.equal(navLinks(app).length,0);denied(app);
});

test('finance overview separates incoming and outgoing queues, handles errors and clears stale results',async()=>{
  let result={queues:{deposits:2,payouts:0}};
  const app=setup({handler:()=>result});
  const bar=app.nodes.financeOverviewBar=new Node();
  await app.api.openRoute('/admin/finance?tab=payouts',false);
  await app.api.refreshFinance();
  assert.equal(bar.hidden,false);
  assert.match(bar.textContent,/입금 대조 대기\s*2건/);
  assert.match(bar.textContent,/정산 승인 대기\s*0건/);
  const links=bar.querySelectorAll('a');
  assert.equal(links[1].href,'/admin/finance?tab=reconciliation&status=PENDING_REVIEW');
  assert.equal(links[2].href,'/admin/finance?tab=payouts&status=PAYOUT_REQUESTED');
  result={queues:{deposits:-1}};
  await app.api.refreshFinance();
  assert.match(bar.textContent,/확인할 수 없습니다/);
  assert.doesNotMatch(bar.textContent,/2건/);
  const late=deferred();result=late.promise;
  const pending=app.api.refreshFinance();app.api.reset();
  late.resolve({queues:{deposits:9,payouts:9}});await pending;
  assert.equal(bar.hidden,true);assert.equal(bar.textContent,'');
});

test('super admin sees active network delays and an unavailable check never looks healthy',async()=>{
  let health={delayed:['ETH','BSC'],checkedAt:new Date().toISOString()},timer;
  const app=setup({handler:url=>url.includes('report=watch')?health:{queues:{}}});
  app.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  app.context.setTimeout=(fn,ms)=>{assert.equal(ms,60000);timer=fn;};
  await app.api.openRoute('/admin',false);
  const root=app.nodes.adminOperationsContent;
  assert.match(root.textContent,/입금 감시 지연 · ETH 신규/);
  assert.match(root.textContent,/기존 BSC/);
  health={delayed:['ETH'],checkedAt:new Date().toISOString(),workers:[
    {network:'ETH',delayed:true,errors:2,attempts:8,lastResult:'LIMIT',lastSuccess:'2026-12-13T10:00:00Z',lagSeconds:2460},
    {network:'BSC',paused:true,attempts:0,errors:0}
  ]};
  await timer();
  assert.match(root.textContent,/25% \(2\/8\)/);
  assert.match(root.textContent,/체인 지연\(분\)\s*41/);
  assert.match(root.textContent,/RPC 요청 제한/);
  assert.match(root.textContent,/BSC · 정기 감시 중지/);
  const at=new Date().toISOString(),row={name:'song-food',p50:0,p99:8,requests:22,exceeded:1};
  health.operations={checkedAt:at,audit:'MATCHED',auditedAt:at,mailEnabled:true,incidents:[],
    metrics:{end:at,rows:[row]},sample:{end:at,rows:[{...row,name:'catalogue'}]}};
  await timer();
  assert.match(root.textContent,/주문·입금·포인트 일치/);
  assert.match(root.textContent,/Cloudflare CPU/);
  assert.match(root.textContent,/catalogue/);
  health.webhooks=[{network:'ETH',configuredAt:null,lastProbe:at,lastReceived:null,lastDeposit:null}];
  await timer();
  assert.match(root.textContent,/첫 이벤트 대기/);
  assert.match(root.textContent,/수신 경로 점검/);
  health.webhooks[0].lastReceived=at;health.webhooks[0].pending=true;
  await timer();
  assert.match(root.textContent,/체인 재조회 대기/);
  health.webhooks[0].pending=false;health.webhooks[0].lastDeposit=at;
  await timer();
  assert.match(root.textContent,/서명 수신 확인/);
  assert.match(root.textContent,/최근 확정 입금 감지/);
  health.operations.incidents=[{network:'SOLANA',since:at,failed:at}];
  health.operations.audit='RETRY';
  await timer();
  assert.match(root.textContent,/메일 발송 실패/);
  assert.match(root.textContent,/체인 재확인 대기/);
  health={};await timer();assert.match(root.textContent,/감시 상태를 확인할 수 없습니다/);
  assert.doesNotMatch(root.textContent,/25%/);
  health={delayed:[],checkedAt:new Date().toISOString()};await timer();
  assert.match(root.textContent,/입금 감시 정상/);
  app.api.reset();await timer();assert.equal(root.textContent,'');
});
test('QA-02: fresh watch results cannot hide an audit failure, stale monitor, or ledger issue',async()=>{
  const now=new Date().toISOString();
  let health={checkedAt:now,delayed:[],operations:{checkedAt:now,audit:'MISMATCH',mailEnabled:true,incidents:[]}};
  let checks=0;
  const app=setup({handler:url=>{
    if(url.includes('report=watch'))return health;
    if(url.includes('report=stability')){
      checks++;
      return {checkedAt:now,from:'2026-11',to:'2026-12',first:'MATCHED',third:'MATCHED',orphanDebits:2,allocations:1,proofs:0};
    }
    return {queues:{}};
  }});
  app.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  let tick;
  app.context.setTimeout=fn=>{tick=fn;};
  await app.api.openRoute('/admin',false);
  const root=app.nodes.adminOperationsContent;
  assert.doesNotMatch(root.textContent,/입금 감시 정상/);
  assert.match(root.textContent,/첫 충전 대조 불일치/);
  assert.match(root.textContent,/연결되지 않은 차감.*2/);
  assert.equal(checks,1);
  health.operations.audit='MATCHED';
  health.operations.checkedAt=new Date(Date.now()-16*60000).toISOString();
  await tick();
  assert.doesNotMatch(root.textContent,/입금 감시 정상/);
  assert.match(root.textContent,/운영 점검 갱신 지연/);
  assert.equal(checks,1);
  health={delayed:[],checkedAt:'2000-01-01T00:00:00Z'};
  await tick();
  assert.doesNotMatch(root.textContent,/입금 감시 정상/);
  app.api.reset();await tick();assert.equal(root.textContent,'');
});

test('QA-02: no financial health probes run as a delegated admin',async()=>{
  const app=setup({permissions:['OPERATIONS_READ']});
  app.context.WEBNOVELS_CONFIG.adminCmsV2Enabled=true;
  await app.api.openRoute('/admin',false);
  assert.ok(!app.calls.some(c=>c.url.includes('/settlement/')));
});
