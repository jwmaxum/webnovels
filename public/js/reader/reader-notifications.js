/* Stage 43: In-app reader notifications inbox & comment spoiler blur helper. Text/DOM nodes only; zero innerHTML. */
(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  function copyNode(...args) {
    const element = node(...args);
    element.setAttribute?.("data-global-copy","");
    return element;
  }


  const $ = id => document.getElementById(id);
  const copy={
    manage:['Work alerts','작품별 알림 설정','作品別通知','作品通知设置','إعدادات إشعارات الأعمال'],
    more:['Earlier notifications','이전 알림 더 보기','以前の通知','更早的通知','إشعارات أقدم'],
    failed:['Could not update notifications. Try again.','알림을 갱신하지 못했습니다. 다시 시도해 주세요.','通知を更新できませんでした。','无法更新通知。','تعذر تحديث الإشعارات.'],
    inbox:['Notifications','알림','通知','通知','الإشعارات'],
    mark:['Mark all as read','모두 읽음','すべて既読にする','全部标为已读','تحديد الكل كمقروء'],
    empty:['No notifications.','새로운 알림이 없습니다.','通知はありません。','暂无通知。','لا توجد إشعارات.'],
    loading:['Loading…','알림을 불러오는 중입니다...','読み込み中…','加载中…','جارٍ التحميل…'],
    unread:['Unread','읽지 않은 알림','未読','未读','غير مقروء'],
    read:['All caught up.','모든 알림을 확인했습니다.','すべて既読です。','全部已读。','تمت قراءة الكل.'],
    NEW_EPISODE:['New episode','새 회차','新着エピソード','新章节','فصل جديد'],
    NEW_WORK:['New work','작가 신작','新作','作者新作','عمل جديد']
  };
  const locale=()=>window.ReaderI18n?.locale?.()||'en';
  const text=key=>copy[key]?.[['en','ko','ja','zh','ar'].indexOf(locale().split('-')[0])]||copy[key]?.[0]||'Notification';
  function localize(){
    for(const id of ['readerNotificationsLabel','readerNotificationsHeading','btnNotificationsMarkAll']){
      const el=$(id);if(el)el.textContent=text(id==='btnNotificationsMarkAll'?'mark':'inbox');
    }
    const manage=$('notificationsManage');
    if(manage){
      manage.textContent=text('manage');
      manage.hidden=window.WEBNOVELS_CONFIG?.episodeEntitlementsEnabled!==true;
    }
    $('readerNotificationsBell')?.setAttribute('aria-label',text('inbox')+' ('+unreadCount+')');
    $('readerNotificationsPanel')?.setAttribute('aria-label',text('inbox'));
  }
  let generation = 0;
  let bound = false;
  let badgeOwner=null;
  let next=null, only=false, requestId=0;
  let items = [];
  let unreadCount = 0;
  let lastSpoilerIds = new Set();

  const active = () => window.WEBNOVELS_CONFIG?.readerExperienceV2Enabled === true;
  const hasActor = () => Boolean(window.WebNovelsAuth?.getActor?.());

  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = String(text);
    if (cls) el.className = cls;
    return el;
  }

  function formatTime(value) {
    const ms = Date.parse(value || '');
    if (!Number.isFinite(ms)) return '';
    try {
      return new Date(ms).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function safePath(item) {
    const pattern=item.kind==='NEW_WORK'?/^\/works\/[1-9]\d{0,18}$/:/^\/read\/[1-9]\d{0,18}\/[1-9]\d*$/;
    return typeof item.linkPath==='string' && pattern.test(item.linkPath) ? item.linkPath : '/';
  }

  function setStatus(text) {
    const el = $('readerNotificationsStatus');
    if (el) el.textContent = text || '';
  }

  function renderBadge() {
    localize();
    const badge = $('readerNotificationsUnread');
    if (!badge) return;
    if (unreadCount > 0) {
      badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
      badge.hidden = false;
    } else {
      badge.textContent = '0';
      badge.hidden = true;
    }
  }

  function renderList() {
    const more=$('notificationsMore'),filter=$('notificationsFilter');
    if(more){more.hidden=!next;more.textContent=text('more');more.disabled=false;}
    if(filter){filter.textContent=text('unread');filter.setAttribute('aria-pressed',String(only));}
    const list = $('readerNotificationsList');
    if (!list) return;
    renderBadge();
    if (!items.length) {
      list.replaceChildren(node('p', text('empty'), 'text-muted small'));
      return;
    }

    const fragment = [];
    for (const item of items) {
      const card = node('article', null, 'notification-item' + (item.isRead ? ' is-read' : ' is-unread'));
      card.dataset.notificationId = String(item.id);

      const meta = node('div', null, 'notification-meta');
      meta.append(
        node('span', text(item.kind)+(item.isRead?'':' · '+text('unread')), 'notification-kind-badge'),
        node('span', formatTime(item.createdAt), 'text-muted small')
      );

      const btn = node('button', null, 'notification-link-btn');
      btn.type = 'button';
      const titleEl = node('strong', item.title || '', 'notification-title');
      btn.append(titleEl);
      if (item.body) {
        btn.append(node('p', item.body, 'notification-body small text-muted'));
      }
      btn.addEventListener('click', () => {
        void openNotification(item);
      });

      card.append(meta, btn);
      fragment.push(card);
    }
    list.replaceChildren(...fragment);
  }

  async function openNotification(item) {
    if (!item) return;
    const epoch=generation;
    if (!item.isRead && item.id) {
      try {
        await markRead(item.id);
      } catch {
        setStatus(text('failed'));return;
      }
    }
    if(epoch!==generation||!hasActor())return;
    const target = safePath(item);
    if (typeof window.navigateTo === 'function') {
      window.navigateTo(target);
    }
  }

  function bindControls() {
    if (bound) return;
    bound = true;
    $('notificationsManage')?.addEventListener('click',()=>window.ReaderCollection?.showAlerts?.());
    $('notificationsFilter')?.addEventListener('click',()=>load({unreadOnly:!only}).catch(()=>{}));
    $('notificationsMore')?.addEventListener('click',()=>load({before:next}).catch(()=>{}));
    $('readerNotificationsBell')?.addEventListener('click', () => {
      void togglePanel();
    });
    $('btnNotificationsMarkAll')?.addEventListener('click', () => {
      void markAllRead().catch(()=>setStatus(text('failed')));
    });
  }

  function syncVisibility() {
    localize();
    bindControls();
    const bell = $('readerNotificationsBell');
    const panel = $('readerNotificationsPanel');
    const visible = active() && hasActor();
    if (bell) {
      bell.hidden = !visible;
    }
    if(panel)panel.hidden=!visible;
    const user=visible?window.WebNovelsAuth.getActor()?.userId:null;
    if(user&&badgeOwner!==user){
      badgeOwner=user;
      void load().catch(()=>{if(badgeOwner===user)badgeOwner=null;});
    }
    if(!visible)badgeOwner=null;
    return visible;
  }

  async function load({ unreadOnly = only, limit = 5, before = null } = {}) {
    if (!active() || !hasActor()) {
      syncVisibility();
      return { notifications: [], unreadCount: 0 };
    }
    const epoch = generation;
    const seq=++requestId;
    if($('notificationsMore'))$('notificationsMore').disabled=true;
    setStatus(text('loading'));
    try {
      const qs = new URLSearchParams({ limit: String(limit) });
      if(before)qs.set('before',before);
      if (unreadOnly) qs.set('unreadOnly', 'true');
      const data = await window.WebNovelsAuth.api('/api/v2/reader/notifications?' + qs.toString());
      if (epoch !== generation || seq!==requestId) return { notifications: items, unreadCount };
      only=unreadOnly;
      const previous=before?items.length:0;
      next=data?.next||null;
      const releases=(Array.isArray(data?.notifications)?data.notifications:[])
        .filter(item=>!item?.restored && ['NEW_WORK','NEW_EPISODE'].includes(item?.kind));
      items=(before?items:[]).concat(releases);
      unreadCount = Number.isFinite(Number(data?.unreadCount)) ? Number(data.unreadCount) : 0;
      setStatus(unreadCount>0?text('unread')+' '+unreadCount:text('read'));
      renderList();
      if(before)$('readerNotificationsList')?.children[previous]?.querySelector?.('button')?.focus();
      return { notifications: items, unreadCount };
    } catch (err) {
      if (epoch !== generation || seq!==requestId) return { notifications: items, unreadCount };
      renderList();setStatus(text('failed'));
      throw err;
    }
  }

  async function markRead(id) {
    if (!active() || !hasActor() || !id) return null;
    const epoch = generation;
    const data = await window.WebNovelsAuth.api('/api/v2/reader/notifications', {
      method: 'POST',
      body: JSON.stringify({ action: 'mark-read', id: String(id) })
    });
    if (epoch !== generation) return null;
    requestId++;
    items = items.map(it => (String(it.id) === String(id) ? { ...it, isRead: true } : it)).filter(it=>!only||!it.isRead);
    if (Number.isFinite(Number(data?.unreadCount))) unreadCount = Number(data.unreadCount);
    setStatus(unreadCount>0?text('unread')+' '+unreadCount:text('read'));
    renderList();
    return data;
  }

  async function markAllRead() {
    if (!active() || !hasActor()) return null;
    const epoch = generation;
    const data = await window.WebNovelsAuth.api('/api/v2/reader/notifications', {
      method: 'POST',
      body: JSON.stringify({ action: 'mark-all-read' })
    });
    if (epoch !== generation) return null;
    requestId++;if(only)next=null;
    items = only?[]:items.map(it => ({ ...it, isRead: true }));
    unreadCount = 0;
    setStatus(text('read'));
    renderList();
    return data;
  }

  function closePanel() {
    // Compatibility for callers that used to dismiss the header drawer.
    $('readerNotificationsPanel')?.blur?.();
  }

  async function togglePanel() {
    if(!syncVisibility())return false;
    await window.navigateTo?.('/library');
    // The inbox lives inside Continue reading. Reveal it before moving focus.
    if (window.currentActiveView && window.currentActiveView !== 'view-mypage') return false;
    window.selectReaderLibraryTab?.('continue');
    const panel=$('readerNotificationsPanel');
    panel?.focus?.({preventScroll:true});
    panel?.scrollIntoView?.({block:'start'});
    await load({unreadOnly:false}).catch(()=>{});
    return true;
  }

  async function loadSpoilers(episodeId) {
    if (!active() || !episodeId) return [];
    const qs = new URLSearchParams({ episodeId: String(episodeId) });
    const path = '/api/v2/reader/comments/spoilers?' + qs.toString();
    const data = hasActor()
      ? await window.WebNovelsAuth.api(path)
      : await fetch(path, { credentials: 'omit', cache: 'no-store' }).then(async res => {
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw Object.assign(new Error(body.error || 'SPOILERS_UNAVAILABLE'), { status: res.status, code: body.error });
          return body;
        });
    const ids = Array.isArray(data?.spoilerCommentIds) ? data.spoilerCommentIds.map(String) : [];
    lastSpoilerIds = new Set(ids);
    applySpoilerBlur($('readerCommentsList'), ids);
    return ids;
  }

  async function setSpoiler(commentId, isSpoiler) {
    if (!active() || !hasActor()) {
      throw Object.assign(new Error('AUTH_REQUIRED'), { code: 'AUTH_REQUIRED', status: 401 });
    }
    const res = await window.WebNovelsAuth.api('/api/v2/reader/comments/spoilers', {
      method: 'POST',
      body: JSON.stringify({ commentId: String(commentId), isSpoiler: Boolean(isSpoiler) })
    });
    if (res?.isSpoiler) lastSpoilerIds.add(String(commentId));
    else lastSpoilerIds.delete(String(commentId));
    applySpoilerBlur($('readerCommentsList'), [...lastSpoilerIds]);
    return res;
  }

  function applySpoilerBlur(container, spoilerIds) {
    const target = container || $('readerCommentsList');
    if (!target) return 0;
    const idSet = spoilerIds instanceof Set ? spoilerIds : new Set((spoilerIds || []).map(String));
    const cards = target.querySelectorAll ? target.querySelectorAll('[data-comment-id]') : [];
    let count = 0;

    for (const card of cards) {
      const cid = String(card.dataset?.commentId || '');
      const flagged = idSet.has(cid) || card.dataset?.spoiler === 'true';
      const bodyEl = card.querySelector?.('[data-comment-body]') || card.querySelector?.('.comment-body');
      const existingBtn = card.querySelector?.('.spoiler-gate-btn');

      if (!flagged) {
        card.classList?.remove('is-spoiler-comment');
        bodyEl?.classList?.remove('spoiler-blurred');
        existingBtn?.remove?.();
        continue;
      }

      count++;
      card.classList?.add('is-spoiler-comment');
      if (bodyEl && !existingBtn) {
        bodyEl.classList?.add('spoiler-blurred');
        const toggleBtn = copyNode('button', '스포일러가 포함된 댓글입니다. 클릭하여 보기', 'btn btn-outline btn-xs spoiler-gate-btn');
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('aria-expanded', 'false');
        toggleBtn.addEventListener('click', () => {
          const revealed = bodyEl.classList.toggle('spoiler-blurred') === false;
          toggleBtn.setAttribute('aria-expanded', String(revealed));
          toggleBtn.textContent = revealed ? interfaceCopy('스포일러 다시 가리기') : interfaceCopy('스포일러가 포함된 댓글입니다. 클릭하여 보기');
        });
        if (typeof bodyEl.before === 'function') bodyEl.before(toggleBtn);
        else card.append(toggleBtn);
      }
    }
    return count;
  }

  function reset() {
    generation++;next=null;only=false;badgeOwner=null;
    items = [];
    unreadCount = 0;
    lastSpoilerIds = new Set();
    renderList();
    $('readerNotificationsList')?.replaceChildren();
    setStatus('');
    syncVisibility();
  }

  window.addEventListener?.('reader:localechange',()=>{
    localize();
    if(active()&&hasActor())void load().catch(()=>{});
  });
  window.addEventListener?.('focus',()=>{
    if(active()&&hasActor()&&(!next||items.length<=5))void load().catch(()=>{});
  });
  window.ReaderNotifications = Object.freeze({
    active,
    syncVisibility,
    togglePanel,
    closePanel,
    load,
    markRead,
    markAllRead,
    loadSpoilers,
    setSpoiler,
    applySpoilerBlur,
    reset
  });
})();
