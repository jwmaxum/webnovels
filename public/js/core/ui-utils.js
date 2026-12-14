// ============================================================
// [Core UI Utilities] public/js/core/ui-utils.js
//
// [Purpose]
// - 모달(Modal) 제어 (openModal, closeModal, closeAllModals)
// - 토스트(Toast) 메시지 알림 (showToast, showAdminMenuNotice)
// - 텍스트 이스케이프 및 정규화 (escapeHtml, normalizeSearchText)
// - 표지 이미지/작가명 추출 헬퍼 (getWorkCover, getAuthorName)
// - 관심작품/구독작가 버튼 상태 UI 렌더러
// ============================================================

// Keyboard focus stays in the top dialog and returns to its invoking control.
const modalFocusStack = [];
const modalFocusables = modal => [...(modal.querySelectorAll?.('button, [href], input, select, textarea, summary, [tabindex]') || [])]
  .filter(node => !node.disabled && !node.hidden && node.tabIndex !== -1 &&
    (!node.getClientRects || node.getClientRects().length));
function focusModal(modal) {
  const target = modalFocusables(modal)[0] || modal;
  target.focus?.();
}

// 모달 열기
function openModal(id) {
  // Publication dialog also renders owner-only previews while publishing is unavailable.
  if(id==='modalCreatorPublication'&&(window.WebNovelsAuth?.getActor()?.author?.status!=='APPROVED'||!/^\/(creator|author)(\/|$)/.test(window.location.pathname)))return;
  const creatorFlags = { modalCreatorFiles: 'authorFilesEnabled', modalCreatorRecovery:'authorRecoveryEnabled' };
  if (creatorFlags[id] && (window.WebNovelsAuth?.getActor()?.author?.status !== 'APPROVED' ||
      window.WEBNOVELS_CONFIG?.[creatorFlags[id]] !== true || !/^\/(creator|author)(\/|$)/.test(window.location.pathname))) return;
  const m = document.getElementById(id);
  if (m) {
    if (!modalFocusStack.some(entry => entry.modal === m)) modalFocusStack.push({ modal: m, previous: document.activeElement });
    m.hidden = false; m.classList.add('active');
    m.tabIndex = -1;
    if (!m.getAttribute?.('role') && !m.querySelector?.('[role="dialog"]')) m.setAttribute?.('role', 'dialog');
    m.setAttribute?.('aria-modal', 'true');
    const selectedTab = id === 'modalAuth' && m.querySelector?.('[data-auth-tab][aria-selected="true"]');
    if (selectedTab) {
      const useEmail = selectedTab.id === 'authTab-login' && window.matchMedia?.('(min-width: 601px) and (pointer: fine)')?.matches;
      (useEmail ? document.getElementById('loginEmail') : selectedTab).focus();
    } else focusModal(m);
  }
}
window.openModal = openModal;

// 특정 모달 닫기
function closeModal(id) {
  if (id === 'modalAuth') {
    window.ReaderWorkActions?.cancelLogin();
    // Start the next sign-in with email, while keeping any unfinished signup fields.
    const loginTab = document.getElementById('authTab-login');
    if (loginTab?.getAttribute('aria-selected') === 'false') loginTab.click();
    const walletOptions = document.getElementById('walletLoginBox');
    if (walletOptions) {
      walletOptions.open = false;
      for (const disclosure of walletOptions.querySelectorAll('details')) disclosure.open = false;
    }
  }
  const m = document.getElementById(id);
  if (m) {
    m.classList.remove('active'); m.hidden = true;
    const index = modalFocusStack.findIndex(entry => entry.modal === m);
    if (index >= 0) {
      const wasTop = index === modalFocusStack.length - 1;
      const [{ previous }] = modalFocusStack.splice(index, 1);
      if (wasTop) {
        if (previous?.isConnected !== false && previous?.focus && (!previous.getClientRects || previous.getClientRects().length)) previous.focus();
        else if (modalFocusStack.length) focusModal(modalFocusStack.at(-1).modal);
      }
    }
  }
}
window.closeModal = closeModal;

// 모든 모달 닫기
function closeAllModals() {
  for (const entry of [...modalFocusStack].reverse()) closeModal(entry.modal.id);
  document.querySelectorAll('.modal-backdrop').forEach(m => { m.classList.remove('active'); m.hidden = true; });
}
window.closeAllModals = closeAllModals;

document.addEventListener?.('keydown', event => {
  const modal = modalFocusStack.at(-1)?.modal;
  if (!modal || event.isComposing) return;
  if (event.key === 'Escape') { event.preventDefault(); closeModal(modal.id); return; }
  if (event.key !== 'Tab') return;
  const controls = modalFocusables(modal);
  const first = controls[0] || modal, last = controls.at(-1) || modal;
  if (!controls.length || !modal.contains?.(document.activeElement) ||
      (!event.shiftKey && document.activeElement === last) || (event.shiftKey && document.activeElement === first)) {
    event.preventDefault(); (event.shiftKey ? last : first).focus?.();
  }
});

// 토스트 메시지 표시 (3초 후 자동 소멸)
function showToast(msg) {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = 'toast-msg';
  toast.textContent = msg;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 3000);
}
window.showToast = showToast;

// 관리자 관제 메뉴 진입 안내
function showAdminMenuNotice(menuKey) {
  showToast(`📌 [${menuKey}] 관리자 메뉴로 진입했습니다.`);
}
window.showAdminMenuNotice = showAdminMenuNotice;

// HTML 이스케이프 유틸리티
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
window.escapeHtml = escapeHtml;

// 검색어 정규화 (소문자 변환 및 공백 제거)
function normalizeSearchText(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, '');
}
window.normalizeSearchText = normalizeSearchText;

// 작품 표지 이미지 URL 추출 헬퍼
const getWorkCover = (w) => {
  const fallback='/images/cover-placeholder.png';
  if (!w) return fallback;
  const raw = w.coverUrl || w.coverImageUrl || w.cover_image || w.coverImage || fallback;
  if (typeof raw!=='string' || /[<>"'`\\()\s\x00-\x1f\x7f]/.test(raw)) return fallback;
  if (raw.startsWith('https://') || (raw.startsWith('/') && !raw.startsWith('//'))) return raw;
  return /^[A-Za-z0-9._-]+$/.test(raw) ? `/images/${raw}` : fallback;
};
window.getWorkCover = getWorkCover;

// 작품 작가명/크리에이터명 추출 헬퍼
const getAuthorName = (w) => (typeof (w?.author || w?.creator) === 'object' ? ((w?.author || w?.creator)?.penName || (w?.author || w?.creator)?.pen_name || (w?.author || w?.creator)?.name) : (w?.author || w?.creator)) || '작자미상';
const getCreatorName = getAuthorName;
window.getAuthorName = getAuthorName;
window.getCreatorName = getCreatorName;

// 관심작품 버튼 UI 상태 갱신
function updateFavoriteButtons(workId) {
  const favs = JSON.parse(localStorage.getItem('webnovels_favorites') || '[]');
  const isFav = favs.includes(Number(workId));
  const btnDetailFav = document.getElementById('btnDetailFavorite');
  const btnStickyFav = document.getElementById('btnStickyHeart');

  if (btnDetailFav) {
    btnDetailFav.innerHTML = isFav 
      ? '<i data-lucide="heart" style="fill: #ef4444; color: #ef4444;"></i> 관심등록 완료' 
      : '<i data-lucide="heart"></i> 관심등록';
  }
  if (btnStickyFav) {
    btnStickyFav.innerHTML = isFav 
      ? '<i data-lucide="heart" style="fill: #ef4444; color: #ef4444;"></i>' 
      : '<i data-lucide="heart"></i>';
  }
  if (window.lucide) window.lucide.createIcons();
}
window.updateFavoriteButtons = updateFavoriteButtons;

// 작가 구독 버튼 UI 상태 갱신
function updateSubscribeButtons(authorData) {
  const authorName = (typeof authorData === 'object' ? (authorData?.penName || authorData?.pen_name || authorData?.name) : authorData) || '작자미상';
  const subAuthors = JSON.parse(localStorage.getItem('webnovels_subscribed_authors') || localStorage.getItem('webnovels_subscribed_creators') || '[]');
  const isSubbed = subAuthors.includes(authorName);
  const btnSub = document.getElementById('btnDetailSubscribe');

  if (btnSub) {
    btnSub.innerHTML = isSubbed
      ? '<i data-lucide="user-check" style="color: var(--primary-color);"></i> 작가 구독중'
      : '<i data-lucide="user-plus"></i> 작가 구독';
  }
  if (window.lucide) window.lucide.createIcons();
}
window.updateSubscribeButtons = updateSubscribeButtons;
