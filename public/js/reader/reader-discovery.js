/* URL-backed public catalog UI. Text/links are built as DOM nodes, never author HTML. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  let listRequest = 0, homeRequest = 0, detailRequest = 0, searchRequest = 0, genreRequest = 0;
  let currentQuery = new URLSearchParams(), detailId = null, episodeCursor = null, episodeBusy = false;
  let finder, searchTimer, readObserver, detailAccess = null, readingRevision = 0;
  let searchSortReady = false;
  const initialWork = document.querySelector('link[rel="canonical"]');
  const defaultTitle = (!initialWork && document.title) || 'WebNovels - 웹소설 연재 플랫폼';
  const defaultDescription = !initialWork && document.querySelector('meta[name="description"]')?.content || 'WebNovels에서 공개된 무료 웹소설을 읽고 연재하세요.';
  const allowed = new Set(['q', 'genre', 'status', 'rating', 'epRange', 'tag', 'sort', 'type', 'cursor']);
  const v2Allowed = new Set(['excludeTag', 'weekday', 'newBooster']);
  const WEEKDAY_LABELS = { '0': '일', '1': '월', '2': '화', '3': '수', '4': '목', '5': '금', '6': '토' };
  const active = () => window.ReaderCatalog?.active() === true;
  const v2Active = () => window.WEBNOVELS_CONFIG?.readerExperienceV2Enabled === true;
  const node = (tag, text, cls) => { const el = document.createElement(tag); if (text != null) el.textContent = text; if (cls) el.className = cls; return el; };
  const t = (source, params = {}) => window.ReaderI18n?.t(source, params) ?? source.replace(/\{(\w+)\}/g, (_, key) => params[key] ?? '');
  const localized = (el, label, attribute) => {
    if (!el) return el;
    const render = typeof label === 'function' ? label : () => t(label);
    if (window.ReaderFeatureCopy) window.ReaderFeatureCopy.bind(el, render, attribute);
    else if (attribute) el.setAttribute(attribute, render());
    else el.textContent = render();
    return el;
  };
  const message = (tag, label, cls) => localized(node(tag, null, cls), label);
  const workCopy = work => window.ReaderI18n?.work(work) || work;
  const button = (label, action) => { const el = message('button', label, 'btn btn-outline btn-sm'); el.type = 'button'; el.onclick = action; return el; };
  function link(label, path, cls) {
    const el = label ? message('a', label, cls) : node('a', null, cls); el.href = path;
    el.onclick = event => { if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
      event.preventDefault(); window.closeAllModals?.(); window.navigateTo(path); };
    return el;
  }
  const status = (el, label) => { if (!el) return; el.replaceChildren(message('p', label, 'text-muted')); el.setAttribute('role', 'status'); };
  function failure(el, retry) {
    status(el, '목록을 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해 주세요.');
    el?.append(button('다시 시도', retry));
  }
  const locale = () => window.ReaderI18n?.locale() || 'ko-KR';
  function date(value, dateOnly = false) {
    const parsed = new Date(value || '');
    return Number.isFinite(parsed.getTime()) ? (dateOnly ? parsed.toLocaleDateString(locale()) : parsed.toLocaleString(locale())) : t('기록 없음');
  }
  function rankingText(info) {
    return t('최근 {days}일 인증 독자 고유 수 · 작품별 최소 {minimum}명 · {date} 기준. 스크롤/열람 이벤트 집계이며 실제 완독이나 구매를 뜻하지 않습니다.',
      { days: info?.periodDays || 7, minimum: info?.minSample || 5, date: date(info?.asOf) });
  }
  function card(work, popular = false, lead = false) {
    const el = link('', '/works/' + encodeURIComponent(work.id), 'cdg-work-card discovery-card');
    const art = node('div', null, 'cdg-card-cover'), image = node('img');
    image.width = 320; image.height = 480; image.decoding = 'async';
    image.loading = lead ? 'eager' : 'lazy';
    if (lead) image.fetchPriority = 'high';
    image.alt = ''; image.className = 'cdg-card-cover-img'; image.src = work.coverUrl; art.append(image);
    const info = node('div', null, 'cdg-card-info');
    const kind = work.contentType === 'WEBTOON' ? '웹툰' : '웹소설';
    const title = message('h3', () => workCopy(work).title, 'cdg-card-title');
    title.dir = 'auto';
    localized(title, () => workCopy(work).titleLanguage || work.originalLanguage || 'ko', 'lang');
    const author = node('p', null, 'reader-display-author');
    author.append(message('bdi', () => work.author === '작가 정보 없음' ? t(work.author) : work.author),
      message('span', kind, 'reader-display-kind'));
    info.append(title, author,
      message('p', () => [t(work.isCompleted ? '완결' : work.status === 'PAUSED' ? '휴재' : '연재 중'),
        t(work.rating === 'AGE_19' ? '19세 이상' : work.rating === 'AGE_15' ? '15세 이상' : '전체이용가'),
        t(work.episodeCount === 1 ? '공개 1화' : '공개 {count}화', { count: work.episodeCount })].join(' · '), 'reader-display-meta'));
    if (work.isNewBooster === true)
      info.append(message('span', '신작 14일', 'cdg-card-tag cdg-card-badge-new'));
    if (popular && Number.isInteger(work.rankingReaders) && work.rankingReaders >= 5)
      info.append(message('p', () => t('최근 7일 독자 {count}명', { count: work.rankingReaders }), 'small'));
    el.append(art, info); return el;
  }
  function cards(el, works, popular = false) {
    if (!el) return;
    el.replaceChildren(...works.map((work, index) => card(work, popular, index === 0 && el === $('discoverWorksGrid'))));
    if (!works.length) status(el, popular ? '공개 기준을 충족한 독자 집계가 아직 없습니다.' : '조건에 맞는 공개 작품이 없습니다.');
  }
  function parse(search) {
    const source = new URLSearchParams(search), result = new URLSearchParams();
    const useV2 = v2Active();
    for (const [key, value] of source) {
      if (!value) continue;
      if (allowed.has(key) && (key === 'tag' || !result.has(key))) result.append(key, value);
      else if (useV2 && v2Allowed.has(key) && (key === 'excludeTag' || !result.has(key))) result.append(key, value);
    }
    return result;
  }
  function configure() {
    if ($('discoverySearchForm')) $('discoverySearchForm').hidden = false;
    const field = $('discoverQuery');
    if (field) field.oninput = () => {
      if (!field.value && currentQuery.has('q')) filter('q', '');
    };
    if ($('discoveryNewSort')) $('discoveryNewSort').hidden = false;
    if ($('discoverV2Filters')) $('discoverV2Filters').hidden = !v2Active();
    if ($('discoveryNewBoosterSort')) $('discoveryNewBoosterSort').hidden = !v2Active();
    localized($('homePopularHeading'), '최근 7일 많이 읽은 작품');
    const popular = $('selectDiscoverSort')?.querySelector('option[value="popular"]');
    localized(popular, '최근 7일 독자순');
    const views = $('selectDiscoverSort')?.querySelector('option[value="views"]');
    if (views) { localized(views, '최근 7일 독자순'); views.hidden = true; }
    localized($('searchSuggestionNote'), 'static.searchByTitleOrAuthor');
    if ($('searchSortSelect') && !searchSortReady) {
      const select = $('searchSortSelect');
      select.replaceChildren(...[['latest','최신 공개순'],['new','첫 공개순'],['popular','최근 7일 독자순']].map(([value,label]) => {
        const option = message('option', label); option.value = value; return option;
      }));
      select.value = 'latest'; searchSortReady = true;
    }
    for (const [id, route] of [['trendingWorksSection','/discover?sort=popular'],['newWorksSection','/discover?sort=new'],
      ['completedWorksSection','/discover?status=COMPLETED'],['webtoonsSection','/discover?type=WEBTOON']]) {
      const more = $(id)?.querySelector('.cdg-more-link');
      if (more && more.tagName !== 'A') more.replaceWith(link('더보기', route, 'cdg-more-link'));
    }
  }
  function values(params) {
    const result = Object.fromEntries(params);
    result.type ||= 'ALL';
    delete result.tag; delete result.excludeTag;
    const tags = [...new Set(params.getAll('tag'))].sort(); if (tags.length) result.tag = tags;
    if (v2Active()) {
      const excludeTags = [...new Set(params.getAll('excludeTag'))].sort();
      if (excludeTags.length) result.excludeTag = excludeTags;
    }
    return result;
  }
  function path(params) { const query = params.toString(); return '/discover' + (query ? '?' + query : ''); }
  function localGenre(value) {
    const parts = Array.isArray(value) ? value : String(value).split(',');
    return parts.map(part => t(part.trim())).join(', ');
  }
  function summaries() {
    const el = $('discoverActiveFilters'); if (!el) return;
    el.replaceChildren();
    // Old bookmarks can still contain advanced filters. Only expose conditions
    // that cannot be cleared using the search field, genre buttons or sort.
    const labels = { genre: '장르', status: '상태', rating: '등급', epRange: '회차' };
    const names = { ONGOING: '연재 중', COMPLETED: '완결', ALL_AGES: '전체이용가', AGE_15: '15세 이상', AGE_19: '19세 이상', latest: '최신 공개순', new: '첫 공개순', popular: '최근 7일 독자순', views: '최근 7일 독자순', episodes: '회차 많은순', new_booster: '신작 14일 부스터' };
    for (const key of Object.keys(labels)) {
      const value = currentQuery.get(key);
      if (!value || value === 'ALL') continue;
      if (key === 'genre' && [...($('discoverGenreFilters')?.querySelectorAll('button') || [])].some(btn => btn.dataset.genre === value)) continue;
      const label = () => `${t(labels[key])}: ${t(names[value] || value)}`;
      const remove = button(() => label() + ' ×', () => filter(key, ''));
      remove.classList.add('discovery-condition'); localized(remove, () => t('{label} 조건 해제', { label: label() }), 'aria-label'); el.append(remove);
    }
    for (const tag of [...new Set(currentQuery.getAll('tag'))].sort()) {
      const control = $('discoverTagFilters')?.querySelectorAll('[data-discover-tag]') || [];
      const label = () => [...control].find(item => item.dataset.discoverTag === tag)?.textContent || '#' + tag;
      const remove = button(() => label() + ' ×', () => toggleTag(tag));
      remove.classList.add('discovery-condition'); localized(remove, () => t('{label} 조건 해제', { label: label() }), 'aria-label'); el.append(remove);
    }
    if (v2Active()) {
      for (const exTag of [...new Set(currentQuery.getAll('excludeTag'))].sort()) {
        const control = $('discoverExcludeTagBar')?.querySelectorAll('[data-exclude-tag]') || [];
        const tagName = [...control].find(item => item.dataset.excludeTag === exTag)?.textContent || '#' + exTag;
        const remove = button(() => `제외: ${tagName} ×`, () => toggleExcludeTag(exTag));
        remove.classList.add('discovery-condition'); el.append(remove);
      }
      const weekday = currentQuery.get('weekday');
      if (weekday && WEEKDAY_LABELS[weekday]) {
        const remove = button(() => `요일: ${WEEKDAY_LABELS[weekday]}요일 ×`, () => setWeekday('ALL'));
        remove.classList.add('discovery-condition'); el.append(remove);
      }
      if (currentQuery.get('newBooster') === '1' || currentQuery.get('newBooster') === 'true') {
        const remove = button(() => '신작 14일 부스터 ×', () => toggleNewBooster());
        remove.classList.add('discovery-condition'); el.append(remove);
      }
    }
  }
  function syncControls() {
    window.updateDiscoverTypeControls?.(currentQuery.get('type') || 'ALL');
    const groups = [['discoverGenreFilters','genre','ALL'], ['filterStatusGroup','status','ALL'],
      ['filterEpRangeGroup','epRange','ALL'], ['filterRatingGroup','rating','ALL']];
    for (const [id, key, fallback] of groups) for (const el of $(id)?.querySelectorAll('button') || []) {
      const match = el.dataset[key === 'epRange' ? 'eprange' : key] || (key === 'genre' ? (el.textContent.trim() === '전체' ? 'ALL' : el.textContent.trim()) : '');
      const selected = match === (currentQuery.get(key) || fallback);
      el.classList.toggle('active', selected); el.setAttribute('aria-pressed', String(selected));
    }
    for (const el of $('discoverTagFilters')?.querySelectorAll('[data-discover-tag]') || []) {
      const selected = currentQuery.getAll('tag').includes(el.dataset.discoverTag);
      el.classList.toggle('active', selected); el.setAttribute('aria-pressed', String(selected));
    }
    if (v2Active()) {
      for (const el of $('discoverExcludeTagBar')?.querySelectorAll('[data-exclude-tag]') || []) {
        const selected = currentQuery.getAll('excludeTag').includes(el.dataset.excludeTag);
        el.classList.toggle('active', selected); el.setAttribute('aria-pressed', String(selected));
      }
      const activeDay = currentQuery.get('weekday') ?? 'ALL';
      for (const el of $('discoverWeekdayBar')?.querySelectorAll('[data-weekday]') || []) {
        const selected = el.dataset.weekday === activeDay;
        el.classList.toggle('active', selected); el.setAttribute('aria-pressed', String(selected));
      }
      const boosterBtn = $('btnDiscoverNewBooster');
      if (boosterBtn) {
        const boosterOn = currentQuery.get('newBooster') === '1' || currentQuery.get('newBooster') === 'true';
        boosterBtn.classList.toggle('active', boosterOn);
        boosterBtn.setAttribute('aria-pressed', String(boosterOn));
      }
    }
    localized($('activeTagsCounter'), () => t('선택된 태그: {count}개', { count: currentQuery.getAll('tag').length }));
    if ($('selectDiscoverSort')) $('selectDiscoverSort').value = currentQuery.get('sort') || 'latest';
    if ($('discoverQuery')) $('discoverQuery').value = currentQuery.get('q') || '';
    if ($('discoverType')) $('discoverType').value = currentQuery.get('type') || 'ALL';
    if ($('inputSearchHeader')) $('inputSearchHeader').value = currentQuery.get('q') || '';
    if ($('inputSearchMobile')) $('inputSearchMobile').value = currentQuery.get('q') || '';
    summaries(); window.syncReaderNavigation?.();
  }
  async function discoverV2(query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value == null || value === '' || (value === 'ALL' && key !== 'type')) continue;
      if (Array.isArray(value)) value.forEach(item => params.append(key, item));
      else params.set(key, String(value));
    }
    const endpoint = '/api/v2/reader/discover-v2?' + params.toString();
    const res = window.WebNovelsAuth?.getActor?.()
      ? await window.WebNovelsAuth.api(endpoint)
      : await fetch(endpoint, { credentials: 'omit', cache: 'no-store' }).then(async r => {
          const b = await r.json().catch(() => ({}));
          if (!r.ok) { const err = Error(b.error || 'DISCOVER_V2_UNAVAILABLE'); err.code = b.error; err.status = r.status; throw err; }
          return b;
        });
    const localeKey = window.ReaderI18n?.locale?.() || 'ko';
    const mapper = window.ReaderCatalog?.mapWork;
    const works = (Array.isArray(res?.works) ? res.works : []).map(row => {
      const mapped = mapper ? mapper(row, localeKey) : { ...row, id: String(row.id) };
      if (row.isNewBooster === true) mapped.isNewBooster = true;
      if (Array.isArray(row.weekdays)) mapped.weekdays = row.weekdays;
      return mapped;
    });
    return { works, nextCursor: null, ranking: { periodDays: 7, minSample: 5, asOf: res?.asOf } };
  }
  async function discover(search = window.location.search) {
    configure();
    const request = ++listRequest;
    currentQuery = parse(search); syncControls();
    const query = values(currentQuery), el = $('discoverWorksGrid');
    const useV2 = v2Active() && (
      (Array.isArray(query.excludeTag) && query.excludeTag.length > 0) ||
      (query.weekday != null && query.weekday !== '' && query.weekday !== 'ALL') ||
      query.newBooster === '1' || query.newBooster === 'true' ||
      query.sort === 'new_booster'
    );
    status(el, '공개 작품을 찾고 있습니다.'); el?.setAttribute('aria-busy', 'true'); $('discoverPager')?.replaceChildren();
    localized($('discoverResultsCount'), '검색 중');
    localized($('discoverQueryStatus'), '검색 중입니다.');
    try {
      const result = useV2 ? await discoverV2(query) : await window.ReaderCatalog.list(query);
      if (request !== listRequest) return;
      cards(el, result.works, query.sort === 'popular' || query.sort === 'views');
      if (!result.works.length) {
        if (query.type === 'WEBTOON' && window.WEBNOVELS_CONFIG?.webtoonServiceEnabled !== true)
          status(el, '웹툰 공개 서비스는 준비 중입니다.');
        else el?.append(button('검색 조건 초기화', () => window.ReaderDiscovery.reset()));
      }
      localized($('discoverResultsCount'), () => t(result.works.length === 1 ? '이 페이지 1개 작품' : '이 페이지 {count}개 작품', { count: result.works.length }));
      localized($('discoveryRankingNote'), query.type === 'WEBTOON' && window.WEBNOVELS_CONFIG?.webtoonServiceEnabled !== true ? '웹툰 공개 서비스는 준비 중입니다.' :
        ['popular','views'].includes(query.sort) ? () => rankingText(result.ranking) : () => '');
      const pager = $('discoverPager');
      if (currentQuery.has('cursor')) { const first = new URLSearchParams(currentQuery); first.delete('cursor'); pager?.append(link('처음 페이지', path(first), 'btn btn-outline')); }
      if (result.nextCursor) { const next = new URLSearchParams(currentQuery); next.set('cursor', result.nextCursor); pager?.append(link('다음 페이지', path(next), 'btn btn-primary')); }
      localized($('discoverQueryStatus'), '검색 결과를 표시했습니다.');
    } catch (error) {
      if (request !== listRequest) return;
      localized($('discoverResultsCount'), '조회 실패');
      localized($('discoverQueryStatus'), '검색 결과를 불러오지 못했습니다. 다시 시도해 주세요.');
      failure(el, () => discover(search));
      if (currentQuery.has('cursor')) el?.append(button('처음 페이지부터 다시 검색', () => filter('cursor', '')));
    } finally { if (request === listRequest) el?.setAttribute('aria-busy', 'false'); }
  }
  function filter(key, value) {
    const params = new URLSearchParams(currentQuery); params.delete('cursor');
    if (key === 'genre') {
      if (params.get('genre') === value) value = '';
      const pending = $('discoverQuery')?.value.trim();
      if (pending != null) pending ? params.set('q', pending) : params.delete('q');
    }
    if (!value || value === 'ALL' || value === '전체') params.delete(key); else params.set(key, value);
    window.navigateTo(path(params));
  }
  function toggleTag(tag) {
    const tags = new Set(currentQuery.getAll('tag')); tags.has(tag) ? tags.delete(tag) : tags.add(tag);
    const params = new URLSearchParams(currentQuery); params.delete('tag'); params.delete('cursor');
    [...tags].sort().forEach(item => params.append('tag', item)); window.navigateTo(path(params));
  }
  function toggleExcludeTag(tag) {
    if (!v2Active()) return;
    const ex = new Set(currentQuery.getAll('excludeTag')); ex.has(tag) ? ex.delete(tag) : ex.add(tag);
    const params = new URLSearchParams(currentQuery); params.delete('excludeTag'); params.delete('cursor');
    [...ex].sort().forEach(item => params.append('excludeTag', item)); window.navigateTo(path(params));
  }
  function setWeekday(day) {
    if (!v2Active()) return;
    filter('weekday', day == null || day === '' || day === 'ALL' ? '' : String(day));
  }
  function toggleNewBooster() {
    if (!v2Active()) return;
    const activeNow = currentQuery.get('newBooster') === '1' || currentQuery.get('newBooster') === 'true';
    filter('newBooster', activeNow ? '' : '1');
  }
  // Use the same deduplication, ranking, empty states and cards in the isolated CMS preview.
  function renderCatalogHome($,{summary,recent,summaryFailed=false,recentFailed=false,hasRecent=true,optional=[],genreAtStart,reserved=window.ReaderDisplay?.reserved?.()||[]}) {
      const used = new Set(reserved);
      const unique = (works, limit = 6) => {
        const result = [];
        for (const work of works || []) {
          const id = String(work.id); if (used.has(id)) continue;
          used.add(id); result.push(work); if (result.length === limit) break;
        }
        return result;
      };
      const section = (id, grid, works, popular = false) => {
        cards($(grid), works, popular); if ($(id)) $(id).hidden = works.length === 0;
      };
      if (summary && !window.ReaderDisplay) {
        section('heroFeaturedSection', 'cdgHeroSlider', unique(summary.sections.recommended, 1));
        const hero = $('cdgHeroSlider'); hero?.classList.add('discovery-recommendations');
        hero?.children[0]?.classList.add('discovery-featured');
        section('editorialSpotlightSection', 'editorialSpotlightGrid', unique(summary.sections.spotlight));
      }
      if (hasRecent) {
        const grid = $('recentNovelsGrid'); grid.setAttribute('aria-busy', String(!recent && !recentFailed));
        if (recent) {
          const works = unique(recent.works.filter(work => work.contentType === 'NOVEL'));
          cards(grid, works);
          if (!recent.works.length) status(grid, '아직 공개된 웹소설이 없습니다. 새로운 연재를 기다려 주세요.');
          if ($('recentNovelsSection')) $('recentNovelsSection').hidden = recent.works.length > 0 && works.length === 0;
        } else {
          if ($('recentNovelsSection')) $('recentNovelsSection').hidden = false;
          if (recentFailed) failure(grid, home);
        }
      }
      const webtoon = $('webtoonsGrid');
      if ($('webtoonsSection')) $('webtoonsSection').hidden = false;
      webtoon?.setAttribute('aria-busy', String(!summary && !summaryFailed));
      if (window.WEBNOVELS_CONFIG?.webtoonServiceEnabled !== true) {
        status(webtoon, '웹툰 공개 서비스는 준비 중입니다.'); webtoon?.setAttribute('aria-busy', 'false');
      } else if (summary) {
        const source = summary.sections.webtoons || [], works = unique(source);
        cards(webtoon, works);
        if (!source.length) status(webtoon, '아직 공개된 웹툰이 없습니다. 새로운 연재를 기다려 주세요.');
        if ($('webtoonsSection')) $('webtoonsSection').hidden = source.length > 0 && works.length === 0;
      } else if (summaryFailed) failure(webtoon, home);
      if (summary) {
        // The chart is independent of editorial selections and latest-release placement.
        const ids = new Set();
        const ranked = (summary.sections.popular || []).filter(w => Number.isInteger(w.rankingReaders)
          && w.rankingReaders >= Math.max(5, summary.ranking?.minSample || 5)
          && !ids.has(String(w.id)) && ids.add(String(w.id))).slice(0, 6);
        section('trendingWorksSection', 'trendingWorksGrid', ranked, true);
        ranked.forEach((work,index) => {
          used.add(String(work.id));
          const cover = $('trendingWorksGrid')?.children?.[index]?.querySelector?.('.cdg-card-cover');
          if (cover) cover.append(node('strong', String(index + 1), 'discovery-rank'));
        });
        section('newWorksSection', 'newWorksGrid', unique(summary.sections.new));
        section('completedWorksSection', 'completedWorksGrid', unique(summary.sections.completed));
        // Hidden legacy grids retain their DOM contract, without duplicating visible shelves.
        cards($('todayFreeGrid'), []);
        if (genreAtStart === genreRequest) cards($('genreWorksGrid'), summary.sections.recommended);
        localized($('homeRankingNote'), () => rankingText(summary.ranking));
        localized($('homeRecommendationNote'), '편집 추천 · 운영자가 선정한 작품입니다.');
      } else if (summaryFailed) {
        for (const [, grid] of optional) failure($(grid), home);
        if (genreAtStart === genreRequest) failure($('genreWorksGrid'), home);
      }
      const notice = $('homeCatalogStatus');
      if (notice) {
        notice.hidden = !!summary;
        if (summaryFailed) { notice.hidden = false; failure(notice, home); }
      }
  }
  async function home() {
    configure();
    const display = window.ReaderDisplay?.home();
    const request = ++homeRequest;
    const genreAtStart = genreRequest;
    const valid = () => request === homeRequest;
    let summary = null, recent = null, summaryFailed = false, recentFailed = false;
    const hasRecent = !!$('recentNovelsGrid');
    const optional = [['heroFeaturedSection','cdgHeroSlider'],['editorialSpotlightSection','editorialSpotlightGrid'],['trendingWorksSection','trendingWorksGrid'],['newWorksSection','newWorksGrid'],['completedWorksSection','completedWorksGrid']];
    for (const [section, grid] of optional) { if ($(section)) $(section).hidden = true; status($(grid), '공개 작품을 불러오는 중입니다.'); }
    for (const id of ['goldenBestSection','todayFreeSection','genreRecSection']) if ($(id)) $(id).hidden = true;
    for (const id of ['recentNovelsGrid','webtoonsGrid']) { status($(id), '공개 작품을 불러오는 중입니다.'); $(id)?.setAttribute('aria-busy', 'true'); }
    if ($('homeCatalogStatus')) { $('homeCatalogStatus').hidden = false; status($('homeCatalogStatus'), '공개 작품을 불러오는 중입니다.'); }
    if (typeof cdgHeroInterval !== 'undefined' && cdgHeroInterval) { clearInterval(cdgHeroInterval); cdgHeroInterval = null; }
    const render = () => {
      if (!valid()) return;
      renderCatalogHome($,{summary,recent,summaryFailed,recentFailed,hasRecent,optional,genreAtStart});
      window.ReaderDisplay?.syncHome();
    };
    const loadSummary = window.ReaderCatalog.home(false,Boolean(window.ReaderDisplay),true).then(result => {
      if (!valid()) return; summary = result; render(); if (!window.ReaderDisplay) window.GrowthStudio?.home();
    }, () => { if (valid()) { summaryFailed = true; render(); } });
    const loadRecent = hasRecent ? window.ReaderCatalog.list({ type: 'NOVEL', sort: 'latest', limit: 6 }).then(result => {
      if (!valid()) return; recent = result; render();
    }, () => { if (valid()) { recentFailed = true; render(); } }) : Promise.resolve();
    render(); await Promise.all([loadSummary, loadRecent, Promise.resolve(display).then(render)]);
  }
  async function genre(value) {
    const request = ++genreRequest;
    try {
      const result = await window.ReaderCatalog.list({ genre: value === '전체' ? undefined : value, limit: 4 });
      if (request === genreRequest) cards($('genreWorksGrid'), result.works);
    } catch { if (request === genreRequest) failure($('genreWorksGrid'), () => genre(value)); }
  }
  function meta(work) {
    if(initialWork?.href && !initialWork.href.endsWith('/works/' + work.id)) clearWorkLinks();
    document.title = `${work.title} · webnovels`;
    const description = document.querySelector('meta[name="description"]'); if (description) description.content = String(work.description || '').slice(0, 160);
    for (const [property, content] of [['og:title',work.title], ['og:description',String(work.description || '').slice(0, 160)], ['og:url',new URL('/works/' + work.id, window.location.origin).href]]) {
      let el = document.querySelector(`meta[property="${property}"]`);
      if (!el) { el = document.createElement('meta'); el.setAttribute('property', property); document.head.append(el); } el.content = content;
    }
  }
  function clearWorkLinks() {
    if (!initialWork) return;
    for (const el of document.querySelectorAll('link[rel="canonical"],link[hreflang],meta[property="og:image"],meta[property="og:type"]')) el.remove();
  }
  function resetMeta() {
    clearWorkLinks();
    document.title = defaultTitle;
    const description = document.querySelector('meta[name="description"]'); if (description) description.content = defaultDescription;
    for (const property of ['og:title','og:description','og:url']) {
      const el = document.querySelector(`meta[property="${property}"]`); if (el) el.remove();
    }
  }
  function distribution(work) {
    const el = $('detailExternalLinks'); if (!el) return; el.replaceChildren();
    if (work.distribution?.mode !== 'NON_EXCLUSIVE') return;
    const labels = {'www.munpia.com':'문피아','novel.munpia.com':'문피아','novel.naver.com':'네이버','comic.naver.com':'네이버','page.kakao.com':'카카오','webtoon.kakao.com':'카카오','www.joara.com':'조아라','www.lezhin.com':'레진'};
    for (const item of (work.distribution.externalLinks || []).slice(0, 5)) {
      try {
        const url = new URL(item.url);
        if (url.protocol !== 'https:' || url.username || url.password || url.port || !labels[url.hostname] || /[\s\\\x00-\x1f\x7f]/.test(item.url) || /https:\/\/[^/]*:/.test(item.url)) continue;
        const platform = labels[url.hostname];
        const badge = message('a', () => t('{platform}에서 연재 중 ↗', { platform }), 'btn btn-outline btn-sm');
        badge.href = url.href; badge.target = '_blank'; badge.rel = 'noopener noreferrer';
        localized(badge, () => t('{platform} 연재 페이지, 새 탭', { platform }), 'aria-label'); el.append(badge);
      } catch { /* Invalid public links are omitted. */ continue; }
    }
  }
  function detailStatus(message) {
    localized($('detailLoadStatus'), message);
    $('detailLoadStatus')?.classList.toggle('sr-only', message === '작품 정보와 공개 회차를 표시했습니다.');
  }
  function episodeRow(ep, id, collection, finale = false) {
    const row = link('', `/read/${id}/${ep.episodeNumber}`, 'episode-row discovery-episode');
    row.setAttribute('data-language-episode',String(ep.episodeNumber));
    const copy = () => window.ReaderI18n?.episode(id, ep) || ep;
    const title = message('span', () => (finale ? '[' + (window.StudioMenus?.text('Final episode') || t('완결')) + '] ' : '') + copy().title, 'discovery-episode-title');
    title.dir = 'auto';
    localized(title, () => copy().titleLanguage || ep.originalLanguage || 'ko', 'lang');
    const published = ep.published_at || ep.publishedAt;
    const n = Number(ep.episodeNumber);
    const meta = node('span', null, 'discovery-episode-meta');
    const badge = node('span', null, 'episode-access');
    const progress = node('span', null, 'episode-progress');
    meta.append(badge, progress);
    if (Number.isFinite(Date.parse(published))) {
      const time = node('time', date(published, true));
      time.dateTime = new Date(published).toISOString();
      meta.append(time);
    }
    row.paintAccess = snapshot => {
      const item = snapshot?.state(n);
      badge.dataset.access = item?.kind || (n <= 2 ? 'free' : 'points');
      badge.textContent = item?.access || t(n <= 2 ? '회원 무료' : '포인트 열람');
      row.dataset.reading = item?.status || '';
      progress.hidden = !item?.mark;
      progress.textContent = item?.mark || '';
    };
    row.paintAccess(collection);
    row.append(message('span', () => t('{number}화', { number: ep.episodeNumber }), 'discovery-episode-number'), title,meta);
    return row;
  }
  function prepareDetail(id) {
    const owner=window.WebNovelsAuth?.getActor()?.userId, language=locale();
    const initial=$('episodeFinder') && window.ReaderNavigator?.enabled()
      ? window.ReaderNavigator.firstPage?.(String(id)) : null;
    const reading=window.ReaderCollection?.detail(String(id))?.catch(()=>null);
    return {initial,reading,current:()=>owner===window.WebNovelsAuth?.getActor()?.userId && language===locale()};
  }
  async function loadEpisodes(id, request, append = false, initial) {
    if (request !== detailRequest || id !== detailId || episodeBusy) return;
    const tools = $('episodeFinder');
    if (tools && window.ReaderNavigator?.enabled()) {
      finder?.dispose();
      finder = window.ReaderNavigator.finder({
        id,tools,list:$('detailEpisodeList'),pager:$('detailEpisodePager'),access:detailAccess,initial,
        valid:() => request === detailRequest && id === detailId,detailStatus
      });
      return finder.ready;
    }
    episodeBusy = true;
    const el = $('detailEpisodeList'), pager = $('detailEpisodePager');
    el?.setAttribute('aria-busy', 'true');
    detailStatus(append ? '다음 공개 회차를 불러오는 중입니다.' : '공개 회차를 불러오는 중입니다.');
    pager?.replaceChildren(message('p', '회차를 불러오는 중입니다.', 'text-muted'));
    try {
      const result = await window.ReaderCatalog.episodes(id, append ? episodeCursor : undefined);
      if (request !== detailRequest || id !== detailId) return;
      // Only the last page of the ascending public catalog contains the finale.
      const rows = result.episodes.map((ep,i) => episodeRow(ep,id,detailAccess,
        activeWork?.isCompleted && !result.nextCursor && i===result.episodes.length-1));
      if (append) el?.append(...rows); else el?.replaceChildren(...rows);
      void window.WorkLanguages?.reader(id,()=>request===detailRequest&&id===detailId);
      if (!rows.length && !append) status(el, '공개된 회차가 없습니다.');
      episodeCursor = result.nextCursor; pager?.replaceChildren();
      if (episodeCursor) pager?.append(button('회차 더 보기', () => loadEpisodes(id, request, true)));
      detailStatus(!rows.length && !append ? '현재 공개된 회차가 없습니다.' : '작품 정보와 공개 회차를 표시했습니다.');
    } catch {
      if (request === detailRequest) {
        if (!append) status(el, '공개 회차 목록을 불러오지 못했습니다. 아래에서 다시 시도해 주세요.');
        failure(pager, () => loadEpisodes(id, request, append));
        detailStatus('공개 회차 목록을 불러오지 못했습니다. 다시 시도할 수 있습니다.');
      }
    } finally { if (request === detailRequest) { episodeBusy = false; el?.setAttribute('aria-busy', 'false'); } }
  }
  function renderWork(work) {
    const copy = () => workCopy(work);
    const text = {
      detailTitle: () => copy().title,
      detailAuthor: () => t('작가: {name}', { name: work.author === '작가 정보 없음' ? t(work.author) : work.author }),
      detailGenreBadge: () => work.genre ? localGenre(work.genre) : '',
      detailRatingBadge: work.rating === 'AGE_19' ? '19세 이상' : work.rating === 'AGE_15' ? '15세 이상' : '전체이용가',
      detailAiBadge: { NONE: 'AI 미사용', ASSISTED: 'AI 보조', GENERATED: 'AI 생성' }[work.aiUsageType] || 'AI 사용 정보 없음',
      detailPublicationStatus: work.isCompleted ? '완결' : work.status === 'PAUSED' ? '휴재' : '연재 중',
      detailContentType: work.contentType === 'WEBTOON' ? '웹툰' : '웹소설',
      detailDescription: () => copy().description || t('등록된 작품 소개가 없습니다.'),
      detailEpisodesHeading: () => t('공개 회차 · {count}화', { count: work.episodeCount }),
      detailDates: () => t('등록 {created} · 첫 공개 {first} · 최근 공개 {latest}',
        { created: date(work.createdAt), first: date(work.firstPublishedAt), latest: date(work.lastPublishedAt) })
    };
    for (const [key, value] of Object.entries(text)) localized($(key), value);
    const author = $('detailAuthor'), authorId = String(work.authorId || work.author_id || '');
    if (author && /^[1-9]\d{0,18}$/.test(authorId) && window.ReaderNavigator?.enabled()) {
      const path = '/authors/' + authorId;
      author.setAttribute('href',path);
      author.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button>0) return;
        event.preventDefault();
        if (String(work.id)===detailId) window.navigateTo(path);
      };
    }
    localized($('detailTitle'), () => copy().titleLanguage || work.originalLanguage || 'ko', 'lang');
    localized($('detailDescription'), () => copy().description ? copy().descriptionLanguage || work.originalLanguage || 'ko' : '', 'lang');
    if ($('detailCoverImg')) {
      $('detailCoverImg').src = work.coverUrl;
      localized($('detailCoverImg'), () => copy().title, 'alt');
    }
    const policy=$('detailAccessPolicy');
    localized(policy, '1·2화는 회원 무료, 3화부터 포인트로 열람합니다.');
    window.DiscoveryInsights?.explore($('detailExplore'),work);
    const original = $('detailOriginalLanguage');
    if (original) {
      const source=work.originalLanguage||work.localization?.sourceLocale;
      original.hidden=!source||!window.ReaderI18n;
      if(!original.hidden) localized(original,()=> (window.GlobalUI?.text('원문 언어')||'Original language')+' · '+window.ReaderI18n.language(source));
    }
    readingButtons(work);
    meta(copy());
  }
  // Only pin the reading action after scrolling past its in-page counterpart.
  function watchReadButton() {
    readObserver?.disconnect();
    const primary = $('btnDetailReadFirst'), view = $('view-work-detail');
    if (!primary || !view || typeof IntersectionObserver !== 'function') return;
    view.classList.add('inline-read-visible');
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      if (observer !== readObserver || !entry) return;
      view.classList.toggle('inline-read-visible', entry.isIntersecting || entry.boundingClientRect.top >= 0);
    });
    readObserver = observer;
    observer.observe(primary);
  }
  function readingButtons(work, recent) {
    const first = Number.isInteger(work.firstEpisodeNumber) && work.firstEpisodeNumber > 0 ? work.firstEpisodeNumber : null;
    const resume = recent?.number();
    work.resumeNumber = resume ? recent.number : null;
    const start = () => first ? t('첫 공개 회차 읽기 ({number}화)', { number: first }) : t('공개 회차 없음');
    for (const key of ['btnDetailReadFirst','btnStickyRead']) if ($(key)) {
      $(key).disabled = !first && !resume;
      localized($(key), () => recent?.number() ? recent.label() : start());
    }
    const restart = $('detailRestart');
    if (restart) {
      restart.hidden = !first || !resume || first === resume;
      if (restart.hidden) restart.removeAttribute('href');
      else {
        restart.setAttribute('href', '/read/' + encodeURIComponent(work.id) + '/' + first);
        localized(restart, start);
      }
    }
  }
  function clearReading() {
    finder?.dispose(); finder = null;
    ++readingRevision;
    detailAccess = null;
    $('collectionSummary')?.replaceChildren();
    $('detailRelease')?.replaceChildren();
    if (typeof activeWork !== 'undefined' && activeWork && detailId) readingButtons(activeWork);
    for (const row of $('detailEpisodeList')?.children || []) row.paintAccess?.(null);
  }
  async function syncReading(work, request, reading) {
    const revision = ++readingRevision;
    const snapshot = await reading;
    if (!snapshot || revision !== readingRevision || request !== detailRequest || activeWork !== work) return;
    detailAccess = snapshot;
    finder?.update(snapshot);
    readingButtons(work, snapshot.recent);
    for (const row of $('detailEpisodeList')?.children || []) row.paintAccess?.(snapshot);
    snapshot.render($('collectionSummary'), $('detailRelease'));
  }
  async function detail(id, push = true) {
    window.switchWebNovelsView('view-work-detail', null, false);
    if(!initialWork?.href?.endsWith('/works/' + id)) resetMeta();
    const request = ++detailRequest; detailId = String(id); episodeBusy = false; episodeCursor = null;
    if (push && window.location.pathname !== '/works/' + id) window.history.pushState({}, '', '/works/' + encodeURIComponent(id));
    clearReading();
    watchReadButton();
    if ($('detailSynopsis')) $('detailSynopsis').open = false;
    activeWork = null; window.ReaderWorkActions?.reset(); status($('detailEpisodeList'), '작품 정보를 불러오는 중입니다.');
    $('view-work-detail')?.setAttribute('aria-busy', 'true');
    $('detailEpisodeList')?.setAttribute('aria-busy', 'true');
    detailStatus('작품 정보를 불러오는 중입니다.');
    $('detailEpisodePager')?.replaceChildren(); $('detailExternalLinks')?.replaceChildren();
    $('detailExplore')?.replaceChildren();
    window.WorkShare?.reset();
    ['detailTitle','detailAuthor','detailGenreBadge','detailRatingBadge','detailAiBadge','detailDescription','detailDates','detailPublicationStatus','detailContentType'].forEach(key => localized($(key), ''));
    if ($('detailAuthor')) {
      $('detailAuthor').removeAttribute('href');
      $('detailAuthor').onclick = null;
    }
    if ($('detailLanguages')) $('detailLanguages').hidden=true;
    if ($('detailOriginalLanguage')) $('detailOriginalLanguage').hidden = true;
    localized($('detailEpisodesHeading'), '공개 회차');
    if ($('detailCoverImg')) { $('detailCoverImg').removeAttribute('src'); localized($('detailCoverImg'), '', 'alt'); }
    for (const key of ['btnDetailReadFirst','btnStickyRead']) if ($(key)) { $(key).disabled = true; localized($(key), '공개 회차 확인 중'); }
    try {
      const metadata = window.ReaderCatalog.work(id);
      const prepared = prepareDetail(id);
      const work = await metadata;
      if (request !== detailRequest || !prepared.current()) return;
      activeWork = work;
      renderWork(work);
      void syncReading(work,request,prepared.reading);
      window.updateFavoriteButtons?.(work.id); window.updateSubscribeButtons?.(work);
      distribution(work);
      window.GrowthStudio?.referral?.(work.id);
      if((window.WEBNOVELS_CONFIG?.publicSearchEnabled===true||window.WEBNOVELS_CONFIG?.growthServiceEnabled===true)&&['ALL','AGE_15'].includes(work.rating))window.WorkShare?.enable(work.id);
      $('detailTitle')?.setAttribute('tabindex', '-1'); $('detailTitle')?.focus({ preventScroll: true });
      await loadEpisodes(String(id), request, false, prepared.initial);
    } catch (error) {
      if (request !== detailRequest) return;
      activeWork = null;
      resetMeta();
      for (const key of ['btnDetailReadFirst','btnStickyRead']) if ($(key)) { $(key).disabled = true; localized($(key), '공개 회차 없음'); }
      if (error.status === 404) { status($('detailEpisodeList'), '현재 공개된 작품을 찾을 수 없습니다.'); detailStatus('현재 공개된 작품을 찾을 수 없습니다.'); }
      else { failure($('detailEpisodeList'), () => detail(id, false)); detailStatus('작품 정보를 불러오지 못했습니다. 다시 시도할 수 있습니다.'); }
    } finally {
      if (request === detailRequest) { $('view-work-detail')?.setAttribute('aria-busy', 'false'); $('detailEpisodeList')?.setAttribute('aria-busy', 'false'); }
    }
  }
  function search(query = '') {
    configure();
    const request = ++searchRequest; clearTimeout(searchTimer);
    const sort = $('searchSortSelect')?.value || 'latest';
    const type = new URLSearchParams(window.location.search).get('type') || 'ALL';
    status($('searchResults'), '검색 중입니다.');
    searchTimer = setTimeout(async () => {
      try {
        const result = await window.ReaderCatalog.list({ q: query.trim(), type, sort, limit: 8 });
        if (request !== searchRequest) return;
        const el = $('searchResults'); cards(el, result.works, sort === 'popular');
        if (sort === 'popular') el?.append(message('p', () => rankingText(result.ranking), 'text-muted small'));
        el?.append(link('전체 검색 결과 보기', path(new URLSearchParams({ ...(query.trim() ? { q: query.trim() } : {}), type, sort })), 'btn btn-primary'));
      } catch { if (request === searchRequest) failure($('searchResults'), () => search(query)); }
    }, 200);
  }
  function leave(view) {
    if (view !== 'view-work-detail') {
      finder?.dispose(); finder = null;
      ++detailRequest; detailId = null; episodeBusy = false;
      readObserver?.disconnect(); readObserver = null;
      window.ReaderWorkActions?.reset(); window.WorkShare?.reset(); resetMeta();
    }
    if (view !== 'view-discover') ++listRequest;
    if (view !== 'view-home') { ++homeRequest; ++genreRequest; window.GrowthStudio?.leaveHome(); }
  }
  window.addEventListener?.('reader:localechange', () => {
    if (!active()) return;
    const view = window.currentActiveView;
    if (view === 'view-discover') {
      const pendingText = $('discoverQuery')?.value;
      const next = parse(window.location.search);
      if (next.has('cursor')) {
        next.delete('cursor');
        window.history.replaceState(window.history.state, '', path(next));
      }
      void discover(next);
      if (pendingText != null && $('discoverQuery')) $('discoverQuery').value = pendingText;
    }
    if (view === 'view-home') void home();
    if (view === 'view-work-detail' && detailId) {
      const id = detailId, request = ++detailRequest;
      episodeBusy = false; episodeCursor = null;
      $('detailEpisodePager')?.replaceChildren();
      clearReading();
      if (activeWork) renderWork(activeWork);
      const prepared = prepareDetail(id);
      void window.ReaderCatalog.work(id).then(work => {
        if (request !== detailRequest || id !== detailId || !prepared.current()) return;
        activeWork = work; renderWork(work); distribution(work); void syncReading(work,request,prepared.reading);
        window.updateFavoriteButtons?.(id); window.updateSubscribeButtons?.(work);
        return loadEpisodes(id, request, false, prepared.initial);
      }).catch(error => {
        if (request === detailRequest && prepared.current()) {
          if (activeWork && ![403, 404].includes(error?.status)) {
            void syncReading(activeWork,request,prepared.reading);
            void loadEpisodes(id, request, false, prepared.initial);
          }
          else void detail(id, false);
        }
      }).finally(() => {
        if (request === detailRequest) {
          $('view-work-detail')?.setAttribute('aria-busy', 'false');
          $('detailEpisodeList')?.setAttribute('aria-busy', 'false');
        }
      });
    }
    if ($('modalSearch')?.classList.contains('active')) search($('globalSearchInput')?.value || '');
  });
  window.addEventListener?.('pageshow',event=>{if(event.persisted&&detailId&&activeWork){const id=detailId;void window.WorkLanguages?.reader(id,()=>id===detailId);}});
  window.toggleDiscoverExcludeTag = tag => toggleExcludeTag(tag);
  window.setDiscoverWeekday = day => setWeekday(day);
  window.toggleDiscoverNewBooster = () => toggleNewBooster();
  window.ReaderDiscovery = Object.freeze({ episodeRow, renderCatalogHome, active, home, discover, detail, genre, search, filter, toggleTag, toggleExcludeTag, setWeekday, toggleNewBooster, clearReading, leave, parse, values, path,
    reset: () => window.navigateTo('/discover?type=' + (currentQuery.get('type') || 'ALL')), submit: event => { event?.preventDefault(); filter('q', $('discoverQuery')?.value.trim() || ''); } });
})();
