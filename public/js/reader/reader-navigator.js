/* Shared by the public episode list, in-reader dialog and private Following tab. */
(function () {
  'use strict';
  const messages = {
    search: ['Episode number or title','회차 번호 또는 제목','話数またはタイトル','集数或标题','رقم الحلقة أو عنوانها'],
    find: ['Search','검색','検索','搜索','بحث'],
    all: ['All','전체','すべて','全部','الكل'],
    unread: ['Unread','미열람','未読','未读','غير مقروءة'],
    unowned: ['Not purchased','미구매','未購入','未购买','غير مشتراة'],
    filters: ['Episode filters','회차 필터','絞り込み','筛选章节','تصفية الحلقات'],
    last: ['Jump to last read · #{n}','마지막 열람 {n}화로 이동','最後に読んだ第{n}話へ','前往上次阅读的第{n}集','آخر قراءة · الحلقة {n}'],
    episodes: ['Episodes','회차 목록','エピソード一覧','章节目录','الحلقات'],
    current: ['Reading · #{n}','현재 {n}화','現在の第{n}話','正在阅读第{n}集','تقرأ الآن · الحلقة {n}'],
    count: ['{n} results','{n}개 회차','{n}件','共 {n} 集','النتائج {n}'],
    close: ['Close','닫기','閉じる','关闭','إغلاق'],
    reset: ['Reset','초기화','リセット','重置','إعادة ضبط'],
    back: ['Earlier episodes','이전 회차 목록','前のページ','上一页','الحلقات السابقة'],
    more: ['Later episodes','다음 회차 목록','次のページ','下一页','الحلقات التالية'],
    empty: ['No matching episodes.','조건에 맞는 회차가 없습니다.','該当するエピソードはありません。','没有符合条件的章节。','لا توجد حلقات مطابقة.'],
    loading: ['Loading…','불러오는 중…','読み込み中…','加载中…','جارٍ التحميل…'],
    error: ['Couldn’t load the list.','목록을 불러오지 못했습니다.','一覧を取得できませんでした。','列表加载失败。','تعذر تحميل القائمة.'],
    retry: ['Try again','다시 시도','再試行','重试','إعادة المحاولة'],
    books: ['View works','작품 보기','作品を見る','查看作品','عرض الأعمال'],
    collapse: ['Hide works','작품 접기','作品を閉じる','收起作品','إخفاء الأعمال'],
    none: ['No public works available.','현재 볼 수 있는 공개 작품이 없습니다.','閲覧できる公開作品はありません。','暂无可阅读的公开作品。','لا توجد أعمال متاحة للقراءة.'],
    nextBooks: ['More works','작품 더 보기','もっと見る','更多作品','المزيد من الأعمال'],
    novel: ['Web novel','웹소설','ウェブ小説','网络小说','رواية ويب'],
    webtoon: ['Webtoon','웹툰','ウェブトゥーン','网络漫画','ويب تون'],
    finished: ['Completed','완결','完結','完结','مكتمل'],
    ongoing: ['Ongoing','연재 중','連載中','连载中','مستمر']
  };
  const languages = ['en','ko','ja','zh-Hans','ar'];
  const locale = () => window.ReaderI18n?.locale?.() || 'en';
  const t = (key,n) => (messages[key][languages.indexOf(locale())] || messages[key][0])
    .replace('{n}', () => Number(n).toLocaleString(locale()));
  const account = () => window.WebNovelsAuth?.getActor()?.userId;
  const enabled = () => window.WEBNOVELS_CONFIG?.episodeEntitlementsEnabled === true;
  function element(parent, tag, cls, label) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label) el.textContent = label;
    parent.append(el);
    return el;
  }
  function button(parent,label,handler) {
    const el = element(parent,'button','btn btn-outline btn-sm',label);
    el.type = 'button';
    el.onclick = handler;
    return el;
  }
  async function request(path, values) {
    const url = '/api/v2/entitlements/' + path + '?' + new URLSearchParams({...values,locale:locale()});
    if (account()) return window.WebNovelsAuth.api(url);
    const res = await fetch(url,{cache:'no-store'});
    if (!res.ok) throw Error('LIST_UNAVAILABLE');
    return res.json();
  }
  // Every result page is bounded. The server resolves numeric anchors even across publication gaps.
  function finder({id, tools, list, pager, valid, access, current, detailStatus}) {
    const user = account(), language = locale();
    let turn = 0, disposed = false, filter = 'all', query = '';
    const active = () => !disposed && valid() && account() === user && language === locale();
    tools.replaceChildren();
    const form = element(tools,'form','episode-query');
    form.setAttribute('role','search');
    const input = element(form,'input');
    input.type = 'search';
    input.dir = 'auto';
    input.maxLength = 100;
    input.placeholder = t('search');
    input.setAttribute('aria-label',t('search'));
    const find = element(form,'button','btn btn-outline btn-sm',t('find'));
    find.type = 'submit';
    const options = element(tools,'div','episode-options');
    options.setAttribute('role','group');
    options.setAttribute('aria-label',t('filters'));
    const choices = new Map();
    if (user) {
      for (const key of ['all','unread','unowned']) {
        choices.set(key,button(options,t(key),() => {
          filter = key;
          submit();
        }));
      }
    }
    const jump = button(options,'',() => {
      const anchor = current || access?.last;
      if (!anchor) return;
      input.value = query = '';
      filter = 'all';
      void load({anchor},true);
    });
    const reset = button(options,t('reset'),() => {
      filter = 'all';
      input.value = '';
      submit();
      input.focus({preventScroll:true});
    });
    const status = element(tools,'p','episode-result');
    status.setAttribute('role','status');
    function sync() {
      for (const [key,choice] of choices) {
        choice.setAttribute('aria-pressed',String(filter===key));
        if (key==='unowned') choice.hidden = Boolean(access?.author);
      }
      const target = current || access?.last;
      jump.hidden = !target;
      if (target) jump.textContent = t(current ? 'current' : 'last',target);
      reset.hidden = !query && filter==='all';
      options.hidden = !user && !target && reset.hidden;
    }
    function submit() {
      query = input.value.trim();
      void load();
    }
    form.onsubmit = event => { event.preventDefault(); submit(); };
    input.oninput = () => { if (!input.value && query) submit(); };
    function update(snapshot) {
      if (!active()) return;
      access = snapshot;
      sync();
      for (const row of list.children) row.paintAccess?.(access);
    }
    async function load(page={},focus=false) {
      if (!active()) return;
      const ticket = ++turn;
      const live = () => active() && turn===ticket;
      sync();
      list.setAttribute('aria-busy','true');
      list.replaceChildren();
      pager.replaceChildren();
      status.textContent = t('loading');
      try {
        const data = await request('episodes',{workId:id,filter,...(query ? {q:query} : {}),...page});
        if (!live()) return;
        const anchored = !page.anchor || data.episodes[0]?.episode_number===page.anchor;
        const rows = (anchored ? data.episodes : []).map(item => {
          const ep = window.ReaderCatalog.episode(item,language);
          const row = window.ReaderDiscovery.episodeRow(ep,id,access,ep.episodeNumber===data.final);
          if (ep.episodeNumber===current) {
            row.setAttribute('aria-current','page');
            row.onclick = event => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button>0) return;
              event.preventDefault();
              if (live()) closeViewer();
            };
          } else if (current) {
            const navigate = row.onclick;
            row.onclick = event => {
              if (!live()) { event.preventDefault(); return; }
              if (!(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button>0)) closeViewer(false);
              navigate(event);
            };
          }
          return row;
        });
        list.replaceChildren(...rows);
        status.textContent = rows.length ? t('count',data.total) : t('empty');
        if (anchored && data.previous) button(pager,t('back'),() => load({before:data.previous},true));
        if (anchored && data.next) button(pager,t('more'),() => load({after:data.next},true));
        if (!rows.length && reset.hidden && Object.keys(page).length) button(pager,t('reset'),() => load());
        if (!current) {
          detailStatus?.('작품 정보와 공개 회차를 표시했습니다.');
          void window.WorkLanguages?.reader(id,live);
        }
        if (focus) {
          const target = rows[0] || input;
          target.focus({preventScroll:true});
          target.scrollIntoView?.({behavior:'instant',block:'center'});
        }
      } catch {
        if (!live()) return;
        status.textContent = t('error');
        detailStatus?.('공개 회차 목록을 불러오지 못했습니다. 다시 시도할 수 있습니다.');
        button(pager,t('retry'),() => load(page,focus));
      } finally {
        if (live()) list.setAttribute('aria-busy','false');
      }
    }
    return {update, ready:load(current ? {anchor:current} : {}), dispose() {
      disposed = true;
      tools.replaceChildren();
      list.replaceChildren();
      pager.replaceChildren();
    }};
  }

  let dismiss = null;
  function closeViewer(restore=true) { dismiss?.(restore); }
  function open(workId, number, trigger, valid) {
    if (!enabled() || !window.ReaderCatalog?.active() || !window.ReaderDiscovery?.episodeRow) return false;
    const dialog = document.getElementById('readerEpisodeDialog');
    if (!dialog?.showModal) return false;
    closeViewer(false);
    const top = window.scrollY, left = window.scrollX, id = String(workId);
    const user = account();
    const live = () => valid() && user===account() && window.currentActiveView==='view-reader';
    let session;
    dialog.replaceChildren();
    const head = element(dialog,'div','episode-dialog-head');
    const title = element(head,'h2','',t('episodes'));
    title.id = 'episodeDialogHeading';
    const close = button(head,t('close'),() => closeViewer());
    const tools = element(dialog,'div','episode-tools');
    const body = element(dialog,'div','episode-dialog-body');
    const list = element(body,'div','episode-list');
    const pager = element(body,'div','episode-pages');
    function finish(restore) {
      if (dismiss!==finish) return;
      dismiss = null;
      session?.dispose();
      dialog.oncancel = dialog.onclose = null;
      if (dialog.open) dialog.close();
      dialog.replaceChildren();
      if (restore && live()) {
        trigger.focus({preventScroll:true});
        if (window.scrollY!==top || window.scrollX!==left)
          window.scrollTo({top,left,behavior:'instant'});
      }
    }
    dismiss = finish;
    dialog.oncancel = e => { e.preventDefault(); finish(true); };
    dialog.onclose = () => { if (!dialog.open) finish(true); };
    dialog.showModal();
    close.focus({preventScroll:true});
    session = finder({id,tools,list,pager,current:Number(number),valid:() => live() && dismiss===finish});
    void window.ReaderCollection.detail(id).then(snapshot => session.update(snapshot));
    return true;
  }
  window.addEventListener?.('reader:localechange',() => closeViewer());

  function author(container, entry, valid) {
    const section = element(container,'div','following-entry');
    const toggle = element(section,'button','library-author-card following-toggle');
    toggle.type = 'button';
    const name = element(toggle,'bdi','',entry.name);
    name.dir = 'auto';
    const label = element(toggle,'span','following-label',t('books'));
    const panel = element(section,'div','following-books');
    panel.id = 'followingWorks-' + entry.authorId;
    panel.hidden = true;
    toggle.setAttribute('aria-controls',panel.id);
    toggle.setAttribute('aria-expanded','false');
    const user = account(), language = locale();
    let turn = 0;
    const active = () => user===account() && valid() && language===locale() && section.isConnected!==false;
    const list = element(panel,'div','following-grid');
    const status = element(panel,'div','following-status');
    status.setAttribute('role','status');
    const pager = element(panel,'div','episode-pages');
    async function load(before) {
      const ticket = ++turn;
      const live = () => active() && !panel.hidden && turn===ticket;
      status.textContent = t('loading');
      pager.replaceChildren();
      try {
        const result = await request('followed-works',{authorId:entry.authorId,...(before ? {before} : {})});
        if (!live()) return;
        let first;
        for (const work of result.works) {
          const link = element(list,'a','following-work');
          if (!first) first=link;
          link.href = '/works/' + work.id;
          link.onclick = e => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button>0) return;
            e.preventDefault();
            if (active()) window.navigateTo('/works/' + work.id);
          };
          const cover = element(link,'img');
          cover.width = 44;
          cover.height = 66;
          cover.alt = '';
          cover.loading = 'lazy';
          cover.referrerPolicy = 'no-referrer';
          cover.onerror = () => { cover.onerror=null; cover.src='/images/cover-placeholder.png'; };
          cover.src = window.getWorkCover?.(work) || '/images/cover-placeholder.png';
          const info = element(link,'span');
          const translated = work.localization?.locale===language && work.localization.title;
          const title = element(info,'strong','',translated || work.title);
          title.dir = 'auto';
          if (translated) title.lang = language;
          element(info,'small','',t(work.type==='WEBTOON'?'webtoon':'novel')+' · '+t(work.finished?'finished':'ongoing'));
        }
        if (before) first?.focus();
        status.textContent = list.children.length ? '' : t('none');
        if (result.next) button(pager,t('nextBooks'),() => load(result.next));
      } catch {
        if (!live()) return;
        status.textContent = t('error');
        button(pager,t('retry'),() => load(before));
      }
    }
    toggle.onclick = () => {
      if (!active()) return;
      panel.hidden = !panel.hidden;
      label.textContent = t(panel.hidden ? 'books' : 'collapse');
      toggle.setAttribute('aria-expanded',String(!panel.hidden));
      ++turn;
      list.replaceChildren();
      if (!panel.hidden) void load();
    };
    return toggle;
  }
  window.ReaderNavigator = Object.freeze({enabled,finder,open,closeViewer,author});
})();
