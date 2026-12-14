// Detail controls reflect the signed-in reader's confirmed server activity.
(function () {
  'use strict';

  let detail = null;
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
    'static.retryWorkActions': 'Check saved status again'
  };
  const t = key => window.ReaderI18n?.t(key) ?? english[key] ?? key;
  const actor = () => window.WebNovelsAuth?.getActor();
  const readerId = () => actor()?.reader ? actor().userId : null;
  const toast = message => window.showToast?.(window.GlobalUI?.literal?.(message) ?? message);

  function isCurrent(state) {
    return detail === state && state.userId === readerId() && window.currentActiveView === 'view-work-detail' &&
      typeof activeWork !== 'undefined' && String(activeWork?.id) === state.workId;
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
    if (detail?.workId === workId && detail.authorId === authorId && detail.userId === userId) {
      render(detail);
      return detail.loading;
    }
    detail = {workId, authorId, userId, saved: null, busy: false, retry: null};
    if (!userId) { render(detail); return; }
    // Refresh a previously cached library on re-entry, sharing an initial in-flight read.
    detail.loading = readStatus(detail, Boolean(window.ReaderHub.cached));
    return detail.loading;
  }

  function reset() {
    detail = null;
    if (window.ReaderHub?.active()) render(null);
  }

  async function toggle(action, work) {
    if (!Object.hasOwn(actions, action) || !work?.id || !window.ReaderHub?.active()) return;
    if (typeof activeWork === 'undefined' || String(work.id) !== String(activeWork?.id) || window.currentActiveView !== 'view-work-detail') return;
    const userId = readerId();
    if (!userId) {
      if (!actor()?.userId) {
        document.getElementById('authTab-login')?.click();
        window.openModal?.('modalAuth');
      }
      toast('로그인이 필요합니다.');
      return;
    }
    if (detail?.workId !== String(work.id) || detail.userId !== userId) { await open(work); return; }
    const state = detail;
    if (state.busy || (action === 'subscribe' && !state.authorId)) return;
    if (!state.saved) { await readStatus(state, true); return; }

    const enabled = state.retry?.action === action ? state.retry.enabled : !state.saved[action];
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
    if (isCurrent(state)) toast(state.saved[action] ? actions[action].added : actions[action].removed);
  }

  window.ReaderWorkActions = Object.freeze({open, reset, toggle, paint});
})();
