/* Published display documents only. Rankings and catalog flags never fill manual selections. */
(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  const kinds=['ALL','NOVEL','WEBTOON'],blockKeys=['hero','recommendations','latest','ranking','notice'];
  const menuPaths={home:'/home',novel:'/discover?type=NOVEL',webtoon:'/discover?type=WEBTOON',recommendations:'/recommendations',ranking:'/discover?sort=popular'};
  const titles={hero:'대표 추천',recommendations:'추천 작품',latest:'최근 공개',ranking:'최근 7일 많이 읽은 작품',notice:'공지'};
  const decimal=value=>typeof value==='string'&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
  const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const text=(value,max)=>typeof value==='string'&&value.length<=max;
  const date=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
  let homeTurn=0,pageTurn=0,viewerTurn=0,chromeTurn=0,homeData=null,chromeData=null;
  let currentPage=null,currentViewer=null;
  const menuDefaults=new Map();
  const view=id=>!window.currentActiveView||window.currentActiveView===id;
  const node=(parent,tag,value,cls)=>{const item=(parent?.ownerDocument||document).createElement(tag);if(value!=null)item.textContent=String(value);if(cls)item.className=cls;parent?.append(item);return item;};
  const t = (source, params = {}) => window.ReaderI18n?.t(source, params) ?? source.replace(/\{(\w+)\}/g, (_, key) => params[key] ?? '');
  function localized(item, label, attribute) {
    if (!item) return item;
    const render = typeof label === 'function' ? label : () => t(label);
    if (window.ReaderFeatureCopy) window.ReaderFeatureCopy.bind(item, render, attribute);
    else if (attribute) item.setAttribute(attribute, render());
    else item.textContent = render();
    return item;
  }
  const message = (parent, tag, label, cls) => localized(node(parent, tag, null, cls), label);
  function link(parent,label,path,cls){
    const item=label ? message(parent,'a',label,cls) : node(parent,'a',null,cls);item.href=path;
    item.onclick=event=>{if(event&&(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button>0))return;
      if(typeof window.navigateTo!=='function'||!/^\/(?:works\/|home(?:$|\?)|discover(?:$|\?)|recommendations(?:$|\?))/.test(path))return;
      event?.preventDefault();window.navigateTo(path);};return item;
  }
  const status=(parent,label)=>{const item=message(parent,'p',label,'reader-display-status');item.setAttribute('role','status');return item;};
  function retry(parent,action){const button=message(parent,'button','다시 시도','btn btn-outline');button.type='button';button.onclick=action;return button;}
  function safeHref(value){
    if(typeof value!=='string')return null;
    if(/^\/(?:home|discover|recommendations)\/?$/.test(value)||/^\/company\/?$/.test(value)||/^\/policies\/(?:terms|privacy|refund|settlement)\/?$/.test(value))return value;
    const match=value.match(/^\/works\/([1-9][0-9]{0,18})$/);return match&&decimal(match[1])?value:null;
  }
  function cover(value){
    if(typeof value!=='string'||!value||/[<>"'`()\\\s]/.test(value)||!(/^(?:\/(?!\/)|https:\/\/)/.test(value)))return null;
    try{const parsed=new URL(value,window.location?.origin||'https://display.invalid');return parsed.username||parsed.password||!['https:','http:'].includes(parsed.protocol)?null:value;}catch{return null;}
  }
  function work(value){
    if(!value||!decimal(value.id)||!text(value.title,500)||!text(value.author,500)||!['NOVEL','WEBTOON'].includes(value.content_type)||
      !['ALL','AGE_15'].includes(value.rating)||!Number.isSafeInteger(value.episode_count)||value.episode_count<1)throw Error('INVALID_DISPLAY');
    return value;
  }
  function validate(value,{type='ALL',offset=0}={}){
    if(!value||value.ready!==true||!(value.revision==='0'||uuid(value.revision))||!Array.isArray(value.items)||value.items.length>24||
      value.offset!==offset||value.limit!==24||!Number.isSafeInteger(value.total)||value.total<0||typeof value.hasMore!=='boolean'||
      value.hasMore!==(value.nextOffset!==null)||value.nextOffset!==null&&value.nextOffset!==offset+24||!value.home||!Array.isArray(value.home.featured)||value.home.featured.length>8)throw Error('INVALID_DISPLAY');
    if(value.publication!==null&&(!value.publication||!uuid(value.publication.id)||!date(value.publication.startsAt)||value.publication.endsAt!==null&&!date(value.publication.endsAt)))throw Error('INVALID_DISPLAY');
    const seen=new Set();for(const item of value.items){work(item);if(seen.has(item.id)||type!=='ALL'&&item.content_type!==type)throw Error('INVALID_DISPLAY');seen.add(item.id);}
    for(const key of ['new','completed'])if(value.home[key]!==undefined)value.home[key].forEach(work);
    if(value.home.hero!==null)work(value.home.hero);const featured=new Set();for(const item of value.home.featured){work(item);if(featured.has(item.id))throw Error('INVALID_DISPLAY');featured.add(item.id);}
    if(value.publication===null&&(value.items.length||value.home.hero||value.home.featured.length))throw Error('INVALID_DISPLAY');
    if(!Array.isArray(value.blocks)||value.blocks.length!==5||new Set(value.blocks.map(item=>item?.key)).size!==5||
      value.blocks.some(item=>!blockKeys.includes(item.key)||typeof item.enabled!=='boolean'||!text(item.title,60)))throw Error('INVALID_DISPLAY');
    if(!Array.isArray(value.menus)||value.menus.length!==5||new Set(value.menus.map(item=>item?.key)).size!==5||
      value.menus.some(item=>!Object.hasOwn(menuPaths,item.key)||!text(item.label,20)||!item.label.trim()||typeof item.visible!=='boolean')||
      value.menus.find(item=>item.key==='home')?.visible!==true)throw Error('INVALID_DISPLAY');
    if(!Array.isArray(value.notices)||value.notices.length>10||!text(value.footerNote,300)||value.notices.some(item=>!item||!uuid(item.id)||!text(item.title,80)||!text(item.body,2000)||
      item.href!==''&&!safeHref(item.href)||typeof item.enabled!=='boolean'||item.startsAt!==null&&!date(item.startsAt)||item.endsAt!==null&&!date(item.endsAt)))throw Error('INVALID_DISPLAY');
    return value;
  }
  const pending = new Map();
  async function request({type='ALL',offset=0}={},owner){
    const locale = window.ReaderI18n?.locale() || 'ko';
    const params = new URLSearchParams({offset:String(offset),type});
    if (locale !== 'ko') params.set('locale', locale);
    if(!owner)return loadDisplay(type,offset,locale,params);
    const key=params.toString(),previous=pending.get(key);
    // A new refresh from the same consumer supersedes an older navigation.
    if(previous&&!previous.owners.has(owner)){
      previous.owners.add(owner);return previous.promise;
    }
    const entry={owners:new Set([owner])};
    entry.promise=loadDisplay(type,offset,locale,params).finally(()=>{
      if(pending.get(key)===entry)pending.delete(key);
    });
    pending.set(key,entry);
    return entry.promise;
  }
  async function loadDisplay(type,offset,locale,params){
    const response=await fetch('/api/v2/display?'+params,{credentials:'omit',cache:'no-store',redirect:'error'});
    if(!response.ok)throw Error('DISPLAY_UNAVAILABLE');
    const data = validate(await response.json(),{type,offset});
    for (const item of [...data.items, data.home.hero, ...data.home.featured, ...(data.home.new||[]), ...(data.home.completed||[])]) {
      if (item) window.ReaderI18n?.rememberWork(item, locale);
    }
    return data;
  }
  function card(parent,item,{hero=false,lead=false}={}){
    const anchor=link(parent,'','/works/'+item.id,'reader-display-card'+(hero?' reader-display-hero-card':''));
    const art=node(anchor,'div',null,'reader-display-cover'),source=cover(item.cover_image);
    if(source){
      const image=node(art,'img');
      image.alt='';image.width=320;image.height=480;
      image.loading=hero||lead?'eager':'lazy';image.decoding='async';
      if(hero||lead)image.fetchPriority='high';
      image.src=source;
    }
    else message(art,'span','표지 준비 중','reader-display-cover-placeholder');
    const info=node(anchor,'div',null,'reader-display-info');
    const copy = () => window.ReaderI18n?.work(item) || item;
    const title = message(info,'h3',() => copy().title);
    title.dir = 'auto';
    localized(title, () => copy().titleLanguage || item.originalLanguage || 'ko', 'lang');
    const byline=node(info,'p',null,'reader-display-author');
    node(byline,'bdi',item.author);
    message(byline,'span',item.content_type==='WEBTOON'?'웹툰':'웹소설','reader-display-kind');
    message(info,'p',() => [t(item.status==='COMPLETED'||item.is_completed?'완결':item.status==='PAUSED'?'휴재':'연재 중'),
      t(item.rating==='AGE_15'?'15세 이상':'전체이용가'),t(item.episode_count===1?'공개 1화':'공개 {count}화',{count:item.episode_count})].join(' · '),'reader-display-meta');
    if(text(item.caption,120)&&item.caption)node(info,'p',item.caption,'reader-display-caption');return anchor;
  }
  function chrome(data){
    chromeData=data;
    const managed=[...document.querySelectorAll?.('[data-reader-route]')||[]].filter(item=>Object.hasOwn(menuPaths,item.dataset?.readerRoute));
    for(const item of managed){
      const key=item.dataset.readerRoute,config=data.menus.find(menu=>menu.key===key);if(!menuDefaults.has(item))menuDefaults.set(item,{hidden:item.hidden===true});
      item.hidden=menuDefaults.get(item).hidden||!config.visible;
      const label=item.querySelector?.('[data-reader-label]')||item.querySelector?.('span')||item;
      localized(label, config.label);
    }
    const parents=new Set(managed.map(item=>item.parentElement).filter(Boolean)),order=new Map(data.menus.map((item,index)=>[item.key,index]));
    for(const parent of parents){
      const children=[...parent.children],selected=children.filter(item=>managed.includes(item)).sort((a,b)=>order.get(a.dataset.readerRoute)-order.get(b.dataset.readerRoute));let index=0;
      const ordered=children.map(item=>managed.includes(item)?selected[index++]:item);
      if(ordered.some((item,position)=>item!==children[position])){const focused=document.activeElement;parent.replaceChildren(...ordered);if(managed.includes(focused))focused.focus?.({preventScroll:true});}
    }
    let footer=$('readerDisplayFooterNote');if(!footer){const parent=document.querySelector?.('.legal-footer');if(parent){footer=node(parent,'p');footer.id='readerDisplayFooterNote';}}
    if(footer){footer.textContent=data.footerNote;footer.hidden=!data.footerNote;}
  }
  async function syncChrome(){
    const turn=++chromeTurn,acceptedView=window.currentActiveView;
    if(!['view-discover','view-work-detail','view-mypage'].includes(acceptedView))return;
    const route=()=>String(window.location?.pathname||'')+String(window.location?.search||''),acceptedRoute=route();
    const current=()=>turn===chromeTurn&&window.currentActiveView===acceptedView&&route()===acceptedRoute;
    try{const data=await request({},'chrome');if(current())chrome(data);}catch{ /* Keep the current public navigation when the published feed is unavailable. */ return false; }
  }
  const lookup=$;
  function mountHome($=lookup){
    const parent=$('view-home');if(!parent)return null;
    parent.classList.add('reader-display-owned');
    let root=$('readerDisplayHome');if(!root){root=node(parent,'div');root.id='readerDisplayHome';}root.classList.add('reader-display-home');
    const ensure=(id,tag='section')=>{let item=$(id);if(!item){item=node(root,tag);item.id=id;}return item;};
    const parts={status:ensure('readerDisplayHomeStatus','div'),hero:ensure('readerDisplayHero'),recommendations:ensure('readerDisplayFeatured'),latest:ensure('readerDisplayLatest','div'),ranking:ensure('readerDisplayRanking','div'),notice:ensure('readerDisplayNotices')};
    for(const key of blockKeys)parts[key].classList.add('reader-display-block');
    for(const id of ['recentNovelsSection','webtoonsSection']){const item=$(id);if(item&&item.parentElement!==parts.latest)parts.latest.append(item);}
    const ranking=$('trendingWorksSection');if(ranking&&ranking.parentElement!==parts.ranking)parts.ranking.append(ranking);
    return {root,...parts};
  }
  function hideOld(){
    for(const id of ['heroFeaturedSection','editorialSpotlightSection','genreRecSection','goldenBestSection','todayFreeSection','newWorksSection','completedWorksSection','growthHome'])if($(id))$(id).hidden=true;
  }
  function activeNotices(data){const now=Date.now();return data.notices.filter(item=>item.enabled&&(!item.startsAt||Date.parse(item.startsAt)<=now)&&(!item.endsAt||Date.parse(item.endsAt)>now));}
  function syncHome(){
    hideOld();const parts=mountHome();if(!parts||!homeData)return;
    layoutHome(compactHome(homeData).data,parts,$);
  }
  function sectionOrder(data){
    const defaults=data.blocks.flatMap(b=>b.key==='latest'?['latest','new','completed']:[b.key]);
    const order=data.home.layout;
    return Array.isArray(order)&&order.length===defaults.length&&defaults.every(key=>order.includes(key))?[...order]:defaults;
  }
  function layoutHome(homeData,parts,$){
    const notices=activeNotices(homeData);
    for(const key of sectionOrder(homeData)){
      if(key==='new'||key==='completed'){
        const shelf=$(key==='new'?'readerDisplayNew':'readerDisplayCompleted');
        if(shelf)parts.root.append(shelf);
        continue;
      }
      const config=homeData.blocks.find(b=>b.key===key);
      const section=parts[config.key];section.hidden=!config.enabled;
      if(config.key==='hero')section.hidden||=homeData.home.hero===null;
      if(config.key==='recommendations')section.hidden||=homeData.home.featured.length===0;
      if(config.key==='notice')section.hidden||=notices.length===0;
      if(config.key==='latest'){
        localized($('recentNovelsHeading'), () => t(config.title||titles.latest)+' · '+t('웹소설'));
        localized($('recentWebtoonsHeading'), () => t(config.title||titles.latest)+' · '+t('웹툰'));
      }
      if(config.key==='ranking')localized($('homePopularHeading'), config.title||titles.ranking);
      parts.root.append(section);
    }
  }
// Give editorial placements priority. Keep the complete public recommendation list intact.
  function compactHome(data){
    const home={...data.home},used=new Set();
    const enabled=key=>data.blocks.find(b=>b.key===key)?.enabled===true;
    const keep=item=>{
      const id=String(item.id);
      if(used.has(id))return false;
      used.add(id);return true;
    };
    if(enabled('hero')&&home.hero)keep(home.hero);
    if(enabled('recommendations'))home.featured=home.featured.filter(keep);
    for(const key of sectionOrder(data)){
      if(key==='new'||key==='completed')home[key]=(home[key]||[]).filter(keep);
    }
    return {data:{...data,home},used};
  }

  function renderHome(data,parts,$=lookup){
    const heroIsPick=data.home.hero&&data.home.featured.some(item=>item.id===data.home.hero.id);
    const selected=compactHome(data);
    data=selected.data;
    parts.status.replaceChildren();parts.status.hidden=true;
    for(const key of ['hero','recommendations','notice'])parts[key].replaceChildren();
    const config=key=>data.blocks.find(item=>item.key===key),heading=(section,key)=>message(section,'h2',config(key).title||titles[key],'reader-display-heading');
    heading(parts.hero,'hero');if(config('hero').enabled&&data.home.hero)card(parts.hero,data.home.hero,{hero:true});
    if(heroIsPick&&data.blocks.some(b=>b.key==='hero'&&b.enabled)&&data.blocks.some(b=>b.key==='recommendations'&&b.enabled)){
      message(parts.hero,'p','추천 작품','reader-display-kind');
    }
    const head=node(parts.recommendations,'div',null,'reader-display-section-head');message(head,'h2',config('recommendations').title||titles.recommendations,'reader-display-heading');link(head,'추천 전체 보기','/recommendations','btn btn-outline');
    window.DiscoveryInsights?.note(parts.recommendations,'editorial');
    const grid=node(parts.recommendations,'div',null,'reader-display-grid');data.home.featured.forEach((item,index)=>card(grid,item,{lead:index===0 && config('recommendations').enabled && (!data.home.hero || !config('hero').enabled)}));
    for(const [key,id,title] of [['new','readerDisplayNew','신작'],['completed','readerDisplayCompleted','완결']] ){
      const items=data.home[key]||[];
      let shelf=$(id);if(!shelf&&!items.length)continue;
      if(!shelf){shelf=node(parts.root,'section',null,'reader-display-block');shelf.id=id;}
      shelf.replaceChildren();shelf.hidden=!items.length;if(!items.length)continue;
      message(shelf,'h2',title,'reader-display-heading');
      const cards=node(shelf,'div',null,'reader-display-grid');
      for(const item of items)card(cards,item);
    }
    heading(parts.notice,'notice');for(const item of activeNotices(data)){
      const notice=node(parts.notice,'article',null,'reader-display-notice');node(notice,'h3',item.title);node(notice,'p',item.body);if(item.href)link(notice,'자세히 보기',safeHref(item.href),'btn btn-outline');
    }
    layoutHome(data,parts,$);
  }
  // The preview has its own document and viewport. Never switch the active reader
  // route or copy account controls, scripts or personalized reading history.
  function previewHome(doc,data,[summary,recent]){
    const find=id=>doc.getElementById(id);
    if(!find('view-home')){
      doc.documentElement.lang=document.documentElement.lang;
      doc.documentElement.dir=document.documentElement.dir;
      for(const style of document.querySelectorAll('link[rel="stylesheet"]')){
        const link=doc.createElement('link');link.rel='stylesheet';link.href=style.href;doc.head.append(link);
      }
      doc.body.className='theme-default';doc.body.dataset.userRole='GUEST';doc.body.dataset.activeView='view-home';
      const main=doc.createElement('main');main.className='webnovels-body home-preview-main';main.id='readerMain';doc.body.append(main);
      const root=doc.createElement('section');root.id='view-home';root.className='main-view active';main.append(root);
      for(const source of [document.querySelector('#view-home .reader-home-intro'),$('recentNovelsSection'),$('webtoonsSection'),$('trendingWorksSection')]){
        if(!source)continue;
        const copy=source.cloneNode(true);
        for(const grid of copy.querySelectorAll('#recentNovelsGrid,#webtoonsGrid,#trendingWorksGrid'))grid.replaceChildren();
        for(const el of [copy,...copy.querySelectorAll('*')])for(const attr of [...el.attributes])if(attr.name.startsWith('on'))el.removeAttribute(attr.name);
        root.append(copy);
      }
      doc.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();},true);
    }
    const parts=mountHome(find);
    window.ReaderDiscovery.renderCatalogHome(find,{summary,recent,reserved:compactHome(data).used});
    renderHome(data,parts,find);
    for(const link of doc.querySelectorAll('a')){link.removeAttribute('href');link.onclick=null;}
  }
  async function home(){
    const turn=++homeTurn;homeData=null;for(const id of ['readerDisplayNew','readerDisplayCompleted'])$(id)?.replaceChildren();hideOld();const parts=mountHome();if(!parts)return;
    for(const key of ['hero','recommendations','notice']){parts[key].replaceChildren();parts[key].hidden=true;}
    parts.status.replaceChildren();parts.status.hidden=false;status(parts.status,'관리자가 선정한 추천을 불러오는 중입니다.');parts.root.setAttribute('aria-busy','true');
    const current=()=>turn===homeTurn&&view('view-home');
    try{const data=await request({},'home');if(!current())return;homeData=data;renderHome(data,parts);chrome(data);}
    catch{if(current()){parts.status.replaceChildren();status(parts.status,'편집 추천을 불러오지 못했습니다.');retry(parts.status,home);}}
    finally{if(current())parts.root.setAttribute('aria-busy','false');}
  }
  function path(type,offset=0){const params=new URLSearchParams();if(type!=='ALL')params.set('type',type);if(offset)params.set('offset',String(offset));return '/recommendations'+(params.size?'?'+params:'');}
  async function enter({type='ALL',offset=0,focus=true}={}){
    const root=$('readerRecommendationsContent');if(!root)return;const turn=++pageTurn;
    currentPage={type,offset};
    root.replaceChildren();root.setAttribute('aria-busy','true');root.setAttribute('tabindex','-1');
    if(!kinds.includes(type)||!Number.isInteger(offset)||offset<0||offset>100000){status(root,'추천 페이지 주소를 확인해주세요.');root.setAttribute('aria-busy','false');return;}
    const current=()=>turn===pageTurn&&view('view-recommendations');status(root,'관리자가 선정한 작품을 불러오는 중입니다.');
    try{
      const data=await request({type,offset});if(!current())return;root.replaceChildren();
      message(root,'p','관리자가 직접 선정한 작품을 저장된 순서로 안내합니다.','reader-display-intro');
      const filters=node(root,'nav',null,'reader-display-filters');localized(filters,'추천 작품 유형','aria-label');
      for(const [value,label]of [['ALL','전체'],['NOVEL','웹소설'],['WEBTOON','웹툰']]){const item=link(filters,label,path(value),'btn btn-outline');if(value===type)item.setAttribute('aria-current','page');}
      window.DiscoveryInsights?.note(root,'editorial');
      status(root,() => t(data.total===1?'선정 작품 1개':'선정 작품 {count}개',{count:data.total}));const grid=node(root,'div',null,'reader-display-grid');
      data.items.forEach((item,index)=>card(grid,item,{lead:index===0}));
      if(!data.items.length){status(grid,offset?'이 페이지에 표시할 추천 작품이 없습니다.':'선정된 추천 작품을 준비 중입니다.');if(offset)link(grid,'첫 페이지로',path(type),'btn btn-outline');}
      const pager=node(root,'nav',null,'reader-display-pager');localized(pager,'추천 목록 페이지','aria-label');
      if(offset)link(pager,'이전 페이지',path(type,Math.max(0,offset-24)),'btn btn-outline');
      if(data.hasMore)link(pager,'다음 페이지',path(type,data.nextOffset),'btn btn-primary');
      chrome(data);if(focus)root.focus?.({preventScroll:true});
    }catch{if(current()){root.replaceChildren();status(root,'추천 작품을 불러오지 못했습니다.');retry(root,()=>enter({type,offset}));}}
    finally{if(current())root.setAttribute('aria-busy','false');}
  }
  async function viewer(currentWorkId,{isCurrent=()=>true,refresh=false}={}){
    const grid=$('readerRecommendGrid');if(!grid)return;const turn=++viewerTurn,box=$('readerRecommendBox');
    currentViewer={currentWorkId,isCurrent};
    if(!refresh){grid.replaceChildren();if(box)box.hidden=false;status(grid,'선정된 추천을 불러오는 중입니다.');}
    localized($('readerRecommendHeading'),'관리자 선정 추천');grid.setAttribute('aria-busy','true');
    const current=()=>turn===viewerTurn&&isCurrent()&&view('view-reader');
    try{const data=await request();if(!current())return;grid.replaceChildren();const works=data.items.filter(item=>item.id!==String(currentWorkId)).slice(0,4);
      for(const item of works)card(grid,item);if(box)box.hidden=works.length===0;chrome(data);
    }catch{if(current()&&!refresh){grid.replaceChildren();status(grid,'추천 작품을 불러오지 못했습니다.');retry(grid,()=>viewer(currentWorkId,{isCurrent}));}}
    finally{if(current())grid.setAttribute('aria-busy','false');}
  }
  function leave(viewId){
    chromeTurn++;
    if(viewId!=='view-home'){window.ReaderCollection?.clearHome?.();homeTurn++;homeData=null;for(const id of ['readerDisplayHero','readerDisplayFeatured','readerDisplayNotices','readerDisplayNew','readerDisplayCompleted'])$(id)?.replaceChildren();}
    if(viewId!=='view-recommendations'){pageTurn++;currentPage=null;}
    if(viewId!=='view-reader'){viewerTurn++;currentViewer=null;}
  }
  function reset(){leave();$('readerRecommendationsContent')?.replaceChildren();$('readerRecommendGrid')?.replaceChildren();}
  window.addEventListener?.('reader:localechange', () => {
    if (chromeData) chrome(chromeData);
    if (currentPage && view('view-recommendations')) void enter({...currentPage,focus:false});
    if (currentViewer && view('view-reader') && currentViewer.isCurrent()) {
      const {currentWorkId,isCurrent} = currentViewer;
      void viewer(currentWorkId,{isCurrent,refresh:true});
    }
  });
  window.ReaderDisplay=Object.freeze({compactHome,reserved:()=>homeData?compactHome(homeData).used:[],sectionOrder,previewHome,cover,home,syncHome,syncChrome,enter,viewer,leave,reset,path});
})();
