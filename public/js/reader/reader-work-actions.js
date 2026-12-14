// Detail controls reflect the signed-in reader's confirmed server activity.
(function () {
  'use strict';

  let detail = null;
  let pendingLogin = null;
  const actions = {
    favorite: {
      controls: ['btnDetailFavorite', 'btnStickyHeart'], off: '관심등록', on: '관심등록 완료', remove: 'static.removeFavorite',
      added: '관심 작품에 등록했습니다.', removed: '관심 작품에서 해제했습니다.', error: '관심 작품 변경에 실패했습니다. 다시 로그인하거나 재시도해주세요.'
    },
    subscribe: {
      controls: ['btnDetailSubscribe'], off: '작가 구독', on: '작가 구독중', remove: 'static.unfollowAuthor',
      added: '작가를 구독했습니다.', removed: '구독을 취소했습니다.', error: '구독 변경에 실패했습니다. 다시 시도해주세요.'
    }
  };
  const english = {
    '관심등록': 'Add to favorites', '관심등록 완료': 'In favorites', '작가 구독': 'Follow author', '작가 구독중': 'Following author',
    'static.removeFavorite': 'Remove from favorites', 'static.unfollowAuthor': 'Unfollow author',
    'static.retryWorkActions': 'Check saved status again',
    'static.loginToFavoriteWork': 'Sign in to add this work to your favorites.',
    'static.loginToFollowAuthor': 'Sign in to follow the author of this work.'
  };
  const t = key => window.ReaderI18n?.t(key) ?? english[key] ?? key;
  const actor = () => window.WebNovelsAuth?.getActor();
  const readerId = () => actor()?.reader ? actor().userId : null;
  const toast = message => window.showToast?.(window.GlobalUI?.literal?.(message) ?? message);

  function isCurrent(state) {
    return detail === state && state.userId === readerId() && window.currentActiveView === 'view-work-detail' &&
      typeof activeWork !== 'undefined' && String(activeWork?.id) === state.workId;
  }

  function clearSavedNotice() {
    const notice = document.getElementById('detailSavedNotice');
    if (!notice || notice.hidden) return;
    notice.hidden = true;
    const link = document.getElementById('detailSavedLink');
    link.removeAttribute('href');
    link.onclick = null;
    document.getElementById('detailSavedDismiss').onclick = null;
    const message = document.getElementById('detailSavedMessage');
    message.removeAttribute('data-i18n');
    message.textContent = '';
  }

  function showSavedNotice(state, action) {
    const notice = document.getElementById('detailSavedNotice');
    const favorite = action === 'favorite';
    const id = favorite ? state.workId : state.authorId;
    if (!notice || !/^[1-9]\d{0,18}$/.test(id)) {
      toast(actions[action].added);
      return;
    }
    const link = document.getElementById('detailSavedLink');
    link.setAttribute('href', favorite ? '/library/favorites?work=' + id : '/library/authors?author=' + id);
    link.onclick = event => {
      if (!isCurrent(state) || !state.saved?.[action]) {
        event.preventDefault();
        clearSavedNotice();
        return;
      }
      return window.handleReaderRouteClick?.(event);
    };
    document.getElementById('detailSavedDismiss').onclick = () => {
      clearSavedNotice();
      document.getElementById(actions[action].controls[0])?.focus?.({preventScroll: true});
    };
    notice.hidden = false;
    const message = document.getElementById('detailSavedMessage');
    if (window.ReaderI18n) window.ReaderI18n.text(message, actions[action].added);
    else message.textContent = favorite ? 'Added to favorites.' : 'Following author.';
  }

  function paint(action, selected, {busy = false, disabled = false, unknown = false} = {}) {
    const config = actions[action];
    const label = t(selected ? config.on : config.off);
    const hint = unknown ? t('static.retryWorkActions') : selected ? t(config.remove) : label;
    for (const id of config.controls) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.disabled = disabled || busy;
      button.title = unknown ? hint : label;
      button.setAttribute('aria-busy', String(busy));
      if (unknown) button.removeAttribute('aria-pressed');
      else button.setAttribute('aria-pressed', String(selected));

      const icon = document.createElement('i');
      icon.setAttribute('aria-hidden', 'true');
      icon.setAttribute('data-lucide', action === 'favorite' ? 'heart' : selected ? 'user-check' : 'user-plus');
      button.replaceChildren(icon);
      if (id === 'btnStickyHeart') button.setAttribute('aria-label', hint);
      else {
        const caption = document.createElement('span');
        caption.className = 'reader-action-label';
        caption.textContent = unknown ? (busy ? label : label + ' · ' + hint) : hint;
        button.append(caption);
      }
      window.lucide?.createIcons?.({root: button});
    }
  }

  function render(state) {
    for (const action of Object.keys(actions)) {
      const uncertainWrite = !state?.busy && state?.retry?.action === action;
      paint(action, state?.saved?.[action] === true, {
        busy: state?.busy === true,
        unknown: !!state?.userId && (!state.saved || uncertainWrite),
        disabled: !state || (action === 'subscribe' && !state.authorId)
      });
    }
  }

  function flags(state, activity) {
    if (!Array.isArray(activity?.favorites) || !Array.isArray(activity?.subscriptions)) throw Error('ACTIVITY_UNAVAILABLE');
    return {
      favorite: activity.favorites.some(id => String(id) === state.workId),
      subscribe: activity.subscriptions.some(row => String(row.authorId) === state.authorId)
    };
  }

  async function readStatus(state, force) {
    state.busy = true;
    render(state);
    try {
      const latest = flags(state, await window.ReaderHub.activity(force));
      if (isCurrent(state)) state.saved = latest;
    } catch {
      // Keep the state unknown. The next press retries the read before any write.
    } finally {
      state.busy = false;
      if (isCurrent(state)) render(state);
    }
  }

  function open(work) {
    if (!window.ReaderHub?.active() || !work?.id) return;
    const workId = String(work.id), authorId = String(work.authorId || work.author_id || ''), userId = readerId();
    if (pendingLogin) {
      if (pendingLogin.workId !== workId) cancelLogin();
      else renderLoginIntent();
    }
    if (detail?.workId === workId && detail.authorId === authorId && detail.userId === userId) {
      render(detail);
      return detail.loading;
    }
    clearSavedNotice();
    detail = {workId, authorId, userId, saved: null, busy: false, retry: null};
    if (!userId) { render(detail); return; }
    // Refresh a previously cached library on re-entry, sharing an initial in-flight read.
    detail.loading = readStatus(detail, Boolean(window.ReaderHub.cached));
    return detail.loading;
  }

  function reset() {
    detail = null;
    clearSavedNotice();
    if (!actor()?.userId && window.currentActiveView !== 'view-work-detail') cancelLogin();
    if (window.ReaderHub?.active()) render(null);
  }

  function cancelLogin() {
    pendingLogin = null;
    renderLoginIntent();
  }

  // Capture the choice at the start of this sign-in, before an external wallet prompt.
  function loginIntent() {
    return !actor()?.userId && window.currentActiveView === 'view-work-detail' &&
      typeof activeWork !== 'undefined' && String(activeWork?.id) === pendingLogin?.workId ? pendingLogin : null;
  }

  function renderLoginIntent() {
    const context = document.getElementById('authWorkIntent');
    if (!context) return;
    const intent = loginIntent();
    context.hidden = !intent;
    if (!intent) {
      context.replaceChildren();
      return;
    }
    const work = window.ReaderI18n?.work?.(activeWork) ?? activeWork;
    const title = document.createElement('bdi');
    title.dir = 'auto';
    if (work.titleLanguage) title.lang = work.titleLanguage;
    title.textContent = work.title || '#' + intent.workId;
    const action = document.createElement('span');
    action.textContent = t(intent.action === 'favorite' ? 'static.loginToFavoriteWork' : 'static.loginToFollowAuthor');
    context.replaceChildren(title, action);
  }

  function resumeLogin(intent, signedIn) {
    if (!intent || !signedIn?.reader || !signedIn.userId || signedIn.userId !== readerId()) return null;
    if (intent.userId === signedIn.userId && intent.completion) return intent.completion;
    if (intent !== pendingLogin) return null;
    cancelLogin();
    intent.userId = signedIn.userId;
    intent.completion = applyLoginChoice(intent);
    return intent.completion;
  }

  async function applyLoginChoice(intent) {
    const {workId, action, userId} = intent;
    if (window.currentActiveView !== 'view-work-detail' || typeof activeWork === 'undefined' || String(activeWork?.id) !== workId) {
      await window.openWorkDetailDirect?.(workId);
    }
    if (readerId() !== userId || window.currentActiveView !== 'view-work-detail' ||
        typeof activeWork === 'undefined' || String(activeWork?.id) !== workId) return;
    await open(activeWork);
    const state = detail;
    if (!state || !isCurrent(state) || state.workId !== workId || state.userId !== userId) return;
    if (!state.saved) await readStatus(state, true);
    if (!isCurrent(state)) return;
    if (!state.saved) {
      toast(actions[action].error);
      return;
    }
    if (!state.busy && (action !== 'subscribe' || state.authorId)) await applySelection(state, action, true);
  }

  async function toggle(action, work) {
    if (!Object.hasOwn(actions, action) || !work?.id || !window.ReaderHub?.active()) return;
    if (typeof activeWork === 'undefined' || String(work.id) !== String(activeWork?.id) || window.currentActiveView !== 'view-work-detail') return;
    const userId = readerId();
    if (!userId) {
      if (!actor()?.userId) {
        if (!/^[1-9]\d{0,18}$/.test(String(work.id))) return;
        pendingLogin = {workId: String(work.id), action};
        document.getElementById('authTab-login')?.click();
        renderLoginIntent();
        window.openModal?.('modalAuth');
        return;
      }
      toast('로그인이 필요합니다.');
      return;
    }
    if (detail?.workId !== String(work.id) || detail.userId !== userId) { await open(work); return; }
    const state = detail;
    if (state.busy || (action === 'subscribe' && !state.authorId)) return;
    if (!state.saved) { await readStatus(state, true); return; }

    const enabled = state.retry?.action === action ? state.retry.enabled : !state.saved[action];
    return applySelection(state, action, enabled);
  }

  async function applySelection(state, action, enabled) {
    clearSavedNotice();
    state.busy = true;
    render(state);
    try {
      // A timed-out POST may already have committed. Retry the same intent.
      if (state.retry) {
        const fresh = flags(state, await window.ReaderHub.activity(true));
        if (!isCurrent(state)) return;
        state.saved = fresh;
      }
      if (state.saved[action] !== enabled) {
        state.retry = {action, enabled};
        const receipt = await window.ReaderHub.change(action, {workId: state.workId}, {enabled});
        if (!isCurrent(state)) return;
        if (receipt?.enabled !== enabled) throw Error('UNCONFIRMED_ACTIVITY');
        state.saved = window.ReaderHub.cached ? flags(state, window.ReaderHub.cached) : {...state.saved, [action]: enabled};
      }
      state.retry = null;
    } catch {
      if (!isCurrent(state)) return;
      try {
        const fresh = flags(state, await window.ReaderHub.activity(true));
        if (!isCurrent(state)) return;
        state.saved = fresh;
        state.retry = null;
      } catch {
        if (!isCurrent(state)) return;
      }
      if (state.retry || state.saved[action] !== enabled) { toast(actions[action].error); return; }
    } finally {
      state.busy = false;
      if (isCurrent(state)) render(state);
    }
    if (!isCurrent(state)) return;
    if (state.saved[action] !== enabled) toast(actions[action].error);
    else if (enabled) showSavedNotice(state, action);
    else toast(actions[action].removed);
  }

  window.addEventListener?.('reader:localechange', renderLoginIntent);
  window.ReaderWorkActions = Object.freeze({open, reset, toggle, paint, loginIntent, resumeLogin, cancelLogin});
})();
