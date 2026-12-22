/* Classic script order is a compatibility contract. This loader is not authorization. */
(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  const groups = {
    creator: [
      '/vendor/fflate/fflate-0.8.3.js', '/js/creator/file-codec.js?v=120',
      '/js/creator/file-image.js?v=20261211bx4', '/js/creator/file-import-queue.js?v=106',
      '/js/creator/draft-engine.js?v=20261031r8', '/js/creator/draft-store.js?v=20261101r12',
      '/js/creator/draft-diff.js?v=105', '/js/creator/creator-readiness.js?v=20261211bx2',
      '/js/creator/serial-tools.js?v=20261211bx4', '/js/creator/creator-webtoon.js?v=20261211bx4', '/vendor/manuscript-paste.js?v=20261222parser', '/js/creator/creator-rich-editor.js?v=20261209b', '/js/creator/creator-editor.js?v=20261209e',
      '/js/creator/creator-publications.js?v=20261211details', '/js/creator/creator-recovery.js?v=123', '/js/creator/creator-files.js?v=20261222cover',
      '/js/shared/settlement-transfer.js?v=20261211a', '/js/creator/creator-settlement.js?v=20261211wp', '/js/shared/settlement-readiness.js?v=20261102op12', '/js/shared/payout-workflow.js?v=20261102op11', '/js/shared/payouts-test.js?v=20261102op11', '/js/creator/creator-review-live.js?v=20261212rev92', '/js/creator/creator-review-compare.js?v=20261212rev92', '/js/creator/creator-review-inbox.js?v=20261212rev92', '/js/creator/creator-serial-report.js?v=20261212s93', '/js/creator/creator-dashboard.js?v=20261212s93', '/js/creator/creator.js?v=20261212rev92',
      '/js/creator/creator-works.js?v=20261211rev91', '/js/creator/creator-distribution.js?v=20261211rev90',
      '/js/creator/creator-operations.js?v=20261211rev90'
    ],
    admin: [
      '/js/creator/draft-diff.js?v=105',
      '/js/admin/admin.js?v=20261012', '/js/shared/settlement-transfer.js?v=20261211a', '/js/admin/admin-settlement-review.js?v=20261101r13', '/js/shared/settlement-readiness.js?v=20261102op12', '/js/shared/payout-workflow.js?v=20261102op11', '/js/shared/payouts-test.js?v=20261102op11', '/js/admin/admin-console.js?v=20261215cf01',
      '/js/admin/admin-recovery.js?v=123', '/js/admin/admin-publication-changes.js?v=20261214conflicts', '/js/admin/admin-workflow.js?v=20261222gt5', '/js/admin/admin-beta-operations.js?v=20261031r6', '/js/admin/admin-navigation.js?v=20261204', '/js/admin/admin-members.js?v=20261211b', '/js/admin/admin-display.js?v=20261211bx6', '/js/admin/admin-points-test.js?v=20261102op04', '/js/admin/admin-topups.js?v=20261102op05', '/js/admin/admin-operations.js?v=20261215cf03',
      '/js/admin/virtual-accounts.js?v=111'
    ]
  };
  const files = new Map(), flights = new Map(), loaded = new Set();
  let navigation = 0;
  const actor = () => window.WebNovelsAuth?.getActor();
  const allowed = group => group === 'creator' ? actor()?.author?.status === 'APPROVED' :
    group === 'admin' && !!actor()?.admin;
  const ready = group => loaded.has(group);
  function cancel() { navigation++; }
  function load(src) {
    if (files.has(src)) return files.get(src);
    const script = document.createElement('script');
    script.src = src;
    if (src === "/vendor/fflate/fflate-0.8.3.js") script.integrity = "sha384-ETfVLWAUsU3zp3SpnQsPDbAyrF6jYv2w8aNYo6KtY2JuyxXhzYLOL7e0ATbLSIHP";
    script.async = false;
    const promise = new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => {
        files.delete(src);
        script.remove();
        reject(new Error('MODULE_LOAD_FAILED'));
      };
    });
    files.set(src, promise);
    document.head.appendChild(script);
    return promise;
  }
  async function ensure(group) {
    if (!groups[group] || !allowed(group)) throw new Error('MODULE_ROLE_REQUIRED');
    if (ready(group)) return;
    if (!flights.has(group)) {
      const user = actor().userId;
      const flight = (async () => {
        const sources = group === 'creator' && window.WEBNOVELS_CONFIG?.novelTranslationPilotEnabled === true
          ? [...groups[group], '/js/creator/novel-review.js?v=20261222gt5', '/js/creator/creator-novel-translations.js?v=20261222gt5'] : groups[group];
        for (const src of sources) {
          if (actor()?.userId !== user || !allowed(group)) throw new Error('MODULE_SESSION_CHANGED');
          await load(src);
        }
        if (actor()?.userId !== user || !allowed(group)) throw new Error('MODULE_SESSION_CHANGED');
        loaded.add(group);
      })();
      flights.set(group, flight);
      flight.finally(() => flights.delete(group)).catch(() => { });
    }
    return flights.get(group);
  }
  function notice(text, retry) {
    const root = document.getElementById('moduleLoadStatus');
    if (!root) return;
    root.replaceChildren();
    root.hidden = !text;
    if (!text) return;
    const message = document.createElement('span');
    message.textContent = text;
    root.append(message);
    if (retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-outline btn-sm';
      button.textContent = interfaceCopy('다시 불러오기');
      button.onclick = retry;
      root.append(button);
    }
  }
  async function enter(group, resume) {
    const turn = ++navigation, user = actor()?.userId;
    const valid = () => navigation === turn && actor()?.userId === user && allowed(group);
    notice('화면을 불러오고 있습니다.');
    try {
      await ensure(group);
      if (!valid()) return;
      notice('');
      return resume();
    } catch {
      if (valid()) notice('화면을 불러오지 못했습니다. 입력 내용은 보존됩니다.', () => enter(group, resume));
    }
  }
  window.WebNovelsModules = Object.freeze({
    ready, allowed, ensure, enter,
    cancel: () => { cancel(); notice(''); }
  });
})();
