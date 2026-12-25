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
    profile: ['Author profile','작가 프로필','作家プロフィール','作者主页','الملف الشخصي للكاتب'],
    viewProfile: ['View profile','프로필 보기','プロフィールを見る','查看主页','عرض الملف الشخصي'],
    works: ['Works','작품','作品','作品','الأعمال'],
    new: ['New','신작','新作','新作','جديد'],
    paused: ['On hiatus','휴재','休載中','暂停更新','متوقف مؤقتًا'],
    newHelp: ['First published in the last 30 days.','최근 30일 이내 처음 공개된 작품입니다.','過去30日以内に公開された新作です。','过去30天内首次发布的作品。','الأعمال المنشورة لأول مرة خلال آخر 30 يومًا.'],
    published: ['Episodes · {n}','공개 {n}화','全{n}話','已发布 {n} 集','الحلقات · {n}'],
    debuts: ['New works · {n}','신작 {n}편','新作 {n}件','新作 {n} 部','أعمال جديدة · {n}'],
    newUpdates: ['New unread episodes · {n}','미열람 신규 회차 {n}개','未読の新着 {n}話','未读新章节 {n} 集','حلقات جديدة لم تُقرأ · {n}'],
    startUpdate: ['Open #{n}','{n}화 보기','第{n}話を読む','阅读第{n}集','افتح الحلقة {n}'],
    newForYou: ['New since you followed','구독 후 신작','フォロー後の新作','关注后的新作','جديد منذ المتابعة'],
    follow: ['Follow author','작가 구독','フォローする','关注作者','متابعة الكاتب'],
    following: ['Following','구독 중','フォロー中','已关注','تتابع هذا الكاتب'],
    unfollow: ['Unfollow author','구독 취소','フォローを解除','取消关注','إلغاء المتابعة'],
    signIn: ['Sign in to follow','로그인하고 구독하기','ログインしてフォロー','登录后关注','سجّل الدخول للمتابعة'],
    saved: ['You’re following this author.','작가를 구독했습니다.','フォローしました。','已关注该作者。','تمت متابعة الكاتب.'],
    removed: ['You unfollowed this author.','구독을 취소했습니다.','フォローを解除しました。','已取消关注。','تم إلغاء المتابعة.'],
    failed: ['Couldn’t confirm your follow status. Refresh to check.','구독 상태를 확인하지 못했습니다. 새로고침해 주세요.','フォロー状態を確認できません。再読み込みしてください。','无法确认关注状态，请刷新。','تعذّر تأكيد حالة المتابعة. أعد تحميل الصفحة.'],
    missing: ['No public profile available.','현재 볼 수 있는 공개 프로필이 없습니다.','現在表示できるプロフィールはありません。','暂无可查看的公开主页。','الملف الشخصي غير متاح.'],
    browse: ['Browse works','작품 탐색','作品を探す','浏览作品','تصفح الأعمال'],
    noMatches: ['No works in this category.','이 분류에 해당하는 작품이 없습니다.','この分類の作品はありません。','该分类暂无作品。','لا توجد أعمال في هذه الفئة.'],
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
    if (!res.ok) throw Object.assign(Error('LIST_UNAVAILABLE'),{status:res.status});
    return res.json();
  }
  // Every result page is bounded. The server resolves numeric anchors even across publication gaps.
  function firstPage(id) {
    const user = account(), language = locale();
    // Settle failures immediately, including when the work request fails or navigation changes.
    const result = request('episodes',{workId:id,filter:'all'}).then(data=>({data}),error=>({error}));
    return async () => {
      const page = await result;
      if (user !== account() || language !== locale()) throw Error('CONTEXT_CHANGED');
      if (page.error) throw page.error;
      return page.data;
    };
  }
  function finder({id, tools, list, pager, valid, access, current, detailStatus, initial}) {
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
        const data = ticket===1 && !current && initial ? await initial()
          : await request('episodes',{workId:id,filter,...(query ? {q:query} : {}),...page});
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

  const authorUrl = (id,filter) => '/authors/' + id + (filter && filter!=='all' ? '?filter='+filter : '');
  function routeLink(parent,cls,path,text,active) {
    const link = element(parent,'a',cls,text);
    link.href = path;
    link.onclick = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button>0) return;
      e.preventDefault();
      if (active()) window.navigateTo(path);
    };
    return link;
  }

  // Use one scoped summary when the Following tab becomes active, even after filtering by name.
  let showUpdates;
  function followingBadges(valid,count) {
    const user=account(), language=locale(), rows=new Map();
    let pending=false, totals;
    const active=()=>valid() && user===account() && language===locale() && showUpdates===load;
    function paint(id,node) {
      node.replaceChildren();
      const data=totals?.get(String(id));
      if (data?.debuts) element(node,'span','author-debut',t('debuts',data.debuts));
      if (data?.unread) element(node,'span','author-update',t('newUpdates',data.unread));
    }
    async function load() {
      if (pending || totals || !active() || !user || !count || !enabled()) return;
      pending=true;
      try {
        const data=await window.WebNovelsAuth.api('/api/v2/entitlements/following-updates');
        if (!active()) return;
        totals=new Map(data.updates.map(item=>[item.authorId,item]));
        for (const [id,node] of rows) paint(id,node);
      } catch { /* The author list and per-author catalog remain usable. */ globalThis.window?.recordUiFallback?.('author-updates'); }
      finally { pending=false; }
    }
    showUpdates=load;
    if (document.getElementById('libraryTab-authors')?.classList.contains('active')) void load();
    return (id,node) => { rows.set(String(id),node);paint(id,node); };
  }

  function workCard(list,work,active,full=false) {
    const card=element(list,'article','author-book');
    const link=routeLink(card,'following-work','/works/'+work.id,'',active);
    const cover=element(link,'img');
    cover.width=full?80:44;
    cover.height=full?120:66;
    cover.alt='';
    cover.loading='lazy';
    cover.referrerPolicy='no-referrer';
    cover.onerror=()=>{cover.onerror=null;cover.src='/images/cover-placeholder.png';};
    cover.src=window.getWorkCover?.(work) || '/images/cover-placeholder.png';
    const info=element(link,'span');
    const translated=work.localization?.locale===locale() && work.localization.title;
    const title=element(info,'strong','',translated || work.title);
    title.dir='auto';
    if (translated) title.lang=locale();
    element(info,'small','',t(work.type==='WEBTOON'?'webtoon':'novel')+' · '+t(work.finished?'finished':work.paused?'paused':'ongoing'));
    if (work.episodes) element(info,'small','',t('published',work.episodes));
    if (work.debut || (full && work.fresh))
      element(info,'span','author-debut',t(work.debut?'newForYou':'new'));
    if (work.unread && work.firstUnread) {
      const action=routeLink(card,'author-episode','/read/'+work.id+'/'+work.firstUnread,'',active);
      element(action,'span','',t('newUpdates',work.unread));
      element(action,'strong','',t('startUpdate',work.firstUnread));
      action.setAttribute('aria-label',action.textContent+' · '+title.textContent);
    }
    return link;
  }

  function author(container, entry, valid, badges) {
    const section = element(container,'div','following-entry');
    const toggle = element(section,'button','library-author-card following-toggle');
    toggle.type = 'button';
    const name = element(toggle,'bdi','',entry.name);
    name.dir = 'auto';
    const signals=element(toggle,'span','author-signals');
    badges?.(entry.authorId,signals);
    const label = element(toggle,'span','following-label',t('books'));
    const user = account(), language = locale();
    let turn = 0;
    const active = () => user===account() && valid() && language===locale() && section.isConnected!==false;
    routeLink(section,'following-profile',authorUrl(entry.authorId),t('viewProfile'),active)
      .setAttribute('aria-label',t('viewProfile')+' · '+entry.name);
    const panel = element(section,'div','following-books');
    panel.id = 'followingWorks-' + entry.authorId;
    panel.hidden = true;
    toggle.setAttribute('aria-controls',panel.id);
    toggle.setAttribute('aria-expanded','false');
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
        const result = await request('author-profile',{authorId:entry.authorId,scope:'following',...(before ? {before} : {})});
        if (!live()) return;
        const links=result.works.map(work=>workCard(list,work,active));
        if (before) links[0]?.focus();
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

  let profileTurn=0, currentProfile=null;
  function leaveProfile() {
    if (!currentProfile) return;
    ++profileTurn;
    currentProfile=null;
    document.getElementById('authorCatalog')?.replaceChildren();
  }
  function profile(id, requested, feedback='') {
    const root=document.getElementById('authorCatalog');
    if (!root) return;
    const user=account(), language=locale(), turn=++profileTurn;
    const filters=['all','new','ongoing','completed'];
    const filter=filters.includes(requested)?requested:'all';
    currentProfile={id,filter};
    const live=()=>turn===profileTurn && user===account() && language===locale() &&
      window.currentActiveView==='view-author-profile';
    root.replaceChildren();
    const header=element(root,'header','author-heading');
    const title=element(header,'h1','',t('profile'));
    title.id='publicAuthorName';
    title.dir='auto';
    title.tabIndex=-1;
    const tabs=element(root,'nav','author-categories');
    tabs.setAttribute('aria-label',t('works'));
    const hint=element(root,'p','author-hint');
    const grid=element(root,'div','author-catalog-grid');
    const status=element(root,'p','author-status');
    status.setAttribute('role','status');
    const pager=element(root,'div','episode-pages');
    let saving=false;
    function overview(data) {
      const identity=element(header,'div','author-identity');
      const initial=element(identity,'span','author-initial',Array.from(data.name.trim())[0]);
      initial.setAttribute('aria-hidden','true');
      const info=element(identity,'div','author-name');
      element(info,'small','',t('profile'));
      title.textContent=data.name;
      info.append(title);
      if (data.bio.trim()) {
        const bio=element(header,'p','author-bio',data.bio);
        bio.dir='auto';
      }
      const notice=element(header,'p','author-status',feedback);
      notice.setAttribute('role','status');
      if (!user) {
        button(identity,t('signIn'),()=>{
          if (!live()) return;
          document.getElementById('authTab-login')?.click();
          window.openModal?.('modalAuth');
        });
      } else if (typeof data.following==='boolean' && window.ReaderHub?.active()) {
        const follow=button(identity,t(data.following?'unfollow':'follow'),async()=>{
          if (saving || !live()) return;
          saving=true;
          follow.disabled=true;
          const desired=!data.following;
          try {
            const receipt=await window.ReaderHub.change('subscribe',{workId:data.followWorkId},{enabled:desired});
            if (!live()) return;
            if (receipt?.enabled!==desired) throw Error('UNCONFIRMED');
            await profile(id,filter,t(desired?'saved':'removed'));
          } catch {
            if (!live()) return;
            notice.textContent=t('failed');
            button(notice,t('retry'),()=>{if(live()) void profile(id,filter);});
          }
        });
        follow.classList.add('author-follow');
        follow.dataset.following=String(data.following);
        if (feedback) follow.focus({preventScroll:true});
      }
      for (const key of filters) {
        const link=routeLink(tabs,'author-category',authorUrl(id,key),t(key==='completed'?'finished':key),live);
        element(link,'span','',data.counts[key].toLocaleString(language));
        if (filter===key) link.setAttribute('aria-current','page');
      }
      if (filter==='new') hint.textContent=t('newHelp');
      if (!feedback) title.focus({preventScroll:true});
    }
    let busy=false;
    async function load(before) {
      if (!live() || busy) return;
      busy=true;
      pager.replaceChildren();
      grid.setAttribute('aria-busy','true');
      status.textContent=t('loading');
      try {
        const data=await request('author-profile',{authorId:id,filter,...(before?{before}:{})});
        if (!live()) return;
        if (!before) overview(data);
        const links=data.works.map(work=>workCard(grid,work,live,true));
        if (before) links[0]?.focus();
        status.textContent=grid.children.length?'':t('noMatches');
        if (data.next) button(pager,t('nextBooks'),()=>load(data.next));
      } catch(error) {
        if (!live()) return;
        if (error?.status===404) {
          header.replaceChildren(title);title.textContent=t('missing');
          grid.replaceChildren();tabs.replaceChildren();hint.textContent=status.textContent='';
          routeLink(pager,'btn btn-outline','/discover',t('browse'),live);
        } else {
          status.textContent=t('error');
          button(pager,t('retry'),()=>before ? load(before) : profile(id,filter));
        }
      } finally {
        busy=false;
        if (live()) grid.setAttribute('aria-busy','false');
      }
    }
    return load();
  }
  window.addEventListener?.('reader:localechange',()=>{
    if (currentProfile) void profile(currentProfile.id,currentProfile.filter);
  });
  window.ReaderNavigator = Object.freeze({
    enabled,finder,firstPage,open,closeViewer,author,profile,leaveProfile,followingBadges,
    showFollowing:()=>showUpdates?.(), resetAuthors:()=>{showUpdates=null;leaveProfile();}
  });
})();
