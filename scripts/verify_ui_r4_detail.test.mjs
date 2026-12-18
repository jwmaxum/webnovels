import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const sources=await Promise.all(['reader-catalog.js','reader-discovery.js'].map(async name=>({name,code:await readFile(new URL('../public/js/reader/'+name,import.meta.url),'utf8')})));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const work=(id='10',extra={})=>({id,author_id:'9007199254740993',title:'작품 '+id,author:'실제 작가',genre:['로맨스'],
  content_type:'NOVEL',status:'ONGOING',rating:'ALL',ai_usage_type:'NONE',cover_image:'/covers/actual.webp',episode_count:2,
  description:'작품 소개',firstEpisodeNumber:4,created_at:'2026-10-01T12:00:00Z',first_published_at:'2026-10-02T12:00:00Z',last_published_at:'2026-10-20T12:00:00Z',...extra});
const episode=(number,extra={})=>({id:String(100+number),work_id:'10',episode_number:number,title:'회차 '+number,is_free:true,access_policy:'FREE',status:'PUBLISHED',...extra});
class Element{
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.dataset={};this.value='';this.disabled=false;this._text='';const classes=new Set();
    this.classList={add:(...names)=>names.forEach(name=>classes.add(name)),remove:name=>classes.delete(name),toggle:(name,on)=>on?classes.add(name):classes.delete(name)};}
  set textContent(value){this._text=String(value??'');this.children=[];}get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
  set innerHTML(_){throw Error('Authored HTML is forbidden');}append(...children){for(const child of children){child.parentElement=this;this.children.push(child);}}
  replaceChildren(...children){this._text='';this.children=[];this.append(...children);}setAttribute(key,value){this.attrs[key]=String(value);}
  getAttribute(key){return this.attrs[key]??null;}removeAttribute(key){delete this.attrs[key];if(key==='src')delete this.src;}
  focus(){this.focused=true;}remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);}
  querySelectorAll(){return [];}querySelector(){return null;}
}
function fixture(handler){
  const ids=['view-work-detail','detailLoadStatus','detailTitle','detailAuthor','detailGenreBadge','detailRatingBadge','detailAiBadge','detailDescription','detailDates','detailCoverImg',
    'detailPublicationStatus','detailContentType','detailEpisodesHeading','btnDetailReadFirst','btnStickyRead','detailEpisodeList','detailEpisodePager','detailExternalLinks','detailShareLink','collectionSummary','detailRelease','detailRestart','detailSynopsis','detailAccessPolicy'];
  const nodes=Object.fromEntries(ids.map(id=>[id,new Element()])),head=new Element('head'),description=new Element('meta'),requests=[],pushes=[];
  const context={URL,URLSearchParams,Date,setTimeout,clearTimeout,clearInterval,activeWork:null,location:new URL('https://app.test/home'),
    WEBNOVELS_CONFIG:{readerDiscoveryEnabled:true,webtoonServiceEnabled:true},history:{pushState(_state,_title,path){pushes.push(path);context.location=new URL(path,context.location);}},
    document:{title:'웹노블',head,getElementById:id=>nodes[id]||null,createElement:tag=>new Element(tag),querySelector:selector=>selector==='meta[name="description"]'?description:
      head.children.find(child=>selector===`meta[property="${child.getAttribute('property')}"]`)||null},
    fetch:async(url,init)=>{const parsed=new URL(url,context.location);requests.push({url:parsed,init});return handler(parsed,requests.length);},
    navigateTo(){},switchWebNovelsView:view=>context.ReaderDiscovery.leave(view)};
  context.window=context;vm.createContext(context);for(const source of sources)vm.runInContext(source.code,context,{filename:source.name});
  return {context,nodes,requests,pushes,ui:context.ReaderDiscovery};
}
const ok=value=>Response.json(value);

test('detail uses actual type/status and public chapter numbers with safe authored metadata and real dates',async()=>{
  const app=fixture(url=>ok(url.searchParams.get('action')==='work'?{work:work('10',{title:'<svg onload=1>',author:'<img onerror=1>',description:'<script>body</script>',content_type:'WEBTOON',status:'PAUSED',rating:'AGE_15',ai_usage_type:'ASSISTED'})}:
    {episodes:[episode(4,{title:'<b>실제 4화</b>',published_at:'2026-10-20T12:00:00Z'}),episode(9)],nextCursor:null}));
  await app.ui.detail('10');
  assert.equal(app.nodes.detailTitle.textContent,'<svg onload=1>');assert.equal(app.nodes.detailTitle.children.length,0);
  assert.equal(app.nodes.detailDescription.textContent,'<script>body</script>');assert.equal(app.nodes.detailAuthor.textContent,'작가: <img onerror=1>');
  assert.equal(app.nodes.detailContentType.textContent,'웹툰');assert.equal(app.nodes.detailPublicationStatus.textContent,'휴재');assert.equal(app.nodes.detailAiBadge.textContent,'AI 보조');
  assert.equal(app.nodes.detailRatingBadge.textContent,'15세 이상');assert.match(app.nodes.detailEpisodesHeading.textContent,/공개 회차 · 2화/);
  assert.equal(app.nodes.btnDetailReadFirst.disabled,false);assert.match(app.nodes.btnDetailReadFirst.textContent,/4화/);
  assert.deepEqual(app.nodes.detailEpisodeList.children.map(child=>child.href),['/read/10/4','/read/10/9']);
  const meta=app.nodes.detailEpisodeList.children[0].children[2];
  assert.match(app.nodes.detailEpisodeList.children[0].textContent,/<b>실제 4화<\/b>/);
  assert.equal(meta.children[0].textContent,'포인트 열람');
  assert.equal(meta.children[2].dateTime,'2026-10-20T12:00:00.000Z');
  assert.doesNotMatch(app.nodes.detailEpisodeList.children[1].textContent,/공개일|기록 없음|2026/);
  assert.equal(app.nodes.detailEpisodeList.getAttribute('aria-busy'),'false');assert.equal(app.nodes['view-work-detail'].getAttribute('aria-busy'),'false');
  assert.match(app.nodes.detailLoadStatus.textContent,/표시했습니다/);assert.equal(app.context.activeWork.id,'10');
});

test('mobile read bar only appears past the primary action and disconnects on navigation',async()=>{
  const app=fixture(url=>ok(url.searchParams.get('action')==='work'?{work:work()}:{episodes:[episode(4)],nextCursor:null}));
  let update,stopped=false;
  app.context.IntersectionObserver=class {
    constructor(fn){update=fn;}
    observe(node){assert.equal(node,app.nodes.btnDetailReadFirst);}
    disconnect(){stopped=true;}
  };
  const toggles=[];
  app.nodes['view-work-detail'].classList.toggle=(key,on)=>toggles.push([key,on]);
  await app.ui.detail('10');
  for(const top of [900,80,-60])update([{isIntersecting:top===80,boundingClientRect:{top}}]);
  app.ui.leave('view-home');
  update([{isIntersecting:true}]);
  assert.equal(stopped,true);
  assert.deepEqual(toggles,[true,true,false].map(on=>['inline-read-visible',on]));
});

test('chapters render before private history, share one access lookup across pages and reset on logout',async()=>{
  const pending=deferred(),paths=[];
  const app=fixture(url=>ok(url.searchParams.get('action')==='work'?{work:work('10',{firstEpisodeNumber:1})}:
    url.searchParams.has('cursor')?{episodes:[episode(5)],nextCursor:null}:{episodes:[episode(1),episode(4)],nextCursor:'Opaque-NEXT_ABC'}));
  const {context,nodes}=app;
  let userId='a';
  context.WEBNOVELS_CONFIG.episodeEntitlementsEnabled=true;
  context.WebNovelsAuth={getActor:()=>({userId}),api:path=>{paths.push(path);return pending.promise;}};
  vm.runInContext(await readFile(new URL('../public/js/reader/reader-collection.js',import.meta.url),'utf8'),context);
  await app.ui.detail('10');
  const [free,purchased]=nodes.detailEpisodeList.children;
  assert.match(free.textContent,/회원 무료/);assert.match(purchased.textContent,/포인트 열람/);
  pending.resolve({policy:{ownPricePoints:120},works:[{id:'10',grants:{4:'OWN'}}],schedule:{at:'2027-01-01T12:00:00Z',weekdays:[5],zone:'UTC',estimated:false},reading:{resume:4,read:[1],positions:{1:94,4:45}}});
  await tick();
  assert.match(free.textContent,/Free for membersRead/);
  assert.match(purchased.textContent,/PurchasedLast read · Reading 45%/);
  assert.equal(purchased.dataset.reading,'last');
  assert.equal(free.dataset.reading,'read');
  assert.match(nodes.detailRelease.textContent,/Scheduled.*UTC/);
  assert.equal(context.activeWork.resumeNumber(),4);
  assert.equal(nodes.btnDetailReadFirst.textContent,'Continue reading · #4');
  assert.equal(nodes.btnStickyRead.textContent,nodes.btnDetailReadFirst.textContent);
  assert.equal(nodes.detailRestart.getAttribute('href'),'/read/10/1');
  await nodes.detailEpisodePager.children[0].onclick();
  assert.match(nodes.detailEpisodeList.children[2].textContent,/120PUnread/);
  assert.deepEqual(paths,['/api/v2/entitlements/collection?workId=10']);
  userId=null;context.ReaderCollection.clearLabels();
  assert.equal(context.activeWork.resumeNumber,null);
  assert.equal(nodes.detailRelease.textContent,'');
  assert.equal(purchased.dataset.reading,'');
  assert.equal(nodes.detailRestart.hidden,true);assert.equal(nodes.detailRestart.getAttribute('href'),null);
  assert.match(nodes.btnDetailReadFirst.textContent,/1화/);
  assert.doesNotMatch(nodes.detailEpisodeList.textContent,/Purchased|Continue|Read|120P/);
});

test('private progress arriving after reset cannot change the read action',async()=>{
  const pending=deferred();
  const app=fixture(url=>ok(url.searchParams.get('action')==='work'?{work:work()}:{episodes:[episode(4)],nextCursor:null}));
  app.context.ReaderCollection={detail:()=>pending.promise};
  await app.ui.detail('10');app.ui.clearReading();
  pending.resolve({recent:{number:()=>9,label:()=>'STALE'},render:()=>assert.fail('Stale snapshot')});
  await tick();
  assert.match(app.nodes.btnDetailReadFirst.textContent,/4화/);
  assert.equal(app.context.activeWork.resumeNumber,null);
});

test('switching to a missing work clears old read actions and stale work responses cannot restore them',async()=>{
  const pending=deferred();const app=fixture(url=>url.searchParams.get('workId')==='10'?pending.promise:Response.json({error:'WORK_NOT_FOUND'},{status:404}));
  const old=app.ui.detail('10');assert.equal(app.nodes['view-work-detail'].getAttribute('aria-busy'),'true');assert.match(app.nodes.btnStickyRead.textContent,/확인 중/);
  await app.ui.detail('20');pending.resolve(ok({work:work('10')}));await old;
  assert.equal(app.context.activeWork,null);assert.equal(app.nodes.detailTitle.textContent,'');assert.equal(app.nodes.detailCoverImg.src,undefined);
  assert.equal(app.nodes.btnDetailReadFirst.disabled,true);assert.equal(app.nodes.btnStickyRead.disabled,true);assert.match(app.nodes.btnStickyRead.textContent,/공개 회차 없음/);
  assert.match(app.nodes.detailLoadStatus.textContent,/공개된 작품을 찾을 수 없습니다/);assert.equal(app.nodes.detailEpisodeList.children.some(child=>child.tagName==='BUTTON'),false);
  assert.equal(app.context.document.title,'웹노블');
});

test('no published chapter leaves both read actions disabled without guessing chapter one',async()=>{
  const app=fixture(url=>ok(url.searchParams.get('action')==='work'?{work:work('10',{status:'COMPLETED',episode_count:0,firstEpisodeNumber:null,description:''})}:{episodes:[],nextCursor:null}));
  await app.ui.detail('10');assert.equal(app.nodes.detailPublicationStatus.textContent,'완결');assert.match(app.nodes.detailDescription.textContent,/소개가 없습니다/);
  assert.equal(app.nodes.btnDetailReadFirst.disabled,true);assert.equal(app.nodes.btnStickyRead.disabled,true);assert.match(app.nodes.detailEpisodeList.textContent,/공개된 회차가 없습니다/);
  assert.match(app.nodes.detailLoadStatus.textContent,/공개된 회차가 없습니다/);assert(!app.nodes.detailEpisodeList.children.some(child=>child.href));
});

test('chapter failure is recoverable without losing loaded work metadata or valid first-public action',async()=>{
  let failed=true;const app=fixture(url=>url.searchParams.get('action')==='work'?ok({work:work()}):failed?Response.json({error:'CATALOG_UNAVAILABLE'},{status:503}):ok({episodes:[episode(4)],nextCursor:null}));
  await app.ui.detail('10');assert.equal(app.nodes.detailTitle.textContent,'작품 10');assert.equal(app.nodes.btnDetailReadFirst.disabled,false);
  assert.match(app.nodes.detailLoadStatus.textContent,/회차 목록을 불러오지 못/);assert.equal(app.nodes.detailEpisodeList.getAttribute('aria-busy'),'false');
  failed=false;await app.nodes.detailEpisodePager.children.find(child=>child.tagName==='BUTTON').onclick();
  assert.equal(app.nodes.detailEpisodeList.children[0].href,'/read/10/4');assert.match(app.nodes.detailLoadStatus.textContent,/표시했습니다/);
  assert.equal(app.requests.filter(row=>row.url.searchParams.get('action')==='work').length,1,'retry only the failed chapter list');
});

test('page retry preserves public rows and the opaque cursor, without duplicate appended chapters',async()=>{
  let failed=true;const app=fixture(url=>{
    if(url.searchParams.get('action')==='work')return ok({work:work()});
    if(!url.searchParams.has('cursor'))return ok({episodes:[episode(4)],nextCursor:'Opaque-NEXT_ABC'});
    return failed?Response.json({error:'CATALOG_UNAVAILABLE'},{status:503}):ok({episodes:[episode(9)],nextCursor:null});
  });await app.ui.detail('10');await app.nodes.detailEpisodePager.children[0].onclick();
  assert.deepEqual(app.nodes.detailEpisodeList.children.map(row=>row.href),['/read/10/4']);failed=false;
  await app.nodes.detailEpisodePager.children.find(child=>child.tagName==='BUTTON').onclick();
  assert.deepEqual(app.nodes.detailEpisodeList.children.map(row=>row.href),['/read/10/4','/read/10/9']);
  assert.deepEqual(app.requests.filter(row=>row.url.searchParams.has('cursor')).map(row=>row.url.searchParams.get('cursor')),['Opaque-NEXT_ABC','Opaque-NEXT_ABC']);
});

test('leaving detail suppresses a late chapter result and does not reopen work or share metadata',async()=>{
  const chapters=deferred();const app=fixture(url=>url.searchParams.get('action')==='work'?ok({work:work()}):chapters.promise);
  const pending=app.ui.detail('10');await tick();app.ui.leave('view-home');app.nodes.detailEpisodeList.textContent='다른 화면';
  chapters.resolve(ok({episodes:[episode(4)],nextCursor:null}));await pending;
  assert.equal(app.nodes.detailEpisodeList.textContent,'다른 화면');assert.equal(app.context.document.title,'웹노블');
});

test('only the last public episode of a completed work carries the finale label, even with numbering gaps',async()=>{
  for(const status of ['COMPLETED','ONGOING']){
    const app=fixture(url=>ok(url.searchParams.get('action')==='work'?{work:work('10',{status})}:
      {episodes:[episode(4),episode(9)],nextCursor:null}));
    await app.ui.detail('10');
    const rows=app.nodes.detailEpisodeList.children;
    assert.doesNotMatch(rows[0].textContent,/완결/);
    assert.equal(rows[1].textContent.includes('완결'),status==='COMPLETED');
  }
});

async function navigationFixture(handler) {
  const app=fixture(url=>ok({work:work()})),{context:c,nodes:n}=app;
  n.episodeFinder=new Element();
  const dialog=n.readerEpisodeDialog=new Element('dialog');
  dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;};
  c.currentActiveView='view-work-detail';
  c.WEBNOVELS_CONFIG.episodeEntitlementsEnabled=true;
  const api=async path=>{
    const url=new URL(path,c.location);
    if(url.pathname.endsWith('/collection'))return {policy:{ownPricePoints:100},works:[],
      reading:{read:[1,31],positions:{1:97,31:100},resume:31,next:35}};
    if(url.pathname.endsWith('/catalog'))return {work:work()};
    return handler(url.searchParams);
  };
  c.WebNovelsAuth={getActor:()=>({userId:'reader',reader:{}}),api};
  for(const name of ['reader-collection','reader-navigator'])
    vm.runInContext(await readFile(new URL('../public/js/reader/'+name+'.js',import.meta.url),'utf8'),c);
  return app;
}
const page=(ns,extra={})=>({episodes:ns.map(n=>episode(n)),previous:null,next:null,total:ns.length,...extra});
const click={preventDefault(){}};

test('search and filters use the whole public index; last-read targets the actual row, not the continue CTA',async()=>{
  const pending=deferred(),requests=[];
  const app=await navigationFixture(p=>{
    requests.push(Object.fromEntries(p));
    if(p.has('anchor'))return page([31,35],{previous:31,final:35});
    if(p.get('q')==='sea' && p.get('filter')==='all')return pending.promise;
    return p.get('filter')==='unread'?page([35]):page([1,4],{next:4,total:40});
  });
  const {nodes:n}=app;
  await app.ui.detail('10');
  assert.equal(app.context.activeWork.resumeNumber(),35);
  const [form,options]=n.episodeFinder.children;
  const [all,unread,unowned,jump]=options.children;
  assert.equal(jump.textContent,'Jump to last read · #31');
  form.children[0].value='sea';
  form.onsubmit(click);
  unread.onclick();await tick();
  assert.equal(unread.getAttribute('aria-pressed'),'true');
  assert.equal(requests.at(-1).filter,'unread');assert.equal(requests.at(-1).q,'sea');
  pending.resolve(page([98]));await tick();
  assert.equal(n.detailEpisodeList.children[0].href,'/read/10/35');
  unowned.onclick();await tick();assert.equal(requests.at(-1).filter,'unowned');
  jump.onclick();await tick();assert.equal(requests.at(-1).anchor,'31');
  assert.equal(requests.at(-1).q,undefined);assert.equal(all.getAttribute('aria-pressed'),'true');
  assert.equal(n.detailEpisodeList.children[0].focused,true);
  assert.equal(n.detailEpisodeList.children[0].dataset.reading,'last');
  await n.detailEpisodePager.children[0].onclick();
  assert.equal(requests.at(-1).before,'31');
  await n.detailEpisodePager.children[0].onclick();
  assert.equal(requests.at(-1).after,'4');
  app.ui.leave('view-home');assert.equal(n.episodeFinder.children.length,0);
});

test('the in-reader dialog keeps the original scroll and focus, rejects stale results and navigates only on selection',async()=>{
  const pending=deferred();let calls=0;
  const {context:c,nodes:n}=await navigationFixture(p=>{
    assert.equal(p.get('anchor'),'31');
    return ++calls===1?pending.promise:page([31,35]);
  });
  const trigger=new Element('button'),dialog=n.readerEpisodeDialog;
  const nav=c.ReaderNavigator;
  c.currentActiveView='view-reader';c.scrollY=718;c.scrollX=0;
  const paths=[];c.navigateTo=path=>paths.push(path);
  c.scrollTo=({top})=>{c.scrollY=top;};
  assert.equal(nav.open('10',31,trigger,()=>true),true);
  c.scrollY=45;dialog.oncancel(click);
  assert.equal(dialog.open,false);assert.equal(trigger.focused,true);assert.equal(c.scrollY,718);
  pending.resolve(page([60]));await tick();assert.equal(dialog.children.length,0);
  nav.open('10',31,trigger,()=>true);await tick();
  const rows=()=>dialog.children[2].children[0].children;
  assert.equal(rows()[0].getAttribute('aria-current'),'page');
  rows()[0].onclick(click);assert.equal(dialog.open,false);assert.deepEqual(paths,[]);
  nav.open('10',31,trigger,()=>true);await tick();
  rows()[1].onclick(click);assert.equal(dialog.open,false);assert.deepEqual(paths,['/read/10/35']);
});

test('Following loads only the selected author, paginates, and ignores responses after collapse',async()=>{
  const delayed=deferred();let count=0;
  const {context:c}=await navigationFixture(p=>{
    assert.equal(p.get('authorId'),'9007199254740993');
    if(++count===1)return delayed.promise;
    const next=p.has('before');
    return {works:[{id:next?'7':'12',title:next?'Two':'<img>',type:next?'WEBTOON':'NOVEL',finished:next}],next:next?null:'12'};
  });
  const container=new Element(), paths=[];
  c.navigateTo=path=>paths.push(path);
  const toggle=c.ReaderNavigator.author(container,{name:'<b>Author',authorId:'9007199254740993'},()=>true);
  const section=container.children[0];
  assert.equal(count,0);toggle.onclick();toggle.onclick();
  delayed.resolve({works:[{title:'STALE'}]});await tick();
  assert.doesNotMatch(section.textContent,/STALE/);
  toggle.onclick();await tick();
  assert.equal(toggle.getAttribute('aria-expanded'),'true');
  assert.match(section.textContent,/<img>Web novel/);
  assert.equal(section.children[1].href,'/authors/9007199254740993');
  const [grid,,pager]=section.children[2].children;
  await pager.children[0].onclick();
  assert.equal(grid.children.length,2);assert.match(section.textContent,/TwoWebtoon/);
  grid.children[1].children[0].onclick(click);assert.deepEqual(paths,['/works/7']);
});

test('episode tools switch between five languages, including Arabic, and guests never see private filters',async()=>{
  for(const [language,label] of Object.entries({en:'Search',ko:'검색',ja:'検索','zh-Hans':'搜索',ar:'بحث'})){
    const {context:c}=await navigationFixture(()=>page([]));
    c.ReaderI18n={locale:()=>language};c.WebNovelsAuth.getActor=()=>null;
    c.fetch=async()=>ok(page([]));
    const tools=new Element(), list=new Element(), pager=new Element();
    await c.ReaderNavigator.finder({id:'10',tools,list,pager,valid:()=>true}).ready;
    assert.equal(tools.children[0].children[1].textContent,label);
    assert.equal(tools.children[1].hidden,true);
    assert.ok(tools.children[0].children[0].getAttribute('aria-label'));
    assert.equal(tools.children[2].getAttribute('role'),'status');
  }
});

const authorPage=(extra={})=>({id:'12',name:'<pen>',bio:'A writer',counts:{all:2,new:1,ongoing:1,completed:1},
  works:[{id:'10',title:'Novel',type:'NOVEL',episodes:9,fresh:true,debut:true},
    {id:'8',title:'Cartoon',type:'WEBTOON',episodes:4,finished:true,firstUnread:3,unread:2}],next:null,...extra});

test('the detail byline preserves the full author ID and clears stale links',async()=>{
  const app=await navigationFixture(()=>page([1]));
  const paths=[];app.context.navigateTo=path=>paths.push(path);
  await app.ui.detail('10');
  const name=app.nodes.detailAuthor;
  assert.equal(name.getAttribute('href'),'/authors/9007199254740993');
  name.onclick({ctrlKey:true});assert.equal(paths.length,0);
  name.onclick(click);assert.deepEqual(paths,['/authors/9007199254740993']);
  await app.ui.detail('missing');assert.equal(name.getAttribute('href'),null);
});

test('profile filters use shareable paths and current reader status, with separate work and episode links',async()=>{
  let following=true;
  const {context:c,nodes:n}=await navigationFixture(p=>{
    assert.equal(p.get('authorId'),'12');
    return authorPage({following,followWorkId:'10'});
  });
  const root=n.authorCatalog=new Element(), paths=[];
  c.currentActiveView='view-author-profile';c.navigateTo=path=>paths.push(path);
  let mutations=0;
  c.ReaderHub={active:()=>true,change:async(key,ids,data)=>{
    assert.equal(key,'subscribe');assert.equal(ids.workId,'10');
    mutations++;following=data.enabled;return {enabled:following};
  }};
  await c.ReaderNavigator.profile('12','new');
  const [head,tabs,hint,grid]=root.children;
  assert.match(head.textContent,/A writer/);assert.match(head.textContent,/<pen>/);
  assert.match(hint.textContent,/30/);
  assert.deepEqual(tabs.children.map(a=>a.href),['/authors/12','/authors/12?filter=new','/authors/12?filter=ongoing','/authors/12?filter=completed']);
  assert.equal(tabs.children[1].getAttribute('aria-current'),'page');
  assert.match(grid.textContent,/New since you followed/);
  const [work,ep]=grid.children[1].children;
  work.onclick(click);ep.onclick(click);
  assert.deepEqual(paths,['/works/8','/read/8/3']);
  const follow=head.children.find(x=>x.className==='author-identity').children.at(-1);
  await Promise.all([follow.onclick(),follow.onclick()]);
  assert.equal(mutations,1);assert.equal(following,false);assert.match(root.textContent,/You unfollowed/);
});

test('public profile switches languages, handles missing authors and cancels late responses',async()=>{
  const {context:c,nodes:n}=await navigationFixture(()=>{throw Error('no private route');});
  const root=n.authorCatalog=new Element();
  c.currentActiveView='view-author-profile';c.WebNovelsAuth.getActor=()=>null;
  c.fetch=async()=>ok(authorPage({works:[]}));
  for(const [locale,label] of Object.entries({en:'Author profile',ko:'작가 프로필',ja:'作家プロフィール','zh-Hans':'作者主页',ar:'الملف الشخصي للكاتب'})){
    c.ReaderI18n={locale:()=>locale};
    await c.ReaderNavigator.profile('12','all');assert.ok(root.textContent.includes(label));
  }
  c.ReaderI18n={locale:()=>'en'};
  const delayed=deferred();
  c.fetch=()=>delayed.promise;const pending=c.ReaderNavigator.profile('12','new');
  c.fetch=async()=>new Response(null,{status:404});
  await c.ReaderNavigator.profile('99',null);delayed.resolve(ok(authorPage()));await pending;
  assert.match(root.textContent,/No public profile/);assert.doesNotMatch(root.textContent,/A writer/);
  c.ReaderNavigator.leaveProfile();assert.equal(root.children.length,0);
});

test('Following loads one badge summary on activation, keeps it after name search and guards account switches',async()=>{
  const {context:c}=await navigationFixture(()=>authorPage());
  const list=new Element();let loads=0;
  c.WebNovelsAuth.api=async path=>{
    assert.equal(path,'/api/v2/entitlements/following-updates');loads++;
    return {updates:[{authorId:'12',debuts:2,unread:3}]};
  };
  const nav=c.ReaderNavigator, bind=nav.followingBadges(()=>true,2);
  const row=id=>nav.author(list,{name:'Author',authorId:id},()=>true,bind);
  const a=row('12'), b=row('13');
  assert.equal(loads,0);
  await nav.showFollowing();await nav.showFollowing();
  assert.equal(loads,1);assert.match(a.textContent,/New works · 2/);assert.match(a.textContent,/unread episodes · 3/);
  assert.doesNotMatch(b.textContent,/New works/);assert.match(row('12').textContent,/New works/);
  const late=deferred();
  c.WebNovelsAuth.api=()=>late.promise;
  const next=nav.followingBadges(()=>true,1);
  const old=nav.author(list,{name:'Old',authorId:'12'},()=>true,next);
  const pending=nav.showFollowing();c.WebNovelsAuth.getActor=()=>null;
  late.resolve({updates:[{authorId:'12',debuts:4,unread:2}]});await pending;
  assert.doesNotMatch(old.textContent,/New works/);
});

test('PF opens the work, first page and reading state together but never paints an unpublished work',async()=>{
 const pending=deferred(),started=[];
 const {context:c,nodes:n,ui}=await navigationFixture(()=>page([]));
 c.WEBNOVELS_CONFIG.adultSelfAttestationEnabled=true;
 c.WebNovelsAuth.api=async path=>{
   const url=new URL(path,c.location),kind=url.pathname.split('/').at(-1);
   started.push(kind);
   if(kind==='catalog')return pending.promise;
   return kind==='episodes'?page([4]):{policy:{ownPricePoints:100},works:[]};
 };
 const opening=ui.detail('10');await tick();
 assert.deepEqual(started.sort(),['catalog','collection','episodes']);
 assert.doesNotMatch(n.detailEpisodeList.textContent,/회차 4/);
 pending.resolve({work:work()});await opening;
 assert.match(n.detailEpisodeList.textContent,/회차 4/);
 assert.equal(started.length,3);
 c.WebNovelsAuth.api=async path=>{
   if(path.includes('/catalog'))throw Object.assign(Error('hidden'),{status:404});
   if(path.includes('episodes'))throw Error('no access');
   return null;
 };
 await ui.detail('10');
 assert.equal(c.activeWork,null);
 assert.doesNotMatch(n.detailEpisodeList.textContent,/회차 4/);
 assert.equal(n.btnDetailReadFirst.disabled,true);
});
