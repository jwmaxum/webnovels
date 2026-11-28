// Stage 41: Single-viewer (/read/:workId/:epNum) inline unlock sheet (72h rental, own + upgrade diff, 72h WUF, bundles).
(function () {
  'use strict';

  const BUNDLE_LABELS = Object.freeze({
    BUNDLE_5: '5화 묶음',
    BUNDLE_10: '10화 묶음',
    BUNDLE_ALL: '전편 묶음'
  });
  const GRANT_LABELS = Object.freeze({
    RENTAL_72H: '72시간 대여',
    OWN: '영구 소장'
  });

  let generation = 0;
  let renderGeneration = 0;
  let inflight = false;
  let pendingAction = null;
  let lastQuote = null;

  const active = () => window.WEBNOVELS_CONFIG?.episodeEntitlementsEnabled === true;
  const t = (text, params = {}) => window.ReaderI18n?.t?.(text, params)
    ?? String(text).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function nextUuid() {
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
    const hex = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  }

  function actionSignature(payload) {
    return [
      String(payload.episodeId || ''),
      String(payload.mode || ''),
      String(payload.bundleKind || ''),
      String(payload.bundleGrantType || '')
    ].join(':');
  }

  function resolveIdempotencyKey(payload) {
    const sig = actionSignature(payload);
    if (pendingAction && pendingAction.sig === sig && pendingAction.key) {
      return pendingAction.key;
    }
    const key = nextUuid();
    pendingAction = { sig, key };
    return key;
  }

  function formatKstTime(iso) {
    if (!iso) return '';
    try {
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms)) return String(iso);
      return new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(ms)) + ' (KST)';
    } catch {
      return String(iso);
    }
  }

  function reset() {
    generation++;
    renderGeneration++;
    inflight = false;
    pendingAction = null;
    lastQuote = null;
    const host = document.getElementById('readerUnlockSheet');
    if (host) {
      host.replaceChildren();
      host.hidden = true;
    }
  }

  async function fetchQuote({ workId, episodeId, episodeNumber }) {
    const params = new URLSearchParams();
    if (episodeId != null) params.set('episodeId', String(episodeId));
    if (workId != null) params.set('workId', String(workId));
    if (episodeNumber != null) params.set('episodeNumber', String(episodeNumber));
    const url = '/api/v2/entitlements/quote?' + params.toString();
    if (window.WebNovelsAuth?.getActor()) {
      return window.WebNovelsAuth.api(url);
    }
    const res = await fetch(url, { credentials: 'omit', cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(Error(body.error || 'QUOTE_UNAVAILABLE'), {
        code: body.error,
        status: res.status,
        detail: body
      });
    }
    return body;
  }

  async function unlock(payload) {
    if (!window.WebNovelsAuth?.getActor()) {
      throw Object.assign(Error('AUTH_REQUIRED'), { code: 'AUTH_REQUIRED', status: 401 });
    }
    const key = resolveIdempotencyKey(payload);
    const body = {
      ...(payload.workId != null ? { workId: String(payload.workId) } : {}),
      episodeId: String(payload.episodeId),
      mode: payload.mode,
      ...(payload.mode === 'BUNDLE'
        ? { bundleKind: payload.bundleKind, bundleGrantType: payload.bundleGrantType }
        : {}),
      idempotencyKey: key
    };
    const res = await window.WebNovelsAuth.api('/api/v2/entitlements/unlock', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body)
    });
    pendingAction = null;
    return res;
  }

  function navigateToWallet() {
    if (typeof window.navigateTo === 'function') {
      window.navigateTo('/wallet');
      return;
    }
    window.switchWebNovelsView?.('view-wallet');
  }

  function setStatus(statusEl, message, showWalletBtn = false) {
    if (!statusEl) return;
    statusEl.replaceChildren();
    if (!message) return;
    statusEl.append(makeEl('span', 'unlock-status-msg', message));
    if (showWalletBtn) {
      const btn = makeEl('button', 'btn btn-outline btn-sm', '지갑에서 코인 충전 (/wallet)');
      btn.type = 'button';
      btn.id = 'btnUnlockTopupNow';
      btn.onclick = () => navigateToWallet();
      statusEl.append(document.createTextNode(' '), btn);
    }
  }

  function render(container, quote, options = {}) {
    if (!container || !quote) return;
    lastQuote = quote;
    const renderTicket = ++renderGeneration;
    const valid = () => renderTicket === renderGeneration && (typeof options.valid !== 'function' || options.valid());

    container.replaceChildren();
    container.hidden = false;

    const card = makeEl('div', 'reader-unlock-card');

    const header = makeEl('div', 'reader-unlock-header');
    const titleBox = makeEl('div', 'reader-unlock-title-group');
    titleBox.append(
      makeEl('p', 'reader-unlock-eyebrow', `${quote.workTitle || '작품'} · ${quote.episodeNumber}화`),
      makeEl('h2', 'reader-unlock-title', quote.episodeTitle || `${quote.episodeNumber}화 잠금 해제`)
    );
    const walletBox = makeEl('div', 'reader-unlock-wallet-bar');
    walletBox.append(
      makeEl('span', 'reader-unlock-balance',
        quote.authRequired
          ? '로그인 후 포인트를 사용할 수 있습니다'
          : `보유 포인트: ${Number(quote.balance || 0).toLocaleString('ko-KR')}P`
      )
    );
    const walletBtn = makeEl('button', 'btn btn-outline btn-sm', '코인 충전 (/wallet)');
    walletBtn.type = 'button';
    walletBtn.id = 'btnUnlockGoWallet';
    walletBtn.onclick = () => navigateToWallet();
    walletBox.append(walletBtn);

    header.append(titleBox, walletBox);
    card.append(header);

    const statusEl = makeEl('p', 'reader-unlock-status', '');
    statusEl.id = 'readerUnlockStatus';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    card.append(statusEl);

    if (quote.authRequired) {
      const authBtn = makeEl('button', 'btn btn-primary', '로그인 / 무료 회원가입 후 열람하기');
      authBtn.type = 'button';
      authBtn.id = 'btnUnlockLogin';
      authBtn.onclick = () => window.openModal?.('modalAuth');
      card.append(authBtn);
    }

    const actions = makeEl('div', 'reader-unlock-actions');

    const runAction = async payload => {
      if (inflight) return;
      if (!window.WebNovelsAuth?.getActor()) {
        setStatus(statusEl, '로그인 후 대여·소장·기다무 열람을 이용할 수 있습니다.');
        window.openModal?.('modalAuth');
        return;
      }
      inflight = true;
      setStatus(statusEl, '열람 권한을 확인하는 중입니다...');
      try {
        const res = await unlock(payload);
        if (!valid()) return;
        inflight = false;
        if (typeof res?.balance === 'number') {
          window.userPoints = res.balance;
        }
        reset();
        await options.onUnlocked?.(res, quote);
      } catch (err) {
        if (!valid()) return;
        inflight = false;
        if (err?.code === 'ADULT_VERIFICATION_REQUIRED') {
          setStatus(statusEl, '만 19세 이상 성인 확인이 필요합니다.');
          window.openModal?.('modalPassAdultVerify');
          return;
        }
        if (err?.code === 'INSUFFICIENT_POINTS') {
          pendingAction = null;
          const req = err.detail?.requiredPoints;
          const bal = err.detail?.balance;
          const detailText = typeof req === 'number' && typeof bal === 'number'
            ? `포인트가 부족합니다 (필요: ${req.toLocaleString('ko-KR')}P / 보유: ${bal.toLocaleString('ko-KR')}P).`
            : '보유 포인트가 부족합니다.';
          setStatus(statusEl, detailText, true);
          return;
        }
        if (err?.code === 'WUF_COOLDOWN_ACTIVE') {
          pendingAction = null;
          const nextIso = err.detail?.nextAvailableAt;
          setStatus(statusEl, nextIso ? `기다리면 무료 대기 중입니다. 다음 가능 시각: ${formatKstTime(nextIso)}` : '기다리면 무료 대기 시간이 아직 남아 있습니다.');
          return;
        }
        if (err?.status === 409) {
          pendingAction = null;
        }
        setStatus(statusEl, window.WebNovelsAuth?.message?.(err) || err?.message || '열람 잠금 해제에 실패했습니다.');
      }
    };

    // 1. 72시간 대여권
    const rentalBtn = makeEl('button', 'btn btn-outline reader-unlock-option', '');
    rentalBtn.type = 'button';
    rentalBtn.id = 'btnUnlockRental';
    const rHours = quote.rental?.durationHours ?? 72;
    const rPts = Number(quote.rental?.pricePoints ?? 50);
    rentalBtn.textContent = `${rHours}시간 대여 (${rPts.toLocaleString('ko-KR')}P)`;
    rentalBtn.disabled = quote.rental?.eligible === false;
    rentalBtn.onclick = () => runAction({
      workId: quote.workId,
      episodeId: quote.episodeId,
      mode: 'RENTAL_72H'
    });
    actions.append(rentalBtn);

    // 2. 영구 소장권 (대여 중 전환 시 차액 할인)
    const ownBtn = makeEl('button', 'btn btn-primary reader-unlock-option', '');
    ownBtn.type = 'button';
    ownBtn.id = 'btnUnlockOwn';
    const ownFinal = Number(quote.own?.finalPoints ?? quote.own?.pricePoints ?? 100);
    const upgradeDisc = Number(quote.own?.upgradeDiscountPoints ?? 0);
    ownBtn.textContent = quote.own?.upgradeFromRental
      ? `영구 소장 전환 · 차액 ${ownFinal.toLocaleString('ko-KR')}P (${upgradeDisc.toLocaleString('ko-KR')}P 대여 차감)`
      : `영구 소장 (${ownFinal.toLocaleString('ko-KR')}P)`;
    ownBtn.disabled = quote.own?.eligible === false;
    ownBtn.onclick = () => runAction({
      workId: quote.workId,
      episodeId: quote.episodeId,
      mode: 'OWN'
    });
    actions.append(ownBtn);

    // 3. 72시간 기다리면 무료 (WUF)
    const wufBtn = makeEl('button', 'btn btn-outline reader-unlock-option', '');
    wufBtn.type = 'button';
    wufBtn.id = 'btnUnlockWuf';
    const wuf = quote.wuf || {};
    if (wuf.eligible) {
      wufBtn.textContent = `${wuf.cooldownHours ?? 72}시간 기다리면 무료 사용 (0P)`;
    } else if (wuf.reason === 'WUF_COOLDOWN_ACTIVE' && wuf.nextAvailableAt) {
      wufBtn.textContent = `기다무 충전 대기 (${formatKstTime(wuf.nextAvailableAt)})`;
      wufBtn.disabled = true;
    } else if (wuf.reason === 'WUF_EXCLUDED_LATEST') {
      wufBtn.textContent = `기다무 제외 (최신 ${wuf.excludeLatestCount ?? 3}화)`;
      wufBtn.disabled = true;
    } else {
      wufBtn.textContent = '기다리면 무료 사용 불가';
      wufBtn.disabled = true;
    }
    wufBtn.onclick = () => runAction({
      workId: quote.workId,
      episodeId: quote.episodeId,
      mode: 'WUF_72H'
    });
    actions.append(wufBtn);

    card.append(actions);

    // 4. 다회차 묶음 할인 (기보유 자동 제외)
    const bundles = Array.isArray(quote.bundles)
      ? quote.bundles.filter(b => Number(b.windowCount || 0) > 0 && Number(b.episodeCount || 0) > 0)
      : [];
    if (bundles.length) {
      const bundleSection = makeEl('div', 'reader-unlock-bundles');
      bundleSection.append(makeEl('h3', 'reader-unlock-subtitle', '다회차 묶음 할인 (이미 소장·대여 중인 회차 자동 제외)'));
      const bundleList = makeEl('div', 'reader-unlock-bundle-grid');
      for (const b of bundles) {
        const bBtn = makeEl('button', 'btn btn-outline reader-unlock-bundle-btn', '');
        bBtn.type = 'button';
        bBtn.setAttribute('data-bundle-kind', b.kind);
        bBtn.setAttribute('data-bundle-grant', b.grantType);
        const exclText = Number(b.excludedCount || 0) > 0 ? ` · 기보유 ${b.excludedCount}화 제외` : '';
        const kindLabel = BUNDLE_LABELS[b.kind] || b.kind;
        const grantLabel = GRANT_LABELS[b.grantType] || b.grantType;
        bBtn.textContent = `${kindLabel} ${grantLabel} (${b.episodeCount}화${exclText}, ${b.discountPercent}% 할인) · ${Number(b.finalPoints).toLocaleString('ko-KR')}P`;
        bBtn.onclick = () => runAction({
          workId: quote.workId,
          episodeId: quote.episodeId,
          mode: 'BUNDLE',
          bundleKind: b.kind,
          bundleGrantType: b.grantType
        });
        bundleList.append(bBtn);
      }
      bundleSection.append(bundleList);
      card.append(bundleSection);
    }

    container.append(card);
  }

  async function renderPaidContentDirect({ workId, epNumber, shouldPushState, quote, valid }) {
    const url = '/api/v2/episodes/' + encodeURIComponent(quote.episodeId) + '/content';
    const res = window.WebNovelsAuth?.getActor()
      ? await window.WebNovelsAuth.api(url)
      : await (async () => {
        const r = await fetch(url, { credentials: 'omit' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(Error(d.error || 'READER_CONTENT_UNAVAILABLE'), { code: d.error, status: r.status, detail: d });
        return d;
      })();
    if (!valid()) return;

    const ep = res.episode;
    const textBodyEl = document.getElementById('readerBody');
    const webtoonViewerEl = document.getElementById('readerWebtoonViewer');
    const authorCommentEl = document.getElementById('readerAuthorComment');
    const workTitleEl = document.getElementById('readerWorkTitle');
    const epTitleEl = document.getElementById('readerEpTitle');
    const headingEl = document.getElementById('readerHeading');
    const statusEl = document.getElementById('readerChapterStatus');

    window.switchWebNovelsView?.('view-reader', null, false);
    if (shouldPushState && typeof history?.pushState === 'function') {
      history.pushState({}, '', '/read/' + encodeURIComponent(workId) + '/' + encodeURIComponent(epNumber));
    }
    if (statusEl) { statusEl.replaceChildren(); statusEl.hidden = true; }
    if (workTitleEl) workTitleEl.textContent = quote.workTitle || '작품';
    if (epTitleEl) epTitleEl.textContent = ep.title || `${epNumber}화`;
    if (headingEl) headingEl.textContent = t('{title} ({number}화)', { title: ep.title || `${epNumber}화`, number: epNumber });

    const versionId = ep.versionId || quote.versionId || null;
    window._currentReadingWorkId = String(workId);
    window._currentReadingEpNum = Number(epNumber);
    window._currentContentVersionId = versionId;
    const session = window.ReaderSession?.current;
    if (session) {
      session.workId = String(workId);
      session.episodeNumber = Number(epNumber);
      session.versionId = versionId;
    }

    if (ep.contentType === 'WEBTOON' && ep.webtoon?.panels?.length && window.ReaderWebtoon?.render) {
      if (textBodyEl) { textBodyEl.style.display = 'none'; textBodyEl.replaceChildren(); }
      if (webtoonViewerEl) {
        webtoonViewerEl.style.display = 'block';
        window.ReaderWebtoon.render(webtoonViewerEl, ep.webtoon.panels, { credits: ep.webtoon.credits, valid });
      }
      if (authorCommentEl) authorCommentEl.textContent = ep.author_comment || '';
    } else if (window.ReaderContent?.render && textBodyEl) {
      if (webtoonViewerEl) { webtoonViewerEl.style.display = 'none'; webtoonViewerEl.replaceChildren(); }
      textBodyEl.style.display = 'block';
      window.ReaderContent.render(textBodyEl, authorCommentEl, {
        title: ep.title,
        content: ep.content,
        contentDocument: ep.contentDocument,
        authorComment: ep.author_comment || ''
      });
    } else if (textBodyEl) {
      textBodyEl.style.display = 'block';
      textBodyEl.textContent = ep.content || '';
    }

    window.ReaderPreferencesManager?.apply?.();

    let savedPosition = null;
    if (window.ReaderHub?.active?.() && window.WebNovelsAuth?.getActor()?.reader) {
      try {
        const activity = await window.ReaderHub.activity();
        if (!valid()) return;
        const saved = activity?.readingHistory?.find(item => String(item.workId) === String(workId) && Number(item.episodeNumber) === Number(epNumber));
        savedPosition = saved?.position || null;
      } catch {
        // Keep reading flow resilient if position sync is temporarily unavailable.
      }
    }
    if (savedPosition && window.ReaderPosition?.restore) {
      const targetEl = ep.contentType === 'WEBTOON' ? webtoonViewerEl : textBodyEl;
      window.ReaderPosition.restore(targetEl, savedPosition, versionId);
    }
  }

  async function open({ workId, epNumber, episodeId, shouldPushState = true, rawOpenReaderDirect }) {
    const ticket = ++generation;
    const valid = () => ticket === generation;
    const quote = await fetchQuote({ workId, episodeId, episodeNumber: epNumber });
    if (!valid()) return null;

    if (quote.accessGranted) {
      if (quote.freeEpisode || !window.ReaderCatalog?.active?.()) {
        return rawOpenReaderDirect?.(workId, epNumber, shouldPushState);
      }
      const session = window.ReaderSession?.begin(workId, epNumber);
      const sessionValid = () => valid() && (!session || window.ReaderSession.valid(session));
      return renderPaidContentDirect({ workId, epNumber, shouldPushState, quote, valid: sessionValid });
    }

    window.switchWebNovelsView?.('view-reader', null, false);
    if (shouldPushState && typeof history?.pushState === 'function') {
      history.pushState({}, '', '/read/' + encodeURIComponent(workId) + '/' + encodeURIComponent(epNumber));
    }
    const statusEl = document.getElementById('readerChapterStatus');
    if (statusEl) { statusEl.replaceChildren(); statusEl.hidden = true; }
    document.getElementById('readerBody')?.replaceChildren();
    document.getElementById('readerWebtoonViewer')?.replaceChildren();
    const recBox = document.getElementById('readerRecommendBox');
    if (recBox) recBox.hidden = true;

    const workTitleEl = document.getElementById('readerWorkTitle');
    const epTitleEl = document.getElementById('readerEpTitle');
    const headingEl = document.getElementById('readerHeading');
    if (workTitleEl) workTitleEl.textContent = quote.workTitle || '작품';
    if (epTitleEl) epTitleEl.textContent = quote.episodeTitle || `${quote.episodeNumber}화`;
    if (headingEl) headingEl.textContent = `${quote.episodeTitle || `${quote.episodeNumber}화`} · 열람 선택`;

    const host = document.getElementById('readerUnlockSheet');
    render(host, quote, {
      valid,
      onUnlocked: async () => window.openReaderDirect(workId, epNumber, false)
    });
    return quote;
  }

  function installReaderHook() {
    const raw = window.openReaderDirect;
    if (typeof raw !== 'function' || raw._stage41Hooked) return;
    const wrapped = async function (workId, epNumber, shouldPushState = true) {
      reset();
      if (!active()) {
        return raw(workId, epNumber, shouldPushState);
      }
      try {
        return await open({ workId, epNumber, shouldPushState, rawOpenReaderDirect: raw });
      } catch (err) {
        if (err?.code === 'ADULT_VERIFICATION_REQUIRED') {
          window.switchWebNovelsView?.('view-reader', null, false);
          if (!window.WebNovelsAuth?.getActor()) {
            window.showToast?.(t('만 19세 이상 성인 확인을 위해 로그인해주세요.'));
            window.openModal?.('modalAuth');
          } else {
            window.openModal?.('modalPassAdultVerify');
          }
          return null;
        }
        return raw(workId, epNumber, shouldPushState);
      }
    };
    wrapped._stage41Hooked = true;
    wrapped._rawOpenReaderDirect = raw;
    window.openReaderDirect = wrapped;
  }

  installReaderHook();

  window.ReaderUnlockSheet = Object.freeze({
    active,
    fetchQuote,
    unlock,
    render,
    open,
    reset,
    installReaderHook
  });
})();
