import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {parse} from 'parse5';
import {transform} from 'esbuild';

const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
const html=await read('public/index.html'),css=await read('public/css/reader-shell.css'),reader=await read('public/js/reader/reader.js');
const errors=[],tree=parse(html,{onParseError:error=>errors.push(error)}),nodes=[];
function walk(node){if(node.tagName)nodes.push(node);for(const child of node.childNodes||[])walk(child);}walk(tree);
const attr=(node,key)=>node?.attrs?.find(item=>item.name===key)?.value;
const byId=id=>nodes.find(node=>attr(node,'id')===id);
const within=(node,ancestor)=>{for(let parent=node?.parentNode;parent;parent=parent.parentNode)if(parent===ancestor)return true;return false;};

test('reader shell keeps one set of landmarks, real search forms and shareable type navigation',async()=>{
  assert.deepEqual(errors,[]);
  const ids=nodes.map(node=>attr(node,'id')).filter(Boolean);assert.equal(new Set(ids).size,ids.length,'duplicate DOM IDs');
  assert.equal(byId('readerMain').tagName,'main');assert.equal(attr(byId('readerMain'),'tabindex'),'-1');
  const nav=byId('readerPrimaryNav'),allLinks=nodes.filter(node=>node.tagName==='a'&&within(node,nav));
  const testLinks=allLinks.filter(link=>attr(link,'data-points-test-entry')!==undefined);
  assert.equal(testLinks.length,1,'one explicitly gated TEST entry');
  assert.equal(attr(testLinks[0],'hidden'),'','TEST entry is hidden in default HTML');
  assert.equal(attr(testLinks[0],'href'),'/reading-test');
  assert.equal(attr(testLinks[0],'onclick'),'return handleReaderRouteClick(event)');
  const links=allLinks.filter(link=>attr(link,'data-points-test-entry')===undefined);
  assert(links.every(link=>attr(link,'hidden')===undefined),'ordinary navigation remains visible');
  assert.deepEqual(links.map(link=>attr(link,'href')),['/home','/discover?type=NOVEL','/discover?type=WEBTOON','/recommendations','/discover?sort=popular','/discover?sort=new','/discover?status=COMPLETED']);
  assert(allLinks.every(link=>!attr(link,'class')?.split(' ').includes('nav-link')),'generic navigation must not drop queries');
  for(const [formId,inputId]of [['desktopHeaderSearch','inputSearchHeader'],['mobileSearchBarWrap','inputSearchMobile']]){
    const form=byId(formId),input=byId(inputId);assert.equal(form.tagName,'form');assert.equal(attr(form,'action'),'/discover');
    assert.equal(attr(form,'onsubmit'),'submitReaderSearch(event)');assert(within(input,form));assert.equal(attr(input,'name'),'q');
    assert.equal(attr(input,'type'),'search');assert.equal(attr(input,'maxlength'),'100');assert.equal(attr(input,'readonly'),undefined);
    assert(nodes.some(node=>node.tagName==='label'&&attr(node,'for')===inputId));
  }
  const bottom=byId('mobileBottomNav');
  assert.deepEqual(nodes.filter(node=>within(node,bottom)&&['a','button'].includes(node.tagName)&&attr(node,'hidden')===undefined).map(node=>attr(node,'id')),['bnavHome','bnavDiscover','bnavLibrary','bnavRecommendations','bnavMore']);
});

test('discover opens to one search, six genre toggles and works, without secondary type tabs or a filter panel',()=>{
  for(const id of ['recentNovelsSection','webtoonsSection','heroFeaturedSection','sectionContinueReading'])assert(within(byId(id),byId('view-home')),id);
  for (const id of ['discoverFilterDashboard','filterStatusGroup','discoverTagFilters','discoverV2Filters','btnDiscoverSearch']) assert.equal(byId(id),undefined);
  assert(!nodes.some(node=>attr(node,'data-discover-type')));
  assert.equal(attr(byId('discoverHeading'),'class'),'sr-only');
  assert.equal(attr(byId('discoverQuery'),'placeholder'),'Title, author, or keywords');
  assert.deepEqual(nodes.filter(node=>within(node,byId('discoverGenreFilters'))).map(node=>attr(node,'data-genre')),['로맨스','판타지','일상','모험','미스터리','호러']);
  for(const id of ['selectDiscoverSort','discoverResultsCount','discoverActiveFilters','discoverQuery'])assert(within(byId(id),byId('view-discover')),id);
  assert(nodes.indexOf(byId('discoverWorksGrid')) < nodes.indexOf(byId('translationShelf')));
  const tabs=nodes.filter(n=>attr(n,'data-library-tab'));
  assert.deepEqual(tabs.map(n=>attr(n,'data-library-tab')),['continue','favorites','authors','read']);
  for (const tab of tabs) assert.equal(attr(byId(attr(tab,'aria-controls')),'aria-labelledby'),attr(tab,'id'));
  assert(within(byId('readerCollection'),byId('libraryPurchases')));
  assert.equal(byId('libraryPurchases').tagName,'details');
  const panels = {
    continue:['libraryContinueList','libraryPurchases','readerNotificationsPanel','libraryManager'],
    favorites:['libraryFavoriteSearch','libraryManageFavorites','libraryFavoriteOrganizer','libraryFavoritesList'],
    authors:['libraryAuthorSearch','libraryAuthorsList'],
    read:['libraryReadList']
  };
  for (const [name, ids] of Object.entries(panels)) {
    const panel=byId('libraryTab-'+name);
    for (const id of Object.values(panels).flat()) {
      assert.equal(nodes.filter(n=>attr(n,'id')===id).length,1,id);
      assert.equal(within(byId(id),panel),ids.includes(id),name+' / '+id);
    }
  }
  assert(nodes.indexOf(byId('libraryContinueList'))<nodes.indexOf(byId('libraryPurchases')));
  assert(nodes.indexOf(byId('libraryPurchases'))<nodes.indexOf(byId('readerNotificationsPanel')));
  assert.equal(attr(byId('libraryManageFavorites'),'aria-controls'),'libraryFavoriteOrganizer');
  assert.equal(attr(byId('continueCardCover'),'src'),undefined,'no mock continuation artwork');
  for(const id of ['genreRecSection','todayFreeSection','goldenBestSection'])assert.equal(attr(byId(id),'hidden'),'');
  for(const id of ['creatorTabsBar','creatorTab-works','adminOperationsShell'])assert(byId(id),'workspace contract '+id);
  assert.doesNotMatch(html,/getElementById\('btnSearchOpen'\)\.click/,'library discovery entry must resolve');
});

test('responsive reader styles parse and preserve workspace, hidden and reader image boundaries',async()=>{
  const result=await transform(css,{loader:'css'});assert.deepEqual(result.warnings,[]);
  assert.match(css,/repeat\(6, minmax\(0, 1fr\)\)/);assert.match(css,/@media \(max-width: 600px\)[\s\S]*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css,/safe-area-inset-bottom/);assert.match(css,/body\.portal-fullscreen-mode :is\(#readerPrimaryNav, #mobileBottomNav/);
  assert.match(css,/body\[data-active-view="view-reader"\] :is\(#mainHeader, #mobileBottomNav/);
  assert.match(css,/body\[data-active-view\] \[hidden\] \{ display: none !important/);
  assert.doesNotMatch(css,/reader-paper|creator-rich-body|\.webtoon-panel|data-user-role/);
  assert.match(css,/:focus-visible/);assert.match(css,/#discoverGenreFilters \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(css,/body\[data-active-view="view-work-detail"\] \.sticky-bottom-cta \{ bottom: calc\(64px \+ env\(safe-area-inset-bottom/);
  const path=attr(nodes.find(node=>node.tagName==='link'&&attr(node,'href')?.startsWith('/css/reader-shell.css')),'href');
  assert(path?.includes('?v='));await readFile(new URL('../public'+path.split('?')[0],import.meta.url));
});

test('legacy home uses real published chapters, supports both types and does not invent ranking metrics',async()=>{
  class Element{
    constructor(tag='div'){this.tagName=tag;this.children=[];this.attrs={};this.hidden=false;this.classList={contains:value=>value==='reader-work-grid'};}
    append(...items){this.children.push(...items);}replaceChildren(...items){this.children=[...items];this.textContent='';}
    setAttribute(key,value){this.attrs[key]=value;}getAttribute(key){return key==='href'?this.href:this.attrs[key];}
  }
  const ids=['recentNovelsGrid','webtoonsGrid','recentNovelsHeading','recentWebtoonsHeading','homeCatalogStatus','recentNovelsSection','webtoonsSection',
    'heroFeaturedSection','editorialSpotlightSection','trendingWorksSection','newWorksSection','completedWorksSection','goldenBestSection','todayFreeSection','genreRecSection'];
  const nodes=Object.fromEntries(ids.map(id=>[id,new Element()])),routes=[];
  const works=[{id:'11',title:'<img onerror=alert(1)>',author:'실제 작가',contentType:'NOVEL',status:'COMPLETED',episodes:[{id:'91'}]},
    {id:'12',title:'실제 웹툰',contentType:'WEBTOON',episodes:[{id:'92'}]},{id:'13',title:'공개 회차 없음',contentType:'NOVEL',episodes:[]}];
  const context={ReaderDiscovery:{active:()=>false},WEBNOVELS_CONFIG:{webtoonServiceEnabled:true},getPublishedWorks:()=>works,
    getWorkCover:()=>'/covers/actual.webp',getAuthorName:work=>work.author||'작가',navigateTo:path=>routes.push(path),
    document:{getElementById:id=>nodes[id]||null,createElement:tag=>new Element(tag)}};context.window=context;vm.createContext(context);
  const start=reader.indexOf('async function renderHomeWorks()');vm.runInContext(reader.slice(start,reader.indexOf('// --- 2. 탐색',start)),context);
  await context.renderHomeWorks();assert.equal(nodes.recentNovelsGrid.children.length,1);assert.equal(nodes.webtoonsGrid.children.length,1);
  const card=nodes.recentNovelsGrid.children[0];assert.equal(card.children[1].children[0].textContent,works[0].title);
  assert.equal(card.children[1].children[2].textContent,'완결 · 전체이용가 · 공개 1화');assert.equal(card.children[1].children.length,3);
  card.onclick({button:0,preventDefault(){}});assert.equal(routes[0],'/works/11');
  context.WEBNOVELS_CONFIG.webtoonServiceEnabled=false;await context.renderHomeWorks();assert.match(nodes.webtoonsGrid.textContent,/준비 중/);
  context.getPublishedWorks=()=>[];
  await context.renderHomeWorks();assert.match(nodes.recentNovelsGrid.children[0].textContent,/표시할 작품이 없습니다/);
  context.getPublishedWorks=()=>works;
  context.WEBNOVELS_CONFIG.webtoonServiceEnabled=true;
  works[1].episodes=Array.from({length:10},(_,id)=>({id}));
  works[1].rating='AGE_15';
  Object.assign(context,{addEventListener(){},dispatchEvent(){},CustomEvent});
  context.document.querySelectorAll=()=>[];
  for(const name of ['reader-feature-messages','reader-shell-messages','reader-arabic-messages','reader-i18n']){
    vm.runInContext(await read('public/js/core/'+name+'.js'),context);
  }
  for(const [locale,single,ten] of [
    ['en','Completed · All ages · 1 published episode','Ongoing · Ages 15+ · 10 published episodes'],
    ['ko','완결 · 전체이용가 · 공개 1화','연재 중 · 15세 이상 · 공개 10화'],
    ['ja','完結 · 全年齢 · 公開1話','連載中 · 15歳以上 · 公開10話'],
    ['zh-Hans','已完结 · 全年龄 · 已发布1章','连载中 · 15岁以上 · 已发布10章'],
    ['ar','مكتمل · لجميع الأعمار · حلقة واحدة منشورة','مستمر · من عمر 15 عامًا · عدد الحلقات المنشورة: 10']
  ]){
    context.ReaderI18n.setLocale(locale);
    await context.renderHomeWorks();
    assert.equal(nodes.recentNovelsGrid.children[0].children[1].children[2].textContent,single);
    assert.equal(nodes.webtoonsGrid.children[0].children[1].children[2].textContent,ten);
  }
});

test('changing catalog type keeps the current query through the shared URL filter',()=>{
  const calls=[],context={updateDiscoverTypeControls(){},discoverFilterState:{},ReaderDiscovery:{active:()=>true,filter:(key,value)=>calls.push([key,value])}};
  context.window=context;vm.createContext(context);const start=reader.indexOf('window.setDiscoverType = function');
  vm.runInContext(reader.slice(start,reader.indexOf('\n};',start)+4),context);context.setDiscoverType('WEBTOON');
  assert.deepEqual(calls,[['type','WEBTOON']]);
});
