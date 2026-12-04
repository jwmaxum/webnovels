/* Stage 43: In-app reader notifications inbox & comment spoiler blur helper. Text/DOM nodes only; zero innerHTML. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const SAFE_PATH_RE = /^\/(?!\/)[A-Za-z0-9/_?=&%-]*$/;
  const KIND_LABEL = {
    NEW_EPISODE: '새 회차',
    COMMENT_REPLY: '댓글 답글',
    SYSTEM: '시스템'
  };

  const copy={
    inbox:['Notifications','알림','通知','通知','الإشعارات'],
    mark:['Mark all as read','모두 읽음','すべて既読にする','全部标为已读','تحديد الكل كمقروء'],
    empty:['No notifications.','새로운 알림이 없습니다.','通知はありません。','暂无通知。','لا توجد إشعارات.'],
    loading:['Loading…','알림을 불러오는 중입니다...','読み込み中…','加载中…','جارٍ التحميل…'],
    unread:['Unread','읽지 않은 알림','未読','未读','غير مقروء'],
    read:['All caught up.','모든 알림을 확인했습니다.','すべて既読です。','全部已读。','تمت قراءة الكل.'],
    NEW_EPISODE:['New episode','새 회차','新着エピソード','新章节','فصل جديد'],
    COMMENT_REPLY:['Reply','댓글 답글','返信','回复','رد'],
    SYSTEM:['System','시스템','システム','系统','النظام']
  };
  const locale=()=>window.ReaderI18n?.locale?.()||'en';
  const text=key=>copy[key]?.[['en','ko','ja','zh','ar'].indexOf(locale().split('-')[0])]||copy[key]?.[0]||KIND_LABEL[key]||'Notification';
  function localize(){
    for(const id of ['readerNotificationsLabel','readerNotificationsHeading','btnNotificationsMarkAll']){
      const el=$(id);if(el)el.textContent=text(id==='btnNotificationsMarkAll'?'mark':'inbox');
    }
    $('readerNotificationsBell')?.setAttribute('aria-label',text('inbox')+' ('+unreadCount+')');
    $('readerNotificationsPanel')?.setAttribute('aria-label',text('inbox'));
  }
  let generation = 0;
  let bound = false;
  let badgeOwner=null;
  let panelOpen = false;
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

  function safePath(path) {
    return typeof path === 'string' && SAFE_PATH_RE.test(path) ? path : '/';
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
        node('span', text(item.kind), 'notification-kind-badge'),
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
    if (!item.isRead && item.id) {
      try {
        await markRead(item.id);
      } catch {
        // Ignore mark-read error on navigation; user can retry in drawer.
      }
    }
    closePanel();
    const target = safePath(item.linkPath);
    if (typeof window.navigateTo === 'function') {
      window.navigateTo(target);
    }
  }

  function bindControls() {
    if (bound) return;
    bound = true;
    $('readerNotificationsBell')?.addEventListener('click', () => {
      void togglePanel();
    });
    $('btnNotificationsMarkAll')?.addEventListener('click', () => {
      void markAllRead();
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
      bell.setAttribute('aria-expanded', visible && panelOpen ? 'true' : 'false');
    }
    const user=visible?window.WebNovelsAuth.getActor()?.userId:null;
    if(user&&badgeOwner!==user){
      badgeOwner=user;
      void load().catch(()=>{if(badgeOwner===user)badgeOwner=null;});
    }
    if(!visible)badgeOwner=null;
    if (!visible) {
      panelOpen = false;
      if (panel) panel.hidden = true;
    }
    return visible;
  }

  async function load({ unreadOnly = false, limit = 20 } = {}) {
    if (!active() || !hasActor()) {
      syncVisibility();
      return { notifications: [], unreadCount: 0 };
    }
    const epoch = generation;
    setStatus(text('loading'));
    try {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (unreadOnly) qs.set('unreadOnly', 'true');
      const data = await window.WebNovelsAuth.api('/api/v2/reader/notifications?' + qs.toString());
      if (epoch !== generation) return { notifications: items, unreadCount };
      items = Array.isArray(data?.notifications) ? data.notifications : [];
      unreadCount = Number.isFinite(Number(data?.unreadCount)) ? Number(data.unreadCount) : 0;
      setStatus(unreadCount>0?text('unread')+' '+unreadCount:text('read'));
      renderList();
      return { notifications: items, unreadCount };
    } catch (err) {
      if (epoch !== generation) return { notifications: items, unreadCount };
      setStatus(window.WebNovelsAuth?.message?.(err) || '알림을 불러오지 못했습니다.');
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
    items = items.map(it => (String(it.id) === String(id) ? { ...it, isRead: true } : it));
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
    items = items.map(it => ({ ...it, isRead: true }));
    unreadCount = 0;
    setStatus(text('read'));
    renderList();
    return data;
  }

  function closePanel() {
    panelOpen = false;
    const panel = $('readerNotificationsPanel');
    const bell = $('readerNotificationsBell');
    if (panel) panel.hidden = true;
    if (bell) bell.setAttribute('aria-expanded', 'false');
  }

  async function togglePanel() {
    if (!syncVisibility()) return false;
    panelOpen = !panelOpen;
    const panel = $('readerNotificationsPanel');
    const bell = $('readerNotificationsBell');
    if (panel) panel.hidden = !panelOpen;
    if (bell) bell.setAttribute('aria-expanded', String(panelOpen));
    if (panelOpen) {
      await load().catch(() => {});
    }
    return panelOpen;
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
        const toggleBtn = node('button', '스포일러가 포함된 댓글입니다. 클릭하여 보기', 'btn btn-outline btn-xs spoiler-gate-btn');
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('aria-expanded', 'false');
        toggleBtn.addEventListener('click', () => {
          const revealed = bodyEl.classList.toggle('spoiler-blurred') === false;
          toggleBtn.setAttribute('aria-expanded', String(revealed));
          toggleBtn.textContent = revealed ? '스포일러 다시 가리기' : '스포일러가 포함된 댓글입니다. 클릭하여 보기';
        });
        if (typeof bodyEl.before === 'function') bodyEl.before(toggleBtn);
        else card.append(toggleBtn);
      }
    }
    return count;
  }

  function reset() {
    generation++;
    items = [];
    unreadCount = 0;
    lastSpoilerIds = new Set();
    closePanel();
    renderBadge();
    $('readerNotificationsList')?.replaceChildren();
    setStatus('');
    syncVisibility();
  }

  window.addEventListener?.('reader:localechange',()=>{
    localize();
    if(active()&&hasActor())void load().catch(()=>{});
  });
  window.addEventListener?.('focus',()=>{
    if(active()&&hasActor()&&!panelOpen)void load().catch(()=>{});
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
