// ============================================================
// [Frontend SPA Bootstrap Entry] public/app.js
//
// [Architecture: Phase 2 Modularization]
// - Core Modules:
//   - /js/core/state.js       : 전역 상태, 시드 데이터, 활동 동기화
//   - /js/core/ui-utils.js    : 모달, 토스트, 공통 포맷터 및 버튼 헬퍼
//   - /js/core/router.js      : Semantic URL 라우터, 딥링크, 뷰 전환기
// - Domain Modules:
//   - /js/reader/reader.js    : 홈, 탐색, 작품상세, 뷰어, 댓글, 내 서재, 성인인증
//   - /js/creator/creator.js  : 작가 스튜디오 대시보드, 회차발행, AI검수, 정산신청
//   - /js/admin/admin.js      : 이전 관리자 화면 호환과 공용 읽기 함수
// - Extension:
//   - /supabase-admin.js      : Supabase 실시간 DB 및 관리자 확장 연동
// ============================================================

/**
 * 1. UI 이벤트 리스너 통합 바인딩 (bindWebNovelsEvents)
 */
function bindWebNovelsEvents() {
  // Navigation (Header nav, Mobile bottom nav, Desktop sidebar)
  document.querySelectorAll('.nav-link, .bottom-nav-item, .cdg-sidebar-item').forEach(link => {
    link.addEventListener('click', (e) => {
      // The reader link handler preserves its full URL and native modified clicks.
      if (link.getAttribute('data-reader-route') !== null || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button > 0) return;
      const targetView = link.getAttribute('data-target');
      if (!targetView) return;
      e.preventDefault();
      if (window.ReaderDiscovery?.active() && targetView === 'view-discover') {
        if (link.dataset.sub === 'ranking') return;
        return navigateTo('/discover');
      }
      const href = link.getAttribute('href');
      if (href && href.startsWith('#') && !window.ReaderDiscovery?.active()) window.location.hash = href;
      if (typeof switchWebNovelsView === 'function') {
        switchWebNovelsView(targetView, link);
      }
    });
  });

  // Header search uses native forms and submitReaderSearch; focusing an input
  // does not open a second modal or discard an in-progress search.

  // Header login button
  document.getElementById('btnHeaderLogin')?.addEventListener('click', () => {
    window.WebNovelsWallet?.syncUI?.();
    if (!document.getElementById('modalAuth')?.classList?.contains('active') && typeof openModal === 'function') {
      openModal('modalAuth');
    }
  });

  document.getElementById('btnSearchOpen')?.addEventListener('click', () => {
    if (typeof openModal === 'function') openModal('modalSearch');
    if (typeof renderSearchResults === 'function') renderSearchResults();
    setTimeout(() => document.getElementById('globalSearchInput')?.focus(), 50);
  });

  document.getElementById('btnDiscoverSearch')?.addEventListener('click', () => {
    const input = document.getElementById('discoverQuery');
    if (window.ReaderDiscovery?.active() && input) { input.focus(); return; }
    if (typeof openModal === 'function') openModal('modalSearch');
    if (typeof renderSearchResults === 'function') renderSearchResults();
    document.getElementById('globalSearchInput')?.focus();
  });

  document.getElementById('globalSearchInput')?.addEventListener('input', (event) => {
    if (typeof renderSearchResults === 'function') renderSearchResults(event.target.value);
  });

  document.getElementById('searchSortSelect')?.addEventListener('change', () => {
    if (typeof renderSearchResults === 'function') {
      renderSearchResults(document.getElementById('globalSearchInput')?.value || '');
    }
  });

  document.querySelectorAll('[data-search-term]').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.getElementById('globalSearchInput');
      if (input) {
        input.value = btn.dataset.searchTerm;
        if (typeof renderSearchResults === 'function') renderSearchResults(input.value);
        input.focus();
      }
    });
  });

  // Library tabs
  const libraryTabs=()=>Array.from(document.querySelectorAll('[data-library-tab]'));
  const selectLibraryTab=(tab,focus=false,updateHistory=true)=>{
    const tabName=tab.dataset.libraryTab;
    for(const item of libraryTabs()){
      const selected=item===tab;item.classList.toggle('active',selected);item.setAttribute('aria-selected',String(selected));item.tabIndex=selected?0:-1;
    }
    document.querySelectorAll('.library-tab-panel').forEach(panel=>panel.classList.remove('active'));
    document.getElementById(`libraryTab-${tabName}`)?.classList.add('active');
    if(focus)tab.focus?.();
    if(updateHistory&&/^\/library(?:\/|$)/.test(window.location.pathname)){
      const path=tabName==='continue'?'/library':'/library/'+tabName;
      if(window.location.pathname!==path)window.history.pushState({path},'',path);
    }
    if(tabName==='appeals')window.WebNovelsAppeals?.mount(document.getElementById('readerAppeals'));
  };
  window.selectReaderLibraryTab=name=>{
    const tab=libraryTabs().find(item=>item.dataset.libraryTab===name&&!item.hidden);
    if(!tab)return false;selectLibraryTab(tab,false,false);return true;
  };
  libraryTabs().forEach(tab => {
    tab.addEventListener('click', () => {
      selectLibraryTab(tab);
    });
    tab.addEventListener('keydown', event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      const tabs=libraryTabs().filter(item=>!item.hidden),index=tabs.indexOf(tab);if(index<0)return;
      event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
      selectLibraryTab(tabs[next],true);
    });
  });

  // Auth tabs
  const authTabs = () => [...document.querySelectorAll('[data-auth-tab]')].filter(tab => !tab.hidden && !tab.disabled);
  function selectAuthTab(tab, focus = false) {
    const panel = document.getElementById(`authForm-${tab.dataset.authTab}`);
    if (!panel || !authTabs().includes(tab)) return;
    document.querySelectorAll('[data-auth-tab]').forEach(item => {
      const selected = item === tab;
      item.classList.toggle('active', selected);
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll('.auth-form').forEach(form => form.classList.toggle('active', form === panel));
    if (focus) tab.focus();
  }
  document.querySelectorAll('[data-auth-tab]').forEach(tab => {
    tab.addEventListener('click', () => selectAuthTab(tab));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const tabs = authTabs(), index = tabs.indexOf(tab);
      if (index < 0) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      selectAuthTab(tabs[next], true);
    });
  });

  document.getElementById('authForm-login')?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (typeof window.submitMemberLoginForm === 'function') window.submitMemberLoginForm(event);
    else if (typeof handleMemberLogin === 'function') handleMemberLogin();
  });

  document.getElementById('authForm-signup')?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (typeof handleMemberSignup === 'function') handleMemberSignup();
  });

  (document.getElementById('authForm-signup-author') || document.getElementById('authForm-signup-creator'))?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (typeof handleAuthorSignup === 'function') handleAuthorSignup();
    else if (typeof handleCreatorSignup === 'function') handleCreatorSignup();
  });

  document.getElementById('btnCheckNickname')?.addEventListener('click', () => {
    if (typeof checkNicknameDuplicate === 'function') checkNicknameDuplicate();
  });

  (document.getElementById('btnCheckAuthorPenName') || document.getElementById('btnCheckCreatorPenName'))?.addEventListener('click', () => {
    if (typeof checkAuthorPenNameDuplicate === 'function') checkAuthorPenNameDuplicate();
  });

  if (typeof setupPasswordMatchCheckers === 'function') {
    setupPasswordMatchCheckers();
  }

  document.getElementById('btnAuthCreator')?.addEventListener('click', () => {
    if (typeof closeAllModals === 'function') closeAllModals();
    if (typeof switchWebNovelsView === 'function') switchWebNovelsView('view-creator');
  });

  // CDG Sub-Category Nav Tabs (웹소설 | 웹툰 | 랭킹 | 신작)
  document.querySelectorAll('.cdg-tab-item').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.cdg-tab-item').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const subtab = tab.dataset.subtab;

      if (subtab === 'novel') {
        if (currentActiveView !== 'view-home') switchWebNovelsView('view-home');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (subtab === 'webtoon') {
        if (typeof showToast === 'function') showToast('⚡ 웹툰 서비스 준비 중입니다! 현재 웹소설을 100% 무료로 감상해보세요.');
      } else if (subtab === 'ranking') {
        if (currentActiveView !== 'view-home') switchWebNovelsView('view-home');
        document.getElementById('trendingWorksSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (subtab === 'new') {
        if (currentActiveView !== 'view-home') switchWebNovelsView('view-home');
        document.getElementById('newWorksSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // CDG Genre Recommendation Pills
  document.querySelectorAll('.cdg-genre-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.cdg-genre-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      const genre = pill.dataset.genre || '전체';
      if (typeof renderGenreRecommendations === 'function') renderGenreRecommendations(genre);
    });
  });

  // Genre Filter Pills Event (Discover View)
  document.querySelectorAll('#discoverGenreFilters .pill').forEach(pill => {
    // Current filters already declare their URL-backed action in the markup.
    if (pill.getAttribute('onclick')) return;
    pill.addEventListener('click', () => {
      document.querySelectorAll('#discoverGenreFilters .pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      const genreText = pill.textContent.trim();
      if (typeof window.setDiscoverGenreFilter === 'function') {
        window.setDiscoverGenreFilter(genreText, pill);
      } else if (typeof renderDiscoverWorks === 'function') {
        renderDiscoverWorks(genreText);
      }
    });
  });

  // Work Detail Buttons
  document.getElementById('btnWorkDetailBack')?.addEventListener('click', () => {
    if (window.ReaderDiscovery?.active()) return window.history.back();
    if (typeof switchWebNovelsView === 'function') switchWebNovelsView(lastMainView || 'view-home');
  });
  document.getElementById('btnDetailReadFirst')?.addEventListener('click', () => {
    if (typeof openReaderDirect === 'function' && activeWork) openReaderDirect(activeWork.id, activeWork.firstEpisodeNumber || [...(activeWork.episodes || [])].sort((a,b)=>a.episodeNumber-b.episodeNumber)[0]?.episodeNumber);
  });
  document.getElementById('btnStickyRead')?.addEventListener('click', () => {
    if (typeof openReaderDirect === 'function' && activeWork) openReaderDirect(activeWork.id, activeWork.firstEpisodeNumber || [...(activeWork.episodes || [])].sort((a,b)=>a.episodeNumber-b.episodeNumber)[0]?.episodeNumber);
  });
  document.getElementById('btnDetailFavorite')?.addEventListener('click', () => {
    if (typeof toggleFavoriteWork === 'function' && activeWork) toggleFavoriteWork(activeWork.id);
  });
  document.getElementById('btnStickyHeart')?.addEventListener('click', () => {
    if (typeof toggleFavoriteWork === 'function' && activeWork) toggleFavoriteWork(activeWork.id);
  });
  document.getElementById('btnDetailSubscribe')?.addEventListener('click', () => {
    if (typeof toggleSubscribeAuthor === 'function' && activeWork) toggleSubscribeAuthor(activeWork);
  });

  // Reader Events
  document.getElementById('btnReaderBack')?.addEventListener('click', () => {
    const id=window.ReaderSession?.current?.workId||activeWork?.id;
    if(id&&typeof openWorkDetailDirect==='function')return openWorkDetailDirect(id);
    if (typeof switchWebNovelsView === 'function') switchWebNovelsView('view-home');
  });
  document.getElementById('btnReaderSettings')?.addEventListener('click', () => {
    if (typeof openModal === 'function') openModal('modalReaderSettings');
  });
  // Reader owns previous/next handlers and uses actual public episode neighbours.

  // Sub-Category Navigation Bar (웹소설 | 웹툰 | 장르 | 랭킹 | 신작 | 완결작)
  document.querySelectorAll('#subCategoryNav [data-subtab]').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('#subCategoryNav [data-subtab]').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const subtab = tab.dataset.subtab;
      if (window.ReaderDiscovery?.active()) {
        const routes = { novel:'/discover?type=NOVEL',webtoon:'/discover?type=WEBTOON',genre:'/discover',ranking:'/discover?sort=popular',new:'/discover?sort=new',completed:'/discover?status=COMPLETED' };
        return navigateTo(routes[subtab] || '/discover');
      }

      if (currentActiveView !== 'view-home' && typeof switchWebNovelsView === 'function') {
        switchWebNovelsView('view-home');
      }

      if (subtab === 'novel') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (subtab === 'webtoon') {
        document.getElementById('webtoonsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (subtab === 'genre') {
        document.getElementById('genreRecSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (subtab === 'ranking') {
        document.getElementById('trendingWorksSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (subtab === 'new') {
        document.getElementById('newWorksSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (subtab === 'completed') {
        document.getElementById('completedWorksSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // Creator Studio 7-Tab Switcher
  document.querySelectorAll('#creatorTabsBar [data-creator-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tabKey = btn.dataset.creatorTab;
      if (typeof switchCreatorTab === 'function') switchCreatorTab(tabKey);
    });
  });

  // Genre Filter Pills (Home)
  document.querySelectorAll('#cdgGenrePillsBar .cdg-genre-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('#cdgGenrePillsBar .cdg-genre-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      const genre = pill.dataset.genre || '전체';
      if (typeof renderGenreRecommendations === 'function') renderGenreRecommendations(genre);
    });
  });

  // 뷰어 하단 이동 버튼 (내 서재 / 홈)
  document.getElementById('btnReaderLibrary')?.addEventListener('click', () => {
    if (typeof switchWebNovelsView === 'function') switchWebNovelsView('view-mypage');
  });
  document.getElementById('btnReaderHome')?.addEventListener('click', () => {
    if (typeof switchWebNovelsView === 'function') switchWebNovelsView('view-home');
  });

  // Legacy simulated ad unlock retired; direct readers to unified /read unlock sheet or /wallet.
  document.getElementById('btnWatchAdSubmit')?.addEventListener('click', () => {
    if (typeof showToast === 'function') {
      showToast('시뮬레이션 광고 잠금 해제는 종료되었습니다. 회차 열람 시트에서 대여·소장·기다리면 무료를 이용해주세요.');
    }
    if (typeof closeModal === 'function') closeModal('modalAdUnlock');
  });

  // PASS Adult Verify
  document.getElementById('btnStartPassVerify')?.addEventListener('click', () => {
    if (typeof handlePassAdultVerify === 'function') handlePassAdultVerify();
  });

  // Creator Studio Settlement Request
  document.getElementById('btnRequestSettlement')?.addEventListener('click', () => {
    if (typeof handleCreatorSettlementReq === 'function') handleCreatorSettlementReq();
  });

  // Modal Closes
  document.querySelectorAll('.modal-close').forEach(btn => {
    btn.addEventListener('click', () => {
      if (typeof closeAllModals === 'function') closeAllModals();
    });
  });
}

/**
 * 2. 모바일 네비게이션 & 더보기 모달 헬퍼 함수
 */
window.openRankingFromNav = function(event) {
  if (event) event.preventDefault();
  if (window.ReaderDiscovery?.active()) return navigateTo('/discover?sort=popular');
  if (typeof switchWebNovelsView === 'function') switchWebNovelsView('view-home');
  setTimeout(() => {
    const rankingEl = document.getElementById('curatedRankingSection') || document.getElementById('homeRankingSection');
    if (rankingEl) {
      rankingEl.scrollIntoView({ behavior: 'smooth' });
    }
  }, 60);
};

window.openMobileMoreModal = function(event) {
  if (event) event.preventDefault();

  const verified = window.WebNovelsAuth?.getActor();
  const member = verified && (verified.admin || verified.author || verified.reader);

  const emailEl = document.getElementById('mMoreUserEmail');
  const adultEl = document.getElementById('mMoreAdultStatus');
  const pointEl = document.getElementById('mMorePointBadge');
  const authLabel = document.getElementById('mMoreAuthLabel');
  const authIcon = document.getElementById('mMoreAuthIcon');

  if (member) {
    if (emailEl) emailEl.textContent = member.nickname || member.pen_name || member.username || '회원';
    if (adultEl) adultEl.textContent = '🔞 성인 콘텐츠는 열람 시 인증 확인';
    const pts = Number(verified.reader?.points) || 0;
    if (pointEl) pointEl.textContent = `🪙 ${pts.toLocaleString()} P`;
    if (authLabel) authLabel.textContent = '로그아웃';
    if (authIcon) authIcon.setAttribute('data-lucide', 'log-out');
  } else {
    if (emailEl) emailEl.textContent = '로그인이 필요합니다';
    if (adultEl) adultEl.textContent = '🔞 성인 미인증';
    if (pointEl) pointEl.textContent = '🪙 0 P';
    if (authLabel) authLabel.textContent = '로그인 / 회원가입';
    if (authIcon) authIcon.setAttribute('data-lucide', 'log-in');
  }

  if (typeof openModal === 'function') openModal('modalMobileMore');
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
};

window.handleDirectPortalClick = function(event, portal) {
  if (event) event.preventDefault();
  if (typeof closeModal === 'function') closeModal('modalMobileMore');

  if (portal === 'creator') {
    if (typeof switchWebNovelsView === 'function') switchWebNovelsView('view-creator');
    if (typeof showToast === 'function') showToast('✍️ 작가 전용 스튜디오(/creator)에 접속했습니다.');
  } else if (portal === 'admin') {
    if (typeof switchWebNovelsView === 'function') switchWebNovelsView('view-admin-cms');
    if (typeof showToast === 'function') showToast('🛡️ 관리자 관제탑(/admin)에 접속했습니다.');
  }
};

window.handleMoreAuthClick = function() {
  if (typeof closeModal === 'function') closeModal('modalMobileMore');
  const token = window.WebNovelsAuth?.getActor();
  if (token) {
    window.handleMemberLogout();
  } else {
    if (typeof openModal === 'function') openModal('modalAuth');
  }
};

window.toggleAdultContentMode = function() {
  const lbl = document.getElementById('mMoreAdultToggleLabel');
  if (lbl) {
    const isCurrentlyOn = lbl.textContent === 'ON';
    lbl.textContent = isCurrentlyOn ? 'OFF' : 'ON';
    lbl.className = isCurrentlyOn ? 'badge badge-outline' : 'badge badge-accent';
    if (typeof showToast === 'function') {
      showToast(isCurrentlyOn ? '19+ 성인 콘텐츠가 필터링(숨김)됩니다.' : '19+ 성인 콘텐츠가 노출됩니다.');
    }
  }
};

/**
 * 3. 전체 애플리케이션 초기화 엔진 (initWebNovelsApp)
 */
async function initWebNovelsApp() {
  try {
    bindWebNovelsEvents();
  } catch (e) {
    console.error('[bindWebNovelsEvents Error]', e);
  }
  await window.WebNovelsAuth.init();
  try {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  } catch (e) {}

  // Account portals enter immediately; legacy public routes still need the catalog.
  const initialRoute = typeof initRouteHandler === 'function'
    ? await initRouteHandler({ deferPublic: true }) : null;

  // 1. [즉시 동기 렌더링] 기본 10개 작품 즉시 화면 표출 (0.01초 렌더링)
  try {
    if (typeof renderHomeWorks === 'function') renderHomeWorks();
    if (typeof renderDiscoverWorks === 'function') renderDiscoverWorks();
    if (typeof renderSearchResults === 'function') renderSearchResults();
    if (typeof renderContinueReadingHome === 'function') renderContinueReadingHome();
  } catch (e) {
    console.error('[Initial Render Error]', e);
  }

  // 3. [Supabase 실시간 DB 연동]
  if (window.WebNovelsAdmin) {
    try {
      window.WebNovelsAdmin.init();
      const remoteWorks = window.ReaderCatalog?.active() ? null : await window.WebNovelsAdmin.fetchWorksFromSupabase();
      if (Array.isArray(remoteWorks)) {
        console.log('⚡ [App Init] Supabase DB 실시간 30개 작품 로드 성공:', remoteWorks.length);
        SAMPLE_WORKS.length = 0;
        SAMPLE_WORKS.push(...remoteWorks);
        if (typeof renderHomeWorks === 'function') renderHomeWorks();
        if (typeof renderDiscoverWorks === 'function') renderDiscoverWorks();
        if (typeof renderSearchResults === 'function') renderSearchResults();
      }
    } catch(err) {
      console.warn('[App Init] Supabase 작품 로드 예외:', err);
      showToast('작품을 불러오지 못했습니다. 잠시 후 새로고침해 주세요.');
    }

    try {
      if (window.WebNovelsAuth.getActor()?.admin && currentActiveView === 'view-admin-cms' && !window.AdminOperations?.active()) {
      const remoteReaders = window.WebNovelsAdmin.getCurrentAdmin() ? await window.WebNovelsAdmin.fetchReadersFromSupabase() : [];
      if (Array.isArray(remoteReaders)) {
        SAMPLE_READERS.length = 0;
        SAMPLE_READERS.push(...remoteReaders);
      }
      const fetchCreators = window.WebNovelsAdmin.fetchCreatorsFromSupabase || window.WebNovelsAdmin.fetchAuthorsFromSupabase;
      const remoteCreators = await fetchCreators();
      if (Array.isArray(remoteCreators)) {
        if (typeof SAMPLE_CREATORS !== 'undefined') {
          SAMPLE_CREATORS.length = 0;
          SAMPLE_CREATORS.push(...remoteCreators);
        }
        if (typeof SAMPLE_AUTHORS !== 'undefined') {
          SAMPLE_AUTHORS.length = 0;
          SAMPLE_AUTHORS.push(...remoteCreators);
        }
      }
      }
    } catch(err) {}
  }

  // Event-Driven 실시간 데이터 변경 리스너 등록
  window.addEventListener('webnovels:works-changed', async (e) => {
    console.log('[Event-Driven Realtime] works-changed 이벤트 수신 -> 전체 UI 동기화');
    if (window.WebNovelsAdmin) {
      let updated;
      try { updated = await window.WebNovelsAdmin.fetchWorksFromSupabase(); }
      catch (error) { showToast('작품 변경 내용을 불러오지 못했습니다. 새로고침해 주세요.'); return; }
      if (Array.isArray(updated)) {
        SAMPLE_WORKS.length = 0;
        SAMPLE_WORKS.push(...updated);
      }
    }
    if (typeof renderHomeWorks === 'function') renderHomeWorks();
    if (typeof renderDiscoverWorks === 'function') renderDiscoverWorks();
    if (typeof renderSearchResults === 'function') renderSearchResults();
    if (currentActiveView === 'view-work-detail' && activeWork) openWorkDetailDirect(activeWork.id, false);
    if (currentActiveView === 'view-admin-cms') {
      if (window.AdminOperations?.active()) window.AdminOperations.refresh();
      else {if (typeof renderAdminWorks === 'function') renderAdminWorks();
        if (typeof loadDashboardKPIs === 'function') loadDashboardKPIs();}
    }
  });

  window.addEventListener('webnovels:episodes-changed', async (e) => {
    console.log('[Event-Driven Realtime] episodes-changed 이벤트 수신 -> 회차 UI 동기화', e.detail);
    if (window.WebNovelsAdmin) {
      let updated;
      try { updated = await window.WebNovelsAdmin.fetchWorksFromSupabase(); }
      catch (error) { showToast('회차 변경 내용을 불러오지 못했습니다. 새로고침해 주세요.'); return; }
      if (Array.isArray(updated)) {
        SAMPLE_WORKS.length = 0;
        SAMPLE_WORKS.push(...updated);
      }
    }
    const currentWorkId = document.getElementById('adminEpisodeWorkSelect')?.value;
    if (!window.AdminOperations?.active() && currentWorkId && typeof renderAdminEpisodes === 'function')
      renderAdminEpisodes(currentWorkId);
    if (typeof renderHomeWorks === 'function') renderHomeWorks();
    if (currentActiveView === 'view-work-detail' && activeWork) openWorkDetailDirect(activeWork.id, false);
    if (currentActiveView === 'view-admin-cms') {
      if(window.AdminOperations?.active())window.AdminOperations.refresh();
      else if(typeof loadDashboardKPIs==='function')loadDashboardKPIs();
    }
  });

  window.addEventListener('webnovels:readers-changed', async (e) => {
    console.log('[Event-Driven Realtime] readers-changed 이벤트 수신 -> 독자 목록 UI 동기화');
    if (window.AdminOperations?.active()) {if(currentActiveView==='view-admin-cms')window.AdminOperations.refresh();}
    else if (typeof loadAdminUsers === 'function') {
      await loadAdminUsers(true);
    }
  });

  const onAuthorsChanged = async () => {
    console.log('[Event-Driven Realtime] authors-changed 이벤트 수신 -> 작가 목록 UI 동기화');
    if (window.AdminOperations?.active()) {if(currentActiveView==='view-admin-cms')window.AdminOperations.refresh();}
    else if (typeof loadAdminAuthors === 'function') {
      await loadAdminAuthors(true);
    } else if (typeof loadAdminCreators === 'function') {
      await loadAdminCreators(true);
    }
  };
  window.addEventListener('webnovels:authors-changed', onAuthorsChanged);
  window.addEventListener('webnovels:creators-changed', onAuthorsChanged);

  if (typeof initialRoute === 'function') await initialRoute();

  // 로그인 프로필 세션 복원 및 헤더 동기화
  if (typeof loadMyProfile === 'function') await loadMyProfile();
  if (typeof renderLibraryContent === 'function') renderLibraryContent();
}

/**
 * 4. Safe Multi-Stage Bootstrap Runner
 */
function runBootstrap() {
  initWebNovelsApp().catch(() => {
    window.showToast?.('서비스를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
  });
}

// 5. 웹소켓 기반 다중 브라우저 실시간 UI 자동 동기화
if (typeof window !== 'undefined') {
  window.addEventListener('load', () => {
    if (window.WebNovelsAdmin?.setupRealtimeSubscriptions) {
      window.WebNovelsAdmin.setupRealtimeSubscriptions({
        onWorksChange: () => window.dispatchEvent(new CustomEvent('webnovels:works-changed')),
        onEpisodesChange: () => window.dispatchEvent(new CustomEvent('webnovels:episodes-changed')),
        onAuthorsChange: () => window.dispatchEvent(new CustomEvent('webnovels:works-changed')),
        onSettlementsChange: () => {
          if (typeof window.fetchCreatorDashboardData === 'function') window.fetchCreatorDashboardData();
        },
        onSupportsChange: (payload) => {
          console.log('⚡ [Realtime UI] Creator Supports 갱신 수신:', payload.eventType);
          const activeWorkElem = document.getElementById('workTopSupportersList');
          if (activeWorkElem && typeof window.renderWorkTopSupporters === 'function') {
            const currentWorkId = window._currentReadingWorkId || (window.activeWorkDetail && window.activeWorkDetail.id) || 1;
            window.renderWorkTopSupporters(currentWorkId);
          }
          if (typeof window.loadCreatorEarningLedger === 'function') {
            window.loadCreatorEarningLedger();
          }
          if (typeof window.fetchCreatorDashboardData === 'function') {
            window.fetchCreatorDashboardData();
          }
        },
        onLedgerChange: (payload) => {
          console.log('⚡ [Realtime UI] Earning Ledger 갱신 수신:', payload.eventType);
          if (typeof window.loadCreatorEarningLedger === 'function') {
            window.loadCreatorEarningLedger();
          }
          if (typeof window.fetchCreatorDashboardData === 'function') {
            window.fetchCreatorDashboardData();
          }
        },
        onCommentsChange: (payload) => {
          console.log('⚡ [Realtime UI] Comments 갱신 수신:', payload.eventType);
          if (typeof window.loadEpisodeComments === 'function' && window._currentReadingWorkId && window._currentReadingEpNum) {
            window.loadEpisodeComments(window._currentReadingWorkId, window._currentReadingEpNum);
          }
        },
        onReportsChange: () => {
          if (window.AdminOperations?.active() && currentActiveView === 'view-admin-cms') {
            window.AdminOperations.refresh();
          }
        }
      });
    }
  });
}

// 6. DOMContentLoaded 또는 readyState 기반 즉시 기동
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runBootstrap);
  } else {
    runBootstrap();
  }
}
