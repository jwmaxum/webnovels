// ============================================================
// [Core Router Engine] public/js/core/router.js
//
// [Purpose]
// - 계층적 Semantic URL 라우터 엔진 (improve1.md 명세 준수)
// - 뷰 전환(switchWebNovelsView), History popstate 및 PushState 동기화
// - 딥링크(/works/:id, /read/:workId/:epNum, /library/:tab, /creator/:sub, /admin/:sub) 해석
// - 사이드바 및 모바일/PC 네비게이션 라우팅 연동
// ============================================================

let routeRevision = 0;
let pendingLibraryBack = null;

// Reader navigation follows the accepted view, not the account's role.
function syncReaderNavigation(viewId = window.currentActiveView, search = window.location.search) {
  document.body?.setAttribute?.('data-active-view', viewId || 'view-home');
  window.ReaderI18n?.syncDocumentLanguage?.(viewId);
  document.querySelectorAll('[data-live-commerce-entry]').forEach(link=>{link.hidden=window.WEBNOVELS_CONFIG?.liveCommerceEnabled!==true;});
  document.querySelectorAll('[data-crypto-commerce-entry]').forEach(link=>{link.hidden=window.WEBNOVELS_CONFIG?.cryptoCommerceEnabled!==true;});
  document.querySelectorAll('[data-points-test-entry]').forEach(link=>{link.hidden=window.WEBNOVELS_CONFIG?.pointsTestEnabled!==true;});
  const params = new URLSearchParams(search || '');
  const selected = viewId === 'view-home' ? 'home' : viewId === 'view-recommendations' ? 'recommendations' : viewId === 'view-mypage' ? 'library' :
    viewId === 'view-discover' ? (['popular', 'views'].includes(params.get('sort')) ? 'ranking' :
      params.get('sort') === 'new' ? 'new' : params.get('status') === 'COMPLETED' ? 'completed' :
        params.get('type') === 'WEBTOON' ? 'webtoon' : params.get('type') === 'NOVEL' ? 'novel' : null) : null;
  document.querySelectorAll('[data-reader-route]').forEach(link => {
    const key = link.dataset?.readerRoute || link.getAttribute('data-reader-route');
    const active = key === 'discover' ? viewId === 'view-discover' : key === selected;
    if (active) {
      link.classList.add('active'); link.setAttribute?.('aria-current', 'page');
    } else {
      link.classList.remove('active'); link.removeAttribute?.('aria-current');
    }
  });
  const query = viewId === 'view-discover' ? params.get('q') || '' : '';
  for (const id of ['inputSearchHeader', 'inputSearchMobile']) {
    const input = document.getElementById(id); if (input) input.value = query;
  }
}
window.syncReaderNavigation = syncReaderNavigation;

// Real links keep browser open-in-new-tab behavior and carry the complete query.
function handleReaderRouteClick(event) {
  const link = event?.currentTarget;
  if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0)
    return true;
  const target = link.getAttribute('target');
  if (target && target !== '_self') return true;
  let route;
  try { route = new URL(link.getAttribute('href'), window.location.origin); } catch { return true; }
  if (route.origin !== window.location.origin || route.username || route.password ||
      !/^\/(?:home|discover|recommendations|wallet|reading-test|charging-test|library(?:\/(?:continue|favorites|authors|read|appeals))?)\/?$/.test(route.pathname)) return true;
  event.preventDefault(); window.closeAllModals?.();
  navigateTo(route.pathname + route.search); return false;
}
window.handleReaderRouteClick = handleReaderRouteClick;

function submitReaderSearch(event) {
  event?.preventDefault();
  const form = event?.currentTarget || event?.target;
  const input = form?.elements?.namedItem?.('q') || form?.querySelector?.('input[name="q"]');
  const query = String(input?.value || '').trim().slice(0, 100);
  if (input) input.value = query;
  if (!window.ReaderDiscovery?.active()) {
    window.openModal?.('modalSearch');
    const modalInput = document.getElementById('globalSearchInput');
    if (modalInput) { modalInput.value = query; modalInput.focus?.(); }
    window.renderSearchResults?.(query); return false;
  }
  if (/^\/discover\/?$/i.test(window.location.pathname)) {
    window.ReaderDiscovery.filter('q', query); return false;
  }
  const params = new URLSearchParams({ type: new URLSearchParams(window.location.search).get('type') || 'ALL' });
  if (query) params.set('q', query);
  navigateTo('/discover?' + params); return false;
}
window.submitReaderSearch = submitReaderSearch;

/**
 * 1. SPA 메인 뷰 전환기 (switchWebNovelsView)
 */
function switchWebNovelsView(viewId, activeLink, shouldPushState = true, options = {}) {
  routeRevision++;
  window.WebNovelsModules?.cancel();
  window.CreatorDraftEditor?.checkpoint();
  window.CreatorFiles?.reset();
  window.CreatorDashboard?.reset();
  window.CreatorPublications?.reset();
  // 관리자 메뉴 접근 시 로그인 검증
  const adminLoggedIn = !!window.WebNovelsAuth?.getActor()?.admin;
  if (viewId === 'view-admin-cms' && !adminLoggedIn) {
    if (typeof openModal === 'function') openModal('modalAdminLogin');
    return;
  }

  if (viewId === 'view-creator' && !getCurrentCreatorSession()) {
    showToast((globalThis.window?.GlobalUI?.literal ?? String)('작가 로그인이 필요합니다.'));
    openModal('modalAuth');
    return;
  }

  // 내 서재 접근 시 로그인 체크
  if (viewId === 'view-mypage') {
    const token = window.WebNovelsAuth?.getActor();
    if (!token) {
      if (typeof showToast === 'function') showToast((globalThis.window?.GlobalUI?.literal ?? String)('로그인이 필요한 서비스입니다.'));
      if (typeof openModal === 'function') openModal('modalAuth');
      return;
    }
  }

  const moduleGroup = viewId === 'view-creator' ? 'creator' : viewId === 'view-admin-cms' ? 'admin' : null;
  if (moduleGroup && window.WebNovelsModules && !window.WebNovelsModules.ready(moduleGroup))
    return window.WebNovelsModules.enter(moduleGroup, () => switchWebNovelsView(viewId, activeLink, shouldPushState, options));

  // 이전 메인 뷰 기억 (상세 화면이나 뷰어에서 뒤로가기용)
  if (currentActiveView !== 'view-work-detail' && currentActiveView !== 'view-reader') {
    lastMainView = currentActiveView;
    window.lastMainView = lastMainView;
  }
  currentActiveView = viewId;
  window.currentActiveView = currentActiveView;
  window.AdminRecovery?.leave(viewId);
  if(viewId!=='view-admin-cms')window.AdminMembers?.leave();
  if(viewId!=='view-admin-cms')window.AdminDisplay?.leave();
  if(viewId!=='view-admin-cms')window.AdminPointsTest?.leave();
  if(viewId!=='view-admin-cms')window.AdminTopups?.leave();
  if(viewId!=='view-admin-cms')window.AdminPayoutsTest?.leave();
  if(!['view-wallet','view-admin-cms','view-creator'].includes(viewId))window.LiveCommerce?.reset();
  if(viewId!=='view-reading-test')window.ReaderPointsTest?.leave();
  if(viewId!=='view-charging-test')window.ReaderTopups?.leave();
  window.ReaderDisplay?.leave(viewId);
  window.ReaderSession?.leave(viewId);
  window.ReaderDiscovery?.leave(viewId);
  if (viewId !== 'view-author-profile') window.ReaderNavigator?.leaveProfile?.();
  if (!window.ReaderDiscovery?.active() && (viewId === 'view-home' || viewId === 'view-discover') && window.WEBNOVELS_CONFIG?.authorPublishEnabled)
    window.refreshReaderCatalog?.().catch(() => {});

  document.querySelectorAll('.main-view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-link, .bottom-nav-item').forEach(l => l.classList.remove('active'));

  const targetView = document.getElementById(viewId);
  if (targetView) {
    targetView.classList.add('active');
    if (activeLink) {
      activeLink.classList.add('active');
    }
    // viewId에 매칭되는 모든 상단/하단 네비게이션 링크 활성화
    document.querySelectorAll(`[data-target="${viewId}"]`).forEach(el => el.classList.add('active'));
  }

  // 작가 스튜디오 진입 시 데이터 로드
  const accountOnly=window.showAccountAccessSummary?.(viewId);
  if (!accountOnly && viewId === 'view-creator' && typeof fetchCreatorDashboardData === 'function') {
    fetchCreatorDashboardData({loadContent:shouldPushState});
  }

  // 내 서재 진입 시 렌더링
  if (!accountOnly && viewId === 'view-mypage' && typeof renderLibraryContent === 'function') {
    renderLibraryContent();
  }

  // 관리자 CMS 진입 시 대시보드 로드
  if (viewId === 'view-admin-cms' && !options.deferAdminLoad && adminLoggedIn && typeof loadAdminDashboard === 'function') {
    loadAdminDashboard();
  }

  // 페이지 상단으로 스크롤 이동
  window.scrollTo({ top: 0, behavior: 'instant' });

  // 포털 분리 풀스크린 모드 제어
  if (viewId === 'view-creator' || viewId === 'view-admin-cms') {
    document.body.classList.add('portal-fullscreen-mode');
  } else {
    document.body.classList.remove('portal-fullscreen-mode');
  }

  // Semantic URL 동기화
  if (shouldPushState) {
    let targetPath = null;
    if (viewId === 'view-home') targetPath = '/home';
    else if (viewId === 'view-recommendations') targetPath = '/recommendations';
    else if (viewId === 'view-reading-test') targetPath = '/reading-test';
    else if (viewId === 'view-charging-test') targetPath = '/charging-test';
    else if (viewId === 'view-discover') targetPath = '/discover';
    else if (viewId === 'view-mypage') targetPath = '/library';
    else if (viewId === 'view-creator') targetPath = '/creator';
    else if (viewId === 'view-admin-cms') targetPath = '/admin';

    if (targetPath && !window.location.pathname.startsWith(targetPath)) {
      try { window.history.pushState({ view: viewId, path: targetPath }, '', targetPath); } catch(e) { globalThis.window?.recordUiFallback?.('navigation'); }
    }
  } else if (viewId === 'view-creator' && !/^\/(creator|author)(\/|$)/.test(window.location.pathname)) {
    try { window.history.replaceState({ view: viewId, path: '/creator' }, '', '/creator'); } catch(e) { globalThis.window?.recordUiFallback?.('navigation'); }
  }

  syncReaderNavigation(viewId);
  if(['view-discover','view-work-detail','view-mypage'].includes(viewId))window.ReaderDisplay?.syncChrome?.();

  // 데스크톱 사이드바 활성 탭 동기화
  if (window.ReaderDiscovery?.active()) {
    if (viewId === 'view-home') window.ReaderDiscovery.home();
    if (viewId === 'view-discover' && shouldPushState) window.ReaderDiscovery.discover();
  }
  document.querySelectorAll('.sidebar-nav-item, .cdg-sidebar-item').forEach(item => {
    const target = item.getAttribute('data-side-target') || item.getAttribute('data-target');
    if (target === viewId) {
      item.classList.add('active');
    } else {
      item.classList.remove('active');
    }
  });

  // 홈 뷰 복귀 시 최상단 '계속 읽기' 카드 갱신
  if (viewId === 'view-home' && typeof renderContinueReadingHome === 'function') {
    renderContinueReadingHome();
  }
}
window.switchWebNovelsView = switchWebNovelsView;

/**
 * 2. 계층적 Semantic URL 라우터 해석기 (resolveRoute)
 */
function resolveRoute(pathname, isInitial = false) {
  routeRevision++;
  const route = new URL(pathname || window.location.href || '/', window.location.origin);
  const rawPath = route.pathname.toLowerCase();
  const hash = rawPath === '/' ? (window.location.hash || '').toLowerCase() : '';
  const legacyPath = /^#(?:home|discover|library|author|creator|admin)$/.test(hash) ? '/' + hash.slice(1) : rawPath;
  const path = legacyPath.replace(/\/$/, '') || '/';
  const parts = path.split('/').filter(Boolean);
  // A provider redirect is evidence to verify, never proof of payment. Remove
  // its payment key from browser history before loading data or SDK resources.
  let chargingCallback=null,chargingReturnValid=true;
  if(path==='/charging-test/return'){
    const params=route.searchParams,entries=[...params.keys()],single=entries.every(key=>params.getAll(key).length===1);
    const orderId=params.get('orderId'),validId=/^wn05-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId||'');
    if(!route.hash&&single&&entries.length===3&&entries.every(key=>['paymentKey','orderId','amount'].includes(key))&&validId&&
      /^[A-Za-z0-9_=-]{1,200}$/.test(params.get('paymentKey')||'')&&/^[1-9]\d{0,6}$/.test(params.get('amount')||'')&&Number(params.get('amount'))<=1000000)
      chargingCallback={orderId:orderId.slice(5),paymentKey:params.get('paymentKey'),expectedAmountKrw:Number(params.get('amount'))};
    else if(!route.hash&&single&&entries.every(key=>['code','message','orderId'].includes(key))&&params.has('code')&&params.has('message')&&
      /^[A-Z0-9_]{1,100}$/.test(params.get('code')||'')&&(params.get('message')||'').length<=500&&(!params.has('orderId')||validId))
      chargingCallback={code:params.get('code'),message:params.get('message')};
    else chargingReturnValid=false;
    window.history.replaceState({view:'view-charging-test',path:'/charging-test'},'','/charging-test');
  }

  window.WebNovelsModules?.cancel();
  const moduleGroup = ['author','creator'].includes(parts[0]) ? 'creator' : parts[0] === 'admin' ? 'admin' : null;
  if (moduleGroup && window.WebNovelsModules?.allowed(moduleGroup) && !window.WebNovelsModules.ready(moduleGroup))
    return window.WebNovelsModules.enter(moduleGroup, () => resolveRoute(pathname, isInitial));

  console.log(`🧭 [SPA Semantic Router] Resolving route: "${path}" (initial: ${isInitial})`);

  // 1. 홈 경로 (/ 또는 /home)
  if (parts.length === 0 || parts[0] === 'home') {
    switchWebNovelsView('view-home', null, false);
    return;
  }

  // 2. 탐색 경로 (/discover)
  if(path==='/charging-test'||path==='/charging-test/return'){
    switchWebNovelsView('view-charging-test',null,false);
    const node=document.getElementById('readerTopupsContent'),accepted=routeRevision;
    if(!chargingReturnValid||(path==='/charging-test'&&(route.searchParams.size||route.hash))){window.ReaderTopups?.leave();if(node)node.textContent=(globalThis.window?.GlobalUI?.literal ?? String)('시험 충전 화면 주소를 확인해 주세요.');return;}
    window.ReaderTopups?.render(node,{callback:chargingCallback,isCurrent:()=>accepted===routeRevision&&window.currentActiveView==='view-charging-test'});
    return;
  }
  if(path==='/reading-test'){
    switchWebNovelsView('view-reading-test',null,false);
    const node=document.getElementById('readerPointsTestContent'),accepted=routeRevision;
    if(route.searchParams.size){window.ReaderPointsTest?.leave();if(node)node.textContent=(globalThis.window?.GlobalUI?.literal ?? String)('시험 열람 화면 주소를 확인해 주세요.');return;}
    window.ReaderPointsTest?.render(node,{isCurrent:()=>accepted===routeRevision&&window.currentActiveView==='view-reading-test'});
    return;
  }
  if(path==='/recommendations'){
    switchWebNovelsView('view-recommendations',null,false);
    const params=route.searchParams,type=params.get('type')||'ALL',offset=params.get('offset')||'0';
    const valid=[...params.keys()].every(key=>['type','offset'].includes(key)&&params.getAll(key).length===1)&&['ALL','NOVEL','WEBTOON'].includes(type)&&/^(0|[1-9]\d{0,5})$/.test(offset)&&Number(offset)<=100000;
    if(valid)window.ReaderDisplay?.enter({type,offset:Number(offset)});
    else{const node=document.getElementById('readerRecommendationsContent');if(node)node.textContent=(globalThis.window?.GlobalUI?.literal ?? String)('추천 목록 주소를 확인해 주세요.');}
    syncReaderNavigation('view-recommendations',route.search);return;
  }
  if (parts[0] === 'discover' || hash === '#discover') {
    switchWebNovelsView('view-discover', null, false);
    if (window.ReaderDiscovery?.active()) window.ReaderDiscovery.discover(route.search || window.location.search);
    else window.setDiscoverType?.(new URLSearchParams(route.search || window.location.search).get('type'), false);
    syncReaderNavigation('view-discover', route.search || window.location.search);
    return;
  }

  if(parts[0]==='wallet'){switchWebNovelsView('view-wallet',null,false);window.LiveCommerce?.render(document.getElementById('liveCommerceReader'),{isCurrent:()=>window.currentActiveView==='view-wallet'});window.CryptoWalletTopup?.render?.(document.getElementById('cryptoTopupPanel'),{isCurrent:()=>window.currentActiveView==='view-wallet'});return;}

  // Plural /authors is public. The existing /author alias still enters the studio.
  if (parts[0] === 'authors' && parts.length === 2 && /^[1-9]\d{0,18}$/.test(parts[1])) {
    switchWebNovelsView('view-author-profile', null, false);
    return window.ReaderNavigator?.profile(parts[1], route.searchParams.get('filter'));
  }

  // 3. 작품 상세 경로 (/works/:id)
  if (parts[0] === 'works') {
    const workId = parts[1] || '';
    if (typeof openWorkDetailDirect === 'function') {
      openWorkDetailDirect(workId, false);
    } else {
      switchWebNovelsView('view-work-detail', null, false);
    }
    return;
  }

  // 4. 회차 읽기 경로 (/read/:workId/:epNum)
  if (parts[0] === 'read') {
    const workId = parts[1] || '';
    const epNum = parts[2] ? Number(parts[2]) : 1;
    if (typeof openReaderDirect === 'function') {
      openReaderDirect(workId, epNum, false);
    } else if (typeof openEpisodeDirect === 'function') {
      openEpisodeDirect(workId, epNum, false);
    } else {
      switchWebNovelsView('view-reader', null, false);
    }
    return;
  }

  // 5. 내 서재 경로 (/library 또는 /library/:tab)
  if (parts[0] === 'library' || hash === '#library') {
    let subTab = parts[1] || 'continue'; // continue, favorites, authors
    if (subTab === 'creators') subTab = 'authors';
    if (typeof openLibraryTabDirect === 'function') {
      openLibraryTabDirect(subTab, false);
    } else switchWebNovelsView('view-mypage', null, false);
    return;
  }

  // 6. 작가센터 경로 (/author 또는 /creator)
  if (parts[0] === 'author' || parts[0] === 'creator' || hash === '#author' || hash === '#creator') {
    const subTab = parts[1] || 'works';
    switchWebNovelsView('view-creator', null, false);
    if (currentActiveView !== 'view-creator') return;
    if (subTab === 'works' && parts[2]) { switchCreatorTab('works', false); return; }
    if (typeof switchCreatorTab === 'function') {
      const tabMap = {
        'works': 'works',
        'home': 'home',
        'help': 'help',
        'episodes': 'new-ep',
        'status': 'status',
        'stats': 'stats',
        'settlement': 'settlements',
        'settlements': 'settlements'
      };
      const actualTab = tabMap[subTab] || subTab;
      if (actualTab === 'new-ep') window.CreatorDraftEditor?.enter();
      switchCreatorTab(actualTab, false);
    }
    return;
  }

  // 7. 관리자 CMS 경로 (/admin 또는 /admin/:sub)
  if (parts[0] === 'admin' || hash === '#admin') {
    let subTab = parts[1] || 'dashboard';
    if (subTab === 'creators') subTab = 'authors';
    switchWebNovelsView('view-admin-cms', null, false, {deferAdminLoad: true});
    if (currentActiveView !== 'view-admin-cms') return;
    if (window.AdminOperations?.active()) {
      window.AdminOperations.openRoute((hash === '#admin' ? '/admin' : route.pathname) + route.search, false);
    } else if (typeof switchAdminSubTab === 'function') {
      switchAdminSubTab(subTab, false);
    }
    return;
  }

  // 기본 매칭 실패 시 홈으로 fallback
  switchWebNovelsView('view-home', null, false);
}
window.resolveRoute = resolveRoute;

/**
 * 3. 프로그래밍 방식 URL 이동 (navigateTo)
 */
function navigateTo(path, pushState = true) {
  if (pushState && window.location.pathname + window.location.search !== path) {
    try {
      window.history.pushState({ path }, '', path);
    } catch (e) { globalThis.window?.recordUiFallback?.('navigation'); }
  }
  return resolveRoute(path, false);
}
window.navigateTo = navigateTo;

// The shelf keeps its private search and focus in memory. History carries only its entry identifier.
function openLibraryWorkDetail(workId, token) {
  const id = String(workId);
  if (currentActiveView !== 'view-mypage' || !/^\/library\/favorites\/?$/.test(window.location.pathname) ||
      !/^[1-9]\d{0,18}$/.test(id) || !token || window.history.state?.libraryEntry !== token ||
      !window.ReaderLibrary?.isReturnEntry?.(token, id)) return;
  const path = '/works/' + id;
  pendingLibraryBack = null;
  try { window.history.pushState({path, libraryReturnEntry: token}, '', path); }
  catch { window.location.assign(path); return; }
  return resolveRoute(path);
}
window.openLibraryWorkDetail = openLibraryWorkDetail;

function returnToLibraryFromWork() {
  const token = window.history.state?.libraryReturnEntry;
  const work = /^\/works\/([1-9]\d{0,18})\/?$/.exec(window.location.pathname);
  if (!token || !work) return false;
  if (window.ReaderLibrary?.isReturnEntry?.(token, work[1])) {
    if (pendingLibraryBack !== token) {
      pendingLibraryBack = token;
      window.history.back();
    }
  } else {
    // A reload or account change can discard the private snapshot.
    const path = window.WebNovelsAuth?.getActor()?.reader ? '/library/favorites' : '/home';
    window.history.replaceState({path}, '', path);
    resolveRoute(path);
  }
  return true;
}
window.returnToLibraryFromWork = returnToLibraryFromWork;

// One entry policy for password login, onboarding and a restored session.
// Only the server-validated actor selects an account portal; names and cached roles do not.
function openAccountHome({ restore = false } = {}) {
  const actor = window.WebNovelsAuth?.getActor();
  const route = new URL(window.location.href, window.location.origin);
  const currentPath = route.pathname + route.search;
  if (restore && (route.pathname !== '/' || route.hash || route.searchParams.has('auth') || !actor))
    return resolveRoute(currentPath, true);
  if (!actor) return;

  if (actor.reader && /^\/authors\/[1-9]\d{0,18}\/?$/.test(route.pathname))
    return resolveRoute(currentPath, true);
  const requestedPath = route.pathname === '/' && /^#(?:creator|author|admin)$/i.test(route.hash)
    ? '/' + route.hash.slice(1).toLowerCase() : route.pathname;
  const requestedPortal = (/^\/(?:creator|author)(?:\/|$)/i.test(requestedPath) && actor.author) ||
    (/^\/admin(?:\/|$)/i.test(requestedPath) && actor.admin);
  const destination = requestedPortal ? requestedPath + route.search :
    actor.admin ? '/admin' : actor.author ? '/creator' : '/library';
  // Readers keep the public home on restoration; explicit login opens their library.
  if (restore && !actor.admin && !actor.author) return resolveRoute(currentPath, true);
  if (restore) {
    try { window.history.replaceState({ path: destination }, '', destination); } catch (e) { globalThis.window?.recordUiFallback?.('navigation'); }
    return resolveRoute(destination, true);
  }
  return navigateTo(destination);
}
window.openAccountHome = openAccountHome;

/**
 * 4. 라우터 리스너 초기화 (initRouteHandler)
 */
function initRouteHandler({ deferPublic = false } = {}) {
  const route = new URL(window.location.href, window.location.origin);
  const actor = window.WebNovelsAuth?.getActor();
  const portal = /^\/(?:creator|author|admin)(?:\/|$)/i.test(route.pathname) ||
    (route.pathname === '/' && !route.hash && !route.searchParams.has('auth') && (actor?.author || actor?.admin));
  const revision = routeRevision;
  // Legacy public detail/reading routes need the catalog. A later navigation,
  // including a still-loading portal, must win over this deferred initial route.
  const initialRoute = deferPublic && !portal ? () => {
    if (routeRevision === revision) return openAccountHome({ restore: true });
  } : openAccountHome({ restore: true });

  window.addEventListener('popstate', () => {
    pendingLibraryBack = null;
    window.ReaderLibrary?.restoreHistoryEntry?.();
    resolveRoute(window.location.pathname + window.location.search, false);
  });
  return initialRoute;
}
window.initRouteHandler = initRouteHandler;

/**
 * 5. 내 서재 특정 탭으로 바로 이동 (openLibraryTabDirect)
 */
function openLibraryTabDirect(tabName, shouldPushState = true) {
  if (tabName === 'appeals') tabName = 'continue';
  if (typeof closeModal === 'function') closeModal('modalMobileMore');
  switchWebNovelsView('view-mypage', null, false);
  if(currentActiveView!=='view-mypage')return;
  if (shouldPushState) {
    const targetUrl = tabName === 'continue' ? '/library' : `/library/${tabName}`;
    if (window.location.pathname !== targetUrl) {
      try { window.history.pushState({ path: targetUrl }, '', targetUrl); } catch (e) { globalThis.window?.recordUiFallback?.('navigation'); }
    }
  }
  const revision=routeRevision,route=window.location.pathname+window.location.search;
  setTimeout(() => {
    if(routeRevision!==revision||currentActiveView!=='view-mypage'||window.location.pathname+window.location.search!==route)return;
    if(window.selectReaderLibraryTab){window.selectReaderLibraryTab(tabName);return;}
    const tabBtn = document.querySelector(`.library-tabs button[data-library-tab="${tabName}"]`);
    if (tabBtn) tabBtn.click();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, 50);
}
window.openLibraryTabDirect = openLibraryTabDirect;

/**
 * 6. 장르 탐색 뷰 바로 열기 (openGenreDiscover)
 */
function openGenreDiscover(genre) {
  if (window.ReaderDiscovery?.active()) return navigateTo('/discover?' + new URLSearchParams({ genre }));
  switchWebNovelsView('view-discover');
  setTimeout(() => {
    const pills = document.querySelectorAll('.filter-pills .pill');
    let matched = false;
    pills.forEach(pill => {
      if (pill.textContent.trim() === genre) {
        pill.click();
        matched = true;
      }
    });
    if (!matched && pills[0]) pills[0].click();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, 50);
}
window.openGenreDiscover = openGenreDiscover;

/**
 * 7. 기타 사이드바 / 회차 연동 헬퍼
 */
window.openNovelFilterHome = function() {
  navigateTo('/discover?type=NOVEL');
};
window.openWebtoonFilterHome = () => navigateTo('/discover?type=WEBTOON');

window.scrollToSection = function(sectionId) {
  if (sectionId === 'webtoonsSection') return window.openWebtoonFilterHome();
  if (window.ReaderDiscovery?.active()) {
    const routes = { trendingWorksSection: '/discover?sort=popular', webtoonsSection: '/discover?type=WEBTOON',
      newWorksSection: '/discover?sort=new', completedWorksSection: '/discover?status=COMPLETED', todayFreeSection: '/discover' };
    if (routes[sectionId]) return navigateTo(routes[sectionId]);
  }
  if (currentActiveView !== 'view-home') {
    switchWebNovelsView('view-home');
  }
  setTimeout(() => {
    let el = document.getElementById(sectionId);
    if (!el && sectionId === 'trendingWorksSection') el = document.getElementById('curatedRankingSection') || document.querySelector('.trending-section');
    if (!el && sectionId === 'webtoonsSection') el = document.querySelector('.webtoons-section') || document.getElementById('discoverWorksGrid');
    if (!el && sectionId === 'newWorksSection') el = document.querySelector('.new-works-section') || document.getElementById('homeWorksGrid');
    if (!el && sectionId === 'completedWorksSection') el = document.querySelector('.completed-section') || document.getElementById('homeWorksGrid');

    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 350, behavior: 'smooth' });
    }
  }, 60);
};

window.openLibraryTab = function(tabName) {
  openLibraryTabDirect(tabName);
};

window.openTopContinueReading = function() {
  if (window.ReaderHub?.active()) return window.ContinueReading?.open();
  let history = [];
  try {
    history = JSON.parse(localStorage.getItem('webnovels_reading_history') || '[]');
  } catch (e) { history=[]; }

  if (history && history.length > 0) {
    const latest = history[0];
    openEpisodeDirect(latest.workId, latest.episodeNumber);
  }
};

window.openEpisodeDirect = function(workId, epNum, shouldPushState = true) {
  if (typeof window.openReaderDirect === 'function') {
    window.openReaderDirect(workId, epNum, shouldPushState);
  } else if (typeof openWorkDetailDirect === 'function') {
    openWorkDetailDirect(workId);
  }
};
