import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const utilities=await readFile(new URL('../public/js/core/ui-utils.js',import.meta.url),'utf8');
const source=await readFile(new URL('../public/js/reader/reader-position.js',import.meta.url),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const error=status=>Object.assign(Error(status===404?'WORK_NOT_FOUND':'CATALOG_UNAVAILABLE'),{status});
class Element{
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this._text='';this.classList=new Set();this.classList.remove=name=>this.classList.delete(name);}
  set textContent(value){this._text=String(value??'');this.children=[];}get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
  set innerHTML(_){throw Error('Stored names must not become HTML');}append(...children){this.children.push(...children);}replaceChildren(...children){this._text='';this.children=[...children];}
  setAttribute(key,value){this.attrs[key]=String(value);}getAttribute(key){return this.attrs[key]??null;}
  focus(){this.focused=true;}
  scrollIntoView(){this.scrolled=true;}
}
function fixture(data={readingHistory:[],favorites:[],subscriptions:[]}){
  let account='reader-a',activity=async()=>data;const requests=[],opens=[],nodes=Object.fromEntries(['libraryContinueList','libraryFavoritesList','libraryAuthorsList','libraryLoadStatus','statReadingCount','statFavoriteCount','statAuthorCount','statCreatorCount'].map(id=>[id,new Element()]));
  const events=new Map();
  const context={Math,Number,Date,Set,Map,Promise,URLSearchParams,WebNovelsAuth:{getActor:()=>account?{userId:account,reader:{id:'profile-'+account}}:null},
    addEventListener:(type,handler)=>events.set(type,handler),
    document:{getElementById:id=>nodes[id]||null,createElement:tag=>new Element(tag)},ReaderHub:{activity:()=>activity()},
    ReaderCatalog:{active:()=>true,async work(id){requests.push({action:'work',id});return {id:String(id),title:'작품 '+id};},async reading(id,number){requests.push({action:'reading',id,number});return {work:{id:String(id),title:'작품 '+id},episode:{episodeNumber:Number(number)}};}},
    openReaderDirect:(id,number)=>opens.push({id,number}),openWorkDetailDirect:id=>opens.push({id}),getPublishedWorks(){throw Error('No full catalog fallback');}};
  context.window=context;vm.createContext(context);vm.runInContext(utilities,context,{filename:'ui-utils.js'});vm.runInContext(source,context,{filename:'reader-position.js'});
  return {context,nodes,requests,opens,library:context.ReaderLibrary,setAccount:value=>account=value,setActivity:value=>activity=value,emit:type=>events.get(type)?.()};
}

function savedRoute(app, tab, query, active=true){
  app.context.currentActiveView='view-mypage';
  app.context.location={pathname:'/library/'+tab,search:query};
  const panel=new Element();
  panel.classList.contains=name=>panel.classList.has(name);
  if(active)panel.classList.add('active');
  app.nodes['libraryTab-'+tab]=panel;
  return panel;
}

function addSearch(app) {
  let sequence = 0;
  const timers = new Map();
  app.context.setTimeout = fn => {timers.set(++sequence,fn);return sequence;};
  app.context.clearTimeout = key => timers.delete(key);
  const fields = {};
  for (const tab of ['Favorite','Author']) {
    const field = new Element(), input = new Element('input'), clear = new Element('button');
    input.id = 'library'+tab+'Search';input.value='';input.closest=()=>field;
    app.nodes[input.id]=input;app.nodes['library'+tab+'Clear']=clear;
    field.hidden=true;clear.hidden=true;
    fields[tab.toLowerCase()]={field,input,clear,write(value){input.value=value;input.oninput?.();}};
  }
  return {...fields,async flush(){
    const scheduled=[...timers.values()];timers.clear();
    for (const fn of scheduled) fn();
    await tick();
  }};
}

function libraryHistory(app) {
  const {context} = app, frames=[], scrolls=[], detail=[];
  let sequence=0;
  context.crypto={randomUUID:()=> 'entry-'+(++sequence)};
  context.history={state:{path:'/library/favorites'},replaceState(next){this.state=next;}};
  context.requestAnimationFrame=callback=>frames.push(callback);
  context.scrollTo=({top})=>{scrolls.push(top);context.scrollY=top;};
  context.openLibraryWorkDetail=(id,token)=>detail.push({id,token});
  return {scrolls,detail,paint(){for(const callback of frames.splice(0))callback();}};
}

test('a return to the exact favorites history entry re-queries its search pages, then focuses the new row at its original viewport position',async()=>{
  const ids=Array.from({length:50},(_,i)=>String(i+1));
  const app=fixture({readingHistory:[],favorites:ids,subscriptions:[{authorId:'8',name:'Alice'}]});
  const search=addSearch(app),history=libraryHistory(app), requests=[];
  const panel=savedRoute(app,'favorites','?work=7');
  let edition='old';
  app.context.ReaderHub.searchFavorites=async(query,locale,offset)=>{
    requests.push([query,offset]);
    const works=offset ? [{id:'37',title:edition+' item'}] : [{id:'4',title:'First'},{id:'22',title:'Second'}];
    return {works,hasMore:offset===0};
  };
  await app.library.render();search.author.write('Ali');search.favorite.write('Book');await search.flush();
  await app.nodes.libraryFavoritesList.children.at(-1).onclick();
  const oldRow=app.nodes.libraryFavoritesList.children[2];
  oldRow.getBoundingClientRect=()=>({top:130});app.context.scrollY=650;oldRow.onclick();
  const {token}=history.detail[0];assert.equal(history.detail[0].id,'37');
  assert.deepEqual({...app.context.history.state},{path:'/library/favorites',libraryEntry:token});
  assert.ok(app.library.isReturnEntry(token,37));assert.equal(app.library.isReturnEntry(token,22),false);
  search.favorite.input.value='other';search.author.input.value='different';edition='fresh';
  app.context.currentActiveView='view-work-detail';assert.ok(app.library.restoreHistoryEntry());
  app.context.currentActiveView='view-mypage';panel.classList.remove('active');app.context.scrollY=100;
  await app.library.render();await search.flush();history.paint();
  const row=app.nodes.libraryFavoritesList.children[2];
  assert.deepEqual(requests,[['Book',0],['Book',2],['Book',0],['Book',2]]);
  assert.equal(row.textContent,'fresh item');assert.equal(search.author.input.value,'Ali');assert.equal(search.favorite.input.value,'Book');
  assert.equal(row.focused,undefined);assert.equal(history.scrolls.length,0);row.getBoundingClientRect=()=>({top:550});
  panel.classList.add('active');app.library.revealSavedRow('favorites');history.paint();
  assert.ok(row.focused);assert.deepEqual(history.scrolls,[520]);assert.equal(oldRow.focused,undefined);
  app.library.revealSavedRow('favorites');history.paint();assert.equal(history.scrolls.length,1);
});

function progressFixture(){
  const app=fixture({readingHistory:[{workId:'8',episodeNumber:3,progress:90}],favorites:['9','2','1']});
  const state={updates:['1','9'],history:[
    {workId:'2',episodeNumber:7,progress:100,last_read_at:'2026-10-05T08:00:01Z',finished:true,hasRead:true,version:'b'.repeat(64)},
    {workId:'1',episodeNumber:2,progress:31,last_read_at:'2026-10-05T15:30:00+05:00',finished:false,hasRead:true,version:'a'.repeat(64)}
  ]};
  const read=app.nodes.libraryReadList=new Element();read.id='libraryReadList';
  const recent=app.nodes.libraryContinueList, favorites=app.nodes.libraryFavoritesList;
  const c=app.context, calls=[], alerts=[];
  c.WEBNOVELS_CONFIG={episodeEntitlementsEnabled:true};
  c.currentActiveView='view-mypage';
  c.ReaderI18n={locale:()=> 'en',work:w=>w,t:(key,p)=>key+(p.title?' '+p.title:'')};
  c.ReaderNotifications={load:async()=>alerts.push('refresh')};
  c.ReaderHub.reset=()=>alerts.push('reset');
  c.WebNovelsAuth.api=async(path,opts)=>{
    assert.equal(path,'/api/v2/entitlements/reading');
    if(!opts)return state;
    const body=JSON.parse(opts.body);
    calls.push([opts.method,body]);
    state.history=state.history.filter(item=>item.workId!==body.workId);
    state.updates=state.updates.filter(id=>id!==body.workId);
    return {removed:true};
  };
  c.showToast=text=>alerts.push(text);
  return {...app,state,read,recent,favorites,calls,alerts};
}

test('full shelf sorts before paging, preserves a partially reread title and labels new episodes and finished works',async()=>{
  const app=progressFixture(), {recent,read,favorites}=app;
  const original=app.context.ReaderCatalog.reading;
  app.context.ReaderCatalog.reading=async(...args)=>({...await original(...args),next:null});
  await app.library.render(1);
  assert.match(recent.children[0].textContent,/작품 1static.libraryNew/);
  assert.match(read.children[0].textContent,/작품 1static.libraryNew/);
  assert.match(favorites.children[0].textContent,/작품 1static.libraryNew/);
  await read.children.at(-1).onclick();
  assert.equal(recent.children.length,1);
  assert.equal(read.children.length,2);
  assert.match(read.children[1].textContent,/작품 2static.libraryFinished/);
  assert.match(favorites.children[1].textContent,/작품 2static.libraryFinished/);
  assert.equal(favorites.children[2].textContent,'작품 9static.libraryNew');
  assert.doesNotMatch(favorites.textContent,/removeReading/);
  assert.doesNotMatch(read.textContent,/작품 8/);
  read.children[0].children[0].onclick();assert.deepEqual(app.opens,[{id:'1',number:2}]);
});

test('remove confirms the exact work, clears both lists and cached progress, and keeps favorites',async()=>{
  const app=progressFixture(),{context:c,recent,read,alerts,calls}=app;
  await app.library.render();
  const remove=recent.children[0].children[1];
  assert.equal(remove.tagName,'BUTTON');assert.match(remove.getAttribute('aria-label'),/작품 1/);
  c.confirm=msg=>{assert.match(msg,/작품 1/);return false;};
  await remove.onclick();assert.equal(calls.length,0);
  c.confirm=()=>true;
  await Promise.all([remove.onclick(),read.children[0].children[1].onclick()]);
  assert.deepEqual(calls,[['POST',{workId:'1',version:'a'.repeat(64)}]]);
  assert.deepEqual(alerts,['reset','refresh','static.readingRemoved']);
  assert.doesNotMatch(read.textContent+recent.textContent,/작품 1/);
  assert.equal(app.favorites.children.find(el=>el.textContent.includes('작품 1')).textContent,'작품 1');
  assert.equal(app.opens.length,0);
  await remove.onclick();assert.equal(calls.length,1);
  await app.library.render();
  assert.doesNotMatch(read.textContent,/작품 1/);
});

test('deletion reloads on conflict, falls back on state errors and ignores account changes',async()=>{
  const app=progressFixture(),{context:c,read,alerts}=app;
  const api=c.WebNovelsAuth.api, pending=deferred();
  c.confirm=()=>true;
  c.WebNovelsAuth.api=async(path,opts)=>{
    if(opts)throw Object.assign(Error('changed'),{code:'HISTORY_CHANGED'});
    return api(path);
  };
  await app.library.render();
  await read.children[0].children[1].onclick();
  assert.match(read.textContent,/작품 1/);assert.equal(alerts.at(-1),'static.readingChanged');
  c.WebNovelsAuth.api=async()=>{throw Error('unavailable');};
  await app.library.render();
  assert.match(read.textContent,/작품 8/);assert.match(read.textContent,/static.readingLimited/);
  assert.doesNotMatch(read.textContent,/removeReading/);
  c.WebNovelsAuth.api=(path,opts)=>opts?pending.promise:api(path);
  await read.children.at(-1).children[1].onclick();
  const action=read.children[0].children[1].onclick();
  alerts.length=0;app.setAccount('other');app.library.reset();
  pending.resolve({removed:true});await action;
  assert.equal(read.children.length,0);assert.deepEqual(alerts,[]);
});

test('library rows share the public cover and last episode progress without duplicate lookups', async()=>{
  const app=fixture({readingHistory:[
    {workId:'10',episodeNumber:2,progress:42.6},{workId:10,episodeNumber:5,progress:100}
  ],favorites:['10','20'],subscriptions:[{authorId:'9',name:'Author'}]});
  const read=app.nodes.libraryReadList=new Element(), search=addSearch(app);
  app.context.ReaderI18n={locale:()=> 'en',work:w=>w,t:(_,p)=>p?.number?'Episode '+p.number+' · '+p.progress+'%':'Other'};
  const original=app.context.ReaderCatalog.reading;
  app.context.ReaderCatalog.reading=async(...args)=>{
    const entry=await original(...args);
    entry.work.coverUrl='/images/cover-10.png';
    return entry;
  };
  await app.library.render();
  assert.deepEqual(app.requests,[{action:'reading',id:'10',number:2},{action:'work',id:'20'}]);
  const favorites=app.nodes.libraryFavoritesList;
  const untouched=favorites.children[1];
  assert.equal(untouched.children[0].src,'/images/cover-placeholder.png');
  assert.equal(untouched.children[1].children.length,1);
  assert.equal(app.nodes.libraryAuthorsList.children[0].children.length,0);
  search.favorite.write('10');
  for (const list of [app.nodes.libraryContinueList,read,favorites]){
    assert.equal(list.children.length,1);
    const row=list.children[0], [img,info]=row.children, [name,copy,bar]=info.children;
    assert.equal(row.tagName,'BUTTON');
    assert.equal(img.tagName,'IMG');assert.equal(img.src,'/images/cover-10.png');
    assert.equal(img.alt,'');assert.equal(img.width/img.height,2/3);
    assert.equal(img.loading,'lazy');assert.equal(img.decoding,'async');
    assert.equal(name.textContent,'작품 10');assert.equal(copy.textContent,'Episode 2 · 43%');
    assert.equal(bar.tagName,'PROGRESS');assert.equal(bar.value,43);assert.equal(bar.max,100);
    assert.equal(bar.getAttribute('aria-hidden'),'true');
    row.onclick();
  }
  assert.deepEqual(app.opens,[{id:'10',number:2},{id:'10',number:2},{id:'10'}]);
  const image=favorites.children[0].children[0];
  image.onerror();assert.equal(image.src,'/images/cover-placeholder.png');assert.equal(image.onerror,null);
  assert.equal(read.children[0].children[0].src,'/images/cover-10.png');
});

test('a saved zero is distinct from missing progress, and unsafe covers never become image sources', async()=>{
  const app=fixture({readingHistory:[-3,0,112,'bad'].map((progress,i)=>({workId:String(i+1),episodeNumber:1,progress}))});
  const original=app.context.ReaderCatalog.reading;
  app.context.ReaderCatalog.reading=async(...args)=>{
    const entry=await original(...args);
    entry.work.coverUrl='//untrusted.invalid/cover';
    return entry;
  };
  await app.library.render();
  const rows=app.nodes.libraryContinueList.children;
  for(const row of rows) assert.equal(row.children[0].src,'/images/cover-placeholder.png');
  assert.deepEqual(rows.map(row=>row.children[1].children[2]?.value),[0,0,100,undefined]);
  for(const row of rows.slice(0,3))assert.ok(row.textContent.includes(row.children[1].children[2].value+'%'));
});

test('paged search resolves only visible missing covers and drops stale catalog replies', async()=>{
  const app=fixture({favorites:['1','2','3','4']}), search=addSearch(app), late=deferred();
  let observer;
  app.context.IntersectionObserver=class {
    constructor(fn){this.fn=fn;this.targets=new Set();observer=this;}
    observe(img){this.targets.add(img);}
    unobserve(img){this.targets.delete(img);}
    disconnect(){this.targets.clear();}
    show(img){return this.fn([{target:img,isIntersecting:true}],this);}
  };
  app.context.ReaderHub.searchFavorites=async()=>({works:['1','3','4','5'].map(id=>({id,title:'작품 '+id})),hasMore:false});
  const original=app.context.ReaderCatalog.work;
  app.context.ReaderCatalog.work=async id=>id==='4'?late.promise:{...await original(id),coverUrl:'/images/'+id+'.png'};
  await app.library.render(2);
  search.favorite.write('작품');await search.flush();
  const [known,novel,comic]=app.nodes.libraryFavoritesList.children.map(row=>row.children[0]);
  assert.equal(known.src,'/images/1.png');assert.deepEqual([...observer.targets],[novel,comic]);
  assert.equal(app.requests.length,2);
  await observer.show(novel);assert.equal(novel.src,'/images/3.png');assert.equal(app.requests.length,3);
  const pending=observer.show(comic);
  app.setAccount('reader-b');app.library.reset();
  late.resolve({id:'4',coverUrl:'/images/old.png'});await pending;
  assert.equal(comic.src,'/images/cover-placeholder.png');assert.equal(observer.targets.size,0);
  assert.equal(app.nodes.libraryFavoritesList.children.length,0);
});

test('Continue omits fully read latest episodes while Read retains them, and a new release restores the work',async()=>{
  const app=fixture({readingHistory:[{workId:'1',episodeNumber:4,progress:100},{workId:'2',episodeNumber:2,progress:62}]});
  const history=app.nodes.libraryReadList=new Element();
  let next=null;
  const reading=app.context.ReaderCatalog.reading;
  app.context.ReaderCatalog.reading=async (...args)=>({...await reading(...args),next});
  await app.library.render();
  assert.doesNotMatch(app.nodes.libraryContinueList.textContent,/작품 1/);
  assert.match(app.nodes.libraryContinueList.textContent,/작품 2/);
  assert.match(history.textContent,/작품 1/);assert.doesNotMatch(history.textContent,/작품 2/);
  assert.equal(app.nodes.statReadingCount.textContent,'1');
  next={episodeNumber:7};await app.library.render();
  assert.match(app.nodes.libraryContinueList.textContent,/작품 1/);
  assert.equal(app.nodes.statReadingCount.textContent,'2');
  assert.equal(history.children.length,1);
});

test('Read includes older finished episodes outside the Continue page without requesting paid text',async()=>{
  const app=fixture({readingHistory:[{workId:'1',episodeNumber:3,progress:10},{workId:'2',episodeNumber:5,progress:96}]});
  const history=app.nodes.libraryReadList=new Element();
  await app.library.render(1);
  assert.match(history.textContent,/작품 2/);
  assert.deepEqual(app.requests.map(x=>x.action),['reading','work']);
});

test('Read keeps one latest position per eligible work, including rereads and partial progress',async()=>{
  const app=fixture({readingHistory:[{workId:'1',episodeNumber:3,progress:42},{workId:'1',episodeNumber:2,progress:90},
    {workId:'1',episodeNumber:1,progress:100},{workId:'2',episodeNumber:1,progress:100},
    {workId:'2',episodeNumber:4,progress:100},{workId:'3',episodeNumber:4,progress:89}]});
  const history=app.nodes.libraryReadList=new Element();
  app.context.ReaderI18n={locale:()=> 'en',work:w=>w,t:(k,p)=>k==='static.readEpisode'?'Episode '+p.number+' · '+p.progress+'% read':k};
  await app.library.render();
  assert.equal(history.children.length,2);
  assert.match(history.children[0].textContent,/Episode 3 · 42% read/);
  assert.match(history.children[1].textContent,/Episode 1 · 100% read/);
  assert.doesNotMatch(history.textContent,/Episode [24] ·/);
  assert.equal(app.requests.length,3);
  assert.equal(history.getAttribute('aria-busy'),'false');
  history.children[0].onclick();assert.deepEqual(app.opens,[{id:'1',number:3}]);
  const old=history.children[0];app.setAccount(null);app.library.reset();old.onclick();
  assert.equal(history.children.length,0);assert.equal(app.opens.length,1);
});

test('Read paginates works after deduplicating completed chapters',async()=>{
  const app=fixture({readingHistory:[{workId:1,episodeNumber:2,progress:100},{workId:'1',episodeNumber:1,progress:100},{workId:'2',episodeNumber:3,progress:100}]});
  const history=app.nodes.libraryReadList=new Element();
  await app.library.render(1);
  assert.equal(history.children.length,2);
  await history.children[1].onclick();
  assert.equal(history.children.length,2);
  history.children[0].onclick();history.children[1].onclick();
  assert.deepEqual(app.opens,[{id:'1',number:2},{id:'2',number:3}]);
});

test('a regular list restores the previously opened page count; a now unavailable work gets a safe fallback, never another work',async()=>{
  const ids=Array.from({length:45},(_,i)=>String(i+1)),app=fixture({favorites:ids}),search=addSearch(app),history=libraryHistory(app);
  savedRoute(app,'favorites','');
  await app.library.render();await app.nodes.libraryFavoritesList.children.at(-1).onclick();
  const originalRow=app.nodes.libraryFavoritesList.children[32];app.context.scrollY=430;originalRow.onclick();
  const token=history.detail[0].token,work=app.context.ReaderCatalog.work;app.requests.length=0;
  app.context.ReaderCatalog.work=id=>{if(String(id)==='33')throw error(403);return work(id);};
  app.context.scrollY=0;assert.ok(app.library.restoreHistoryEntry());await app.library.render();history.paint();
  assert.equal(app.requests.length,39);assert.equal(app.nodes.libraryFavoritesList.children.length,40);
  assert.ok(!app.nodes.libraryFavoritesList.children.some(row=>row.focused));assert.ok(search.favorite.input.focused);
  assert.deepEqual(history.scrolls,[430]);assert.ok(app.library.isReturnEntry(token,'33'));
  app.setAccount('reader-b');assert.equal(app.library.isReturnEntry(token,'33'),false);
  assert.equal(app.library.restoreHistoryEntry(),false);app.library.reset();app.setAccount('reader-a');
  assert.equal(app.library.isReturnEntry(token,'33'),false);
});

test('unrelated URLs and entries do not inherit a previous search, and new user input cancels pending scroll restoration',async()=>{
  const app=fixture({favorites:['8','9']}),search=addSearch(app),history=libraryHistory(app);
  savedRoute(app,'favorites','');await app.library.render();search.favorite.write('8');
  app.nodes.libraryFavoritesList.children[0].onclick();const origin=app.context.history.state;
  app.context.location.search='?work=9';assert.equal(app.library.restoreHistoryEntry(),false);
  app.context.location.search='';app.context.history.state={};assert.equal(app.library.restoreHistoryEntry(),false);
  await app.library.render();assert.equal(search.favorite.input.value,'');
  app.context.history.state=origin;assert.ok(app.library.restoreHistoryEntry());await app.library.render();
  const previous=app.nodes.libraryFavoritesList.children[0];search.favorite.write('9');history.paint();
  assert.deepEqual(history.scrolls,[]);assert.equal(previous.focused,undefined);
  assert.equal(app.nodes.libraryFavoritesList.textContent,'작품 9');previous.onclick();
  assert.equal(history.detail.length,1);
  const reloaded=fixture({favorites:['8','9']});libraryHistory(reloaded);savedRoute(reloaded,'favorites','');reloaded.context.history.state=origin;
  assert.equal(reloaded.library.restoreHistoryEntry(),false);
});

test('switching library tabs while a restored search is waiting cannot move focus or scroll back to favorites',async()=>{
  const app=fixture({favorites:Array.from({length:26},(_,i)=>String(i+1))}),search=addSearch(app),history=libraryHistory(app);
  const response={works:[{id:'25',title:'Book'}],hasMore:false}, pending=deferred();
  app.context.ReaderHub.searchFavorites=async()=>response;
  const favorites=savedRoute(app,'favorites','');
  await app.library.render();search.favorite.write('book');await search.flush();
  app.nodes.libraryFavoritesList.children[0].onclick();
  app.context.ReaderHub.searchFavorites=()=>pending.promise;assert.ok(app.library.restoreHistoryEntry());
  await app.library.render();await search.flush();
  favorites.classList.remove('active');savedRoute(app,'authors','');app.context.history.state={};
  app.library.revealSavedRow('authors');pending.resolve(response);await tick();history.paint();
  assert.deepEqual(history.scrolls,[]);assert.ok(!app.nodes.libraryFavoritesList.children.some(row=>row.focused));
});

test('only recent source entries can restore private search context',async()=>{
  const app=fixture({favorites:['8']}),history=libraryHistory(app);
  savedRoute(app,'favorites','');addSearch(app);
  for(let i=0;i<33;i++){
    app.context.history.state={};await app.library.render();app.nodes.libraryFavoritesList.children[0].onclick();
  }
  const first=history.detail[0].token,second=history.detail[1].token;
  assert.equal(app.library.isReturnEntry(first,'8'),false);assert.ok(app.library.isReturnEntry(second,'8'));
  app.context.history.state={libraryEntry:first};assert.equal(app.library.restoreHistoryEntry(),false);
});

test('private library filters work independently with Unicode, localized and original titles; clearing restores the list and focus',async()=>{
  const app=fixture({readingHistory:[],favorites:['10','20'],subscriptions:[{authorId:'5',name:'Ｍiyu'},{authorId:'6',name:'Maya'}]});
  const search=addSearch(app),pending=deferred();app.setActivity(()=>pending.promise);
  app.context.ReaderI18n={locale:()=>'en',t:key=>key,work:work=>({...work,title:work.localization?.title||work.title})};
  app.context.ReaderCatalog.work=async id=>id==='10'?{id,title:'원작',localization:{title:'Café'}}:{id,title:'Fox'};
  const loading=app.library.render();assert.ok(search.favorite.field.hidden&&search.author.field.hidden);
  pending.resolve({readingHistory:[],favorites:['10','20'],subscriptions:[{authorId:'5',name:'Ｍiyu'},{authorId:'6',name:'Maya'}]});
  await loading;assert.ok(!search.favorite.field.hidden&&!search.author.field.hidden);
  search.favorite.write(' CAFE\u0301 ');assert.equal(app.nodes.libraryFavoritesList.textContent,'Café');
  search.author.write('mIY');assert.equal(app.nodes.libraryAuthorsList.textContent,'Ｍiyu');
  search.favorite.write('원작');assert.equal(app.nodes.libraryFavoritesList.textContent,'Café');
  search.favorite.write('not saved');assert.equal(app.nodes.libraryFavoritesList.textContent,'static.noFavoriteMatches');
  assert.equal(app.nodes.libraryAuthorsList.textContent,'Ｍiyu');
  search.author.write('unfollowed');assert.equal(app.nodes.libraryAuthorsList.textContent,'static.noAuthorMatches');
  assert.equal(search.favorite.clear.hidden,false);search.favorite.clear.onclick();assert.ok(search.favorite.input.focused);
  assert.equal(search.favorite.clear.hidden,true);assert.equal(app.nodes.libraryFavoritesList.children.length,2);
  assert.equal(app.nodes.libraryAuthorsList.textContent,'static.noAuthorMatches');search.author.clear.onclick();
  assert.equal(app.nodes.libraryAuthorsList.children.length,2);assert.equal(app.requests.length,0);
  app.library.reset();assert.ok(search.favorite.field.hidden&&search.author.field.hidden);
});

test('large favorite searches use bounded server pages and ignore stale replies, nonmembers and duplicate rows',async()=>{
  const ids=Array.from({length:80},(_,i)=>String(i+1));
  const app=fixture({readingHistory:[],favorites:ids,subscriptions:[]}),search=addSearch(app),calls=[],wait=deferred();
  savedRoute(app,'favorites','?work=4');
  app.context.ReaderHub.searchFavorites=async (query,locale,offset)=>{
    calls.push({query,locale,offset});
    if(query==='old')return wait.promise;
    if(offset===0)return {works:[{id:'57',title:'Needle'},{id:'900',title:'Other reader'}],hasMore:true};
    return {works:[{id:'57',title:'Needle'},{id:'73',title:'Needle 2'}],hasMore:false};
  };
  await app.library.render();
  search.favorite.write('o');search.favorite.write('old');await search.flush();
  search.favorite.write('N');search.favorite.write('ＮEEDLE');await search.flush();
  const list=app.nodes.libraryFavoritesList;
  assert.deepEqual(calls,[{query:'old',locale:'en',offset:0},{query:'ＮEEDLE',locale:'en',offset:0}]);
  assert.equal(list.children[0].textContent,'Needle');assert.equal(list.children[0].focused,undefined);
  await list.children.at(-1).onclick();assert.equal(calls.at(-1).offset,2);
  assert.deepEqual(list.children.map(el=>el.textContent),['Needle','Needle 2']);
  wait.resolve({works:[{id:'6',title:'Late reply'}],hasMore:false});await tick();
  assert.deepEqual(list.children.map(el=>el.textContent),['Needle','Needle 2']);
  assert.equal(app.requests.length,20);
  search.favorite.clear.onclick();assert.equal(list.children.length,21);
  assert.equal(list.children[0].focused,undefined);assert.ok(search.favorite.input.focused);
});

test('failed searches retry the same query, direct saved links supersede filters and account changes discard late results',async()=>{
  const ids=Array.from({length:30},(_,i)=>String(i+1)), app=fixture({readingHistory:[],favorites:ids,subscriptions:[]});
  const search=addSearch(app),queued=deferred();let count=0;
  app.context.ReaderHub.searchFavorites=async query=>{
    if(query==='late')return queued.promise;
    if(++count===1)throw error(503);
    return {works:[{id:'24',title:'Found'}],hasMore:false};
  };
  await app.library.render();search.favorite.write('find');await search.flush();
  assert.equal(app.nodes.libraryFavoritesList.getAttribute('aria-busy'),'false');
  await app.nodes.libraryFavoritesList.children.at(-1).onclick();
  assert.equal(app.nodes.libraryFavoritesList.textContent,'Found');
  savedRoute(app,'favorites','?work=11');await app.library.render();
  assert.equal(search.favorite.input.value,'');assert.ok(app.nodes.libraryFavoritesList.children[0].focused);
  search.favorite.write('late');await search.flush();
  app.setAccount('reader-b');app.setActivity(async()=>({readingHistory:[],favorites:['7'],subscriptions:[]}));
  await app.library.render();queued.resolve({works:[{id:'7',title:'Old account'}],hasMore:false});await tick();
  assert.equal(search.favorite.input.value,'');assert.equal(app.nodes.libraryFavoritesList.textContent,'작품 7');
  assert.equal(app.nodes.libraryFavoritesList.children[0].focused,undefined);
});

test('a locale change reruns active searches without redirecting focus or accepting an old-language response',async()=>{
  const app=fixture({readingHistory:[],favorites:Array.from({length:25},(_,i)=>String(i+1)),subscriptions:[]});
  const search=addSearch(app),english=deferred(),requested=[];let locale='en';
  app.context.ReaderI18n={locale:()=>locale,t:key=>key,work:work=>work};
  app.context.ReaderHub.searchFavorites=async(query,language)=>{
    requested.push([query,language]);return language==='en'?english.promise:{works:[{id:'24',title:'푸른 달'}],hasMore:false};
  };
  savedRoute(app,'favorites','?work=24');await app.library.render();
  search.favorite.write('달');await search.flush();
  locale='ko';app.emit('reader:localechange');await tick();await search.flush();
  assert.deepEqual(requested,[['달','en'],['달','ko']]);assert.equal(search.favorite.input.value,'달');
  english.resolve({works:[{id:'24',title:'Blue moon'}],hasMore:false});await tick();
  assert.equal(app.nodes.libraryFavoritesList.textContent,'푸른 달');assert.equal(app.nodes.libraryFavoritesList.children[0].focused,undefined);
});

test('a saved work outside the initial page is displayed and focused when its requested tab becomes visible',async()=>{
  const app=fixture({readingHistory:[],favorites:Array.from({length:60},(_,i)=>String(i+1)),subscriptions:[]});
  const panel=savedRoute(app,'favorites','?work=57',false);
  await app.library.render();
  const row=app.nodes.libraryFavoritesList.children[0];
  assert.equal(row.textContent,'작품 57');
  assert.ok(row.classList.has('library-saved-target'));
  assert.equal(app.requests.length,20);
  assert.equal(row.focused,undefined);
  panel.classList.add('active');app.library.revealSavedRow('favorites');
  assert.ok(row.focused&&row.scrolled);
  assert.equal(app.opens.length,0);
  await app.nodes.libraryFavoritesList.children.at(-1).onclick();
  assert.equal(app.nodes.libraryFavoritesList.children[0].focused,undefined);
  assert.equal(new Set(app.nodes.libraryFavoritesList.children.map(el=>el.textContent)).size,41);
});

test('a saved author arriving after tab selection is identified by author ID even when pen names match',async()=>{
  const app=fixture({readingHistory:[],favorites:[],subscriptions:[{authorId:'18',name:'A'},{authorId:'19',name:'A'}]});
  savedRoute(app,'authors','?author=19');
  app.library.revealSavedRow('authors');await app.library.render();
  const [first,second]=app.nodes.libraryAuthorsList.children;
  assert.equal(first.focused,undefined);assert.equal(first.classList.has('library-saved-target'),false);
  assert.ok(second.focused&&second.scrolled);assert.equal(second.tabIndex,-1);
  app.context.location.pathname='/library/favorites';app.context.location.search='';
  app.library.revealSavedRow('favorites');
  assert.equal(second.classList.has('library-saved-target'),false);
});

test('unowned or unpublished targets, invalid links and superseded routes cannot highlight a member row',async()=>{
  for(const query of ['?work=20','?work=10&work=20','?work=1e1','?author=10']){
    const app=fixture({readingHistory:[],favorites:['10'],subscriptions:[]});
    savedRoute(app,'favorites',query);
    await app.library.render();
    assert.deepEqual(app.requests,[{action:'work',id:'10'}]);
    assert.ok(app.nodes.libraryFavoritesList.children.every(el=>!el.focused&&!el.classList.has('library-saved-target')));
  }
  const app=fixture({readingHistory:[],favorites:['10','20'],subscriptions:[]});
  savedRoute(app,'favorites','?work=20');
  const original=app.context.ReaderCatalog.work;
  app.context.ReaderCatalog.work=async id=>{if(id==='20')throw error(403);return original(id);};
  await app.library.render();
  assert.equal(app.nodes.libraryFavoritesList.children[0].textContent,'작품 10');
  assert.ok(app.nodes.libraryFavoritesList.children.every(el=>!el.focused&&!el.classList.has('library-saved-target')));
  const pending=deferred();
  app.context.ReaderCatalog.work=id=>id==='20'?pending.promise:original(id);
  const stale=app.library.render();await tick();
  app.context.location.pathname='/library/authors';app.context.location.search='';
  pending.resolve({id:'20',title:'이전 대상'});await stale;
  assert.ok(app.nodes.libraryFavoritesList.children.every(el=>!el.focused&&!el.classList.has('library-saved-target')));
});

test('favorites-only pagination is reachable inside its own panel and actual author count is synchronized',async()=>{
  const app=fixture({readingHistory:[],favorites:Array.from({length:25},(_,i)=>String(10+i)),subscriptions:[{name:'비즈피어'},{name:'작가 2'}]});
  await app.library.render();assert.equal(app.nodes.libraryFavoritesList.children.length,21);assert.equal(app.nodes.libraryContinueList.children.length,1);
  assert.equal(app.nodes.statFavoriteCount.textContent,'25');assert.equal(app.nodes.statAuthorCount.textContent,'2');assert.equal(app.nodes.statCreatorCount.textContent,'2');
  const more=app.nodes.libraryFavoritesList.children.at(-1);assert.match(more.textContent,/더 보기/);await more.onclick();
  assert.equal(app.nodes.libraryFavoritesList.children.length,25);assert(!app.nodes.libraryFavoritesList.children.some(child=>child.textContent.includes('더 보기')));
  app.nodes.libraryFavoritesList.children.at(-1).onclick();assert.equal(app.opens.at(-1).id,'34');assert.equal(app.nodes.libraryFavoritesList.getAttribute('aria-busy'),'false');
});

test('favorite 503 preserves loaded reading and author panels and uses unknown counts until retry succeeds',async()=>{
  const app=fixture({readingHistory:[{workId:'10',episodeNumber:9,progress:42}],favorites:['20'],subscriptions:[{name:'실제 작가'}]});
  let fail=true;const original=app.context.ReaderCatalog.work;app.context.ReaderCatalog.work=async id=>{if(fail)throw error(503);return original(id);};
  await app.library.render();assert.equal(app.nodes.libraryContinueList.children[0].children[1].children[0].textContent,'작품 10');
  assert.match(app.nodes.libraryContinueList.children[0].children[1].textContent,/9화 · 현재 회차 42%/);assert.match(app.nodes.libraryAuthorsList.textContent,/실제 작가/);
  assert.match(app.nodes.libraryFavoritesList.textContent,/불러오지 못했습니다/);assert.equal(app.nodes.statFavoriteCount.textContent,'—');assert.equal(app.nodes.statReadingCount.textContent,'1');
  assert.match(app.nodes.libraryLoadStatus.textContent,/일부 서재 목록/);fail=false;
  await app.nodes.libraryFavoritesList.children.find(child=>child.tagName==='BUTTON').onclick();
  assert.equal(app.nodes.libraryFavoritesList.children[0].textContent,'작품 20');assert.equal(app.nodes.statFavoriteCount.textContent,'1');
});

test('reading 503 does not turn a valid favorites or subscriptions list into a failure',async()=>{
  const app=fixture({readingHistory:[{workId:'10',episodeNumber:4}],favorites:['20'],subscriptions:[{name:'작가'}]});
  app.context.ReaderCatalog.reading=async()=>{throw error(503);};await app.library.render();
  assert.match(app.nodes.libraryContinueList.textContent,/이어보기 목록을 불러오지 못/);assert.equal(app.nodes.statReadingCount.textContent,'—');
  assert.equal(app.nodes.libraryFavoritesList.children[0].textContent,'작품 20');assert.equal(app.nodes.statFavoriteCount.textContent,'1');assert.equal(app.nodes.statAuthorCount.textContent,'1');
});

test('withdrawn or forbidden entries stay out of public rows while more pages remain reachable',async()=>{
  const app=fixture({readingHistory:[{workId:'10',episodeNumber:4},{workId:'20',episodeNumber:9,progress:70}],favorites:['10','20'],subscriptions:[]});
  const reading=app.context.ReaderCatalog.reading,work=app.context.ReaderCatalog.work;
  app.context.ReaderCatalog.reading=async(id,number)=>{if(id==='10')throw error(403);return reading(id,number);};
  app.context.ReaderCatalog.work=async id=>{if(id==='10')throw error(404);return work(id);};
  await app.library.render(1);assert.match(app.nodes.libraryContinueList.textContent,/이어볼 수 있는 공개 회차가 없습니다/);
  assert.match(app.nodes.libraryFavoritesList.textContent,/등록된 공개 관심 작품이 없습니다/);
  const more=app.nodes.libraryContinueList.children.at(-1);assert.match(more.textContent,/더 보기/);await more.onclick();
  assert.equal(app.nodes.libraryContinueList.children[0].children[1].children[0].textContent,'작품 20');app.nodes.libraryContinueList.children[0].onclick();
  assert.deepEqual(app.opens.at(-1),{id:'20',number:9});assert.equal(app.nodes.libraryFavoritesList.children[0].children[1].children[0].textContent,'작품 20');
});

test('a newer account render and reset cannot be overwritten or acted on by an older activity response',async()=>{
  const app=fixture({readingHistory:[],favorites:['20'],subscriptions:[]});const pending=deferred();let calls=0;
  app.setActivity(()=>++calls===1?pending.promise:Promise.resolve({readingHistory:[],favorites:['20'],subscriptions:[{name:'새 계정 작가'}]}));
  const old=app.library.render();assert.equal(app.nodes.libraryFavoritesList.getAttribute('aria-busy'),'true');assert.equal(app.nodes.statFavoriteCount.textContent,'—');
  app.setAccount('reader-b');await app.library.render();pending.resolve({readingHistory:[],favorites:['10'],subscriptions:[{name:'이전 계정 작가'}]});await old;
  assert.equal(app.nodes.libraryFavoritesList.children[0].textContent,'작품 20');assert.doesNotMatch(app.nodes.libraryAuthorsList.textContent,/이전/);
  const staleButton=app.nodes.libraryFavoritesList.children[0];app.library.reset();staleButton.onclick();assert.equal(app.opens.length,0);
  assert.equal(app.nodes.libraryFavoritesList.children.length,0);assert.equal(app.nodes.statAuthorCount.textContent,'—');assert.equal(app.nodes.libraryLoadStatus.textContent,'');
});

test('same-account late catalog rows cannot replace a newer render',async()=>{
  const app=fixture();const pending=deferred();let calls=0;
  app.setActivity(async()=>({readingHistory:[],favorites:[++calls===1?'10':'20'],subscriptions:[]}));
  const original=app.context.ReaderCatalog.work;app.context.ReaderCatalog.work=id=>id==='10'?pending.promise:original(id);
  const old=app.library.render();await tick();await app.library.render();pending.resolve({id:'10',title:'늦은 이전 작품'});await old;
  assert.equal(app.nodes.libraryFavoritesList.children[0].textContent,'작품 20');assert.equal(app.nodes.statFavoriteCount.textContent,'1');
});

test('login, empty activity and activity failure are distinct and stored labels remain plain text',async()=>{
  const app=fixture();app.setAccount(null);await app.library.render();assert.match(app.nodes.libraryLoadStatus.textContent,/로그인 후/);assert.equal(app.nodes.statFavoriteCount.textContent,'—');
  app.setAccount('reader-a');await app.library.render();assert.match(app.nodes.libraryContinueList.textContent,/아직 읽은 작품이 없습니다/);assert.match(app.nodes.libraryFavoritesList.textContent,/등록된 공개 관심 작품이 없습니다/);assert.equal(app.nodes.statFavoriteCount.textContent,'0');
  app.setActivity(async()=>{throw error(503);});await app.library.render();assert.match(app.nodes.libraryLoadStatus.textContent,/불러오지 못/);assert.equal(app.nodes.statAuthorCount.textContent,'—');
  app.setActivity(async()=>({readingHistory:[],favorites:['10'],subscriptions:[{name:'<img onerror=1>'}]}));
  app.context.ReaderCatalog.work=async()=>({id:'10',title:'<svg onload=1>'});await app.library.render();
  assert.equal(app.nodes.libraryFavoritesList.children[0].textContent,'<svg onload=1>');assert.equal(app.nodes.libraryFavoritesList.children[0].children[1].children[0].children.length,0);
  assert.equal(app.nodes.libraryAuthorsList.children[0].textContent,'<img onerror=1>');assert.equal(app.nodes.libraryAuthorsList.children[0].children.length,0);
});

test('discovery-off library resolves only the existing public cache without requesting an inactive catalog',async()=>{
  const app=fixture({readingHistory:[{workId:'10',episodeNumber:4,progress:25}],favorites:['10'],subscriptions:[]});
  app.context.ReaderCatalog.active=()=>false;app.context.ReaderCatalog.work=()=>assert.fail('inactive catalog cannot be requested');
  app.context.getPublishedWorks=()=>[{id:'10',title:'기존 공개 작품',episodes:[{episodeNumber:4}]}];await app.library.render();
  assert.equal(app.nodes.libraryFavoritesList.children[0].children[1].children[0].textContent,'기존 공개 작품');assert.equal(app.nodes.libraryContinueList.children[0].children[1].children[0].textContent,'기존 공개 작품');
});
