// Stage 41: Single-viewer (/read/:workId/:epNum) inline unlock sheet (72h rental, ownership and paid bundles).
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

  const active = () => window.WEBNOVELS_CONFIG?.episodeEntitlementsEnabled === true;
  const t = (text, params = {}) => window.ReaderI18n?.t?.(text, params)
    ?? String(text).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');

  const amount = value => Number(value || 0).toLocaleString(window.ReaderI18n?.locale?.() || 'ko');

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
      String(window.WebNovelsAuth?.getActor()?.userId || ''),
      String(payload.workId || ''),
      String(payload.episodeId || ''),
      String(payload.mode || ''),
      String(payload.bundleKind || ''),
      String(payload.bundleGrantType || ''),
      String(payload.selection || ''),
      String(payload.expectedUnitPoints ?? ''),
      String(payload.expectedPoints ?? '')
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

  function reset() {
    generation++;
    renderGeneration++;
    inflight = false;
    pendingAction = null;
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
      ...(payload.selection?{selection:payload.selection}:{}),
      ...(payload.expectedUnitPoints !== undefined ? {expectedUnitPoints:payload.expectedUnitPoints} : {}),
      ...(payload.expectedPoints !== undefined ? { expectedPoints: payload.expectedPoints } : {}),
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
    if (pendingAction?.key === key) pendingAction = null;
    return res;
  }

  function navigateToWallet(quote) {
    window.PurchaseReturn?.start(quote?.workId,quote?.episodeNumber);
    if (typeof window.navigateTo === 'function') {
      window.navigateTo('/wallet');
      return;
    }
    window.switchWebNovelsView?.('view-wallet');
  }

  function setStatus(statusEl, message, walletQuote = null) {
    if (!statusEl) return;
    statusEl.replaceChildren();
    if (!message) return;
    statusEl.append(makeEl('span', 'unlock-status-msg', message));
    if (walletQuote) {
      const btn = makeEl('button', 'btn btn-outline btn-sm', t('포인트 충전'));
      btn.type = 'button';
      btn.id = 'btnUnlockTopupNow';
      btn.onclick = () => navigateToWallet(walletQuote);
      statusEl.append(document.createTextNode(' '), btn);
    }
  }

  function render(container, quote, options = {}) {
    if (!container || !quote) return;
    const buyer=window.WebNovelsAuth?.getActor()?.userId;
    const renderTicket = ++renderGeneration;
    const valid = () => buyer===window.WebNovelsAuth?.getActor()?.userId && renderTicket === renderGeneration && (typeof options.valid !== 'function' || options.valid());

    container.replaceChildren();
    container.hidden = false;

    const card = makeEl('div', 'reader-unlock-card');

    const header = makeEl('div', 'reader-unlock-header');
    const titleBox = makeEl('div', 'reader-unlock-title-group');
    titleBox.append(
      makeEl('p', 'reader-unlock-eyebrow', [quote.workTitle, t('{number}화', {number: quote.episodeNumber})].filter(Boolean).join(' · ')),
      makeEl('h2', 'reader-unlock-title', quote.episodeTitle || t('{number}화', {number: quote.episodeNumber}))
    );
    const walletBox = makeEl('div', 'reader-unlock-wallet-bar');
    walletBox.append(
      makeEl('span', 'reader-unlock-balance',
        quote.authRequired
          ? t('1·2화는 회원 무료, 3화부터 포인트로 열람합니다.')
          : t('보유 포인트 {points}P', {points: amount(quote.balance)})
      )
    );
    const walletBtn = makeEl('button', 'btn btn-outline btn-sm', t('포인트 충전'));
    walletBtn.type = 'button';
    walletBtn.id = 'btnUnlockGoWallet';
    walletBtn.onclick = () => { if(valid())navigateToWallet(quote); };
    if (!quote.authRequired) walletBox.append(walletBtn);

    header.append(titleBox, walletBox);
    card.append(header);
    window.ReaderCollection?.notice(card,quote.policy);

    const statusEl = makeEl('p', 'reader-unlock-status', '');
    statusEl.id = 'readerUnlockStatus';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    card.append(statusEl);
    if (options.priceChanged) setStatus(statusEl, t('가격이 변경되었습니다. 새 금액을 확인한 뒤 다시 선택하세요.'));

    if (quote.authRequired) {
      const authBtn = makeEl('button', 'btn btn-primary', t('로그인 또는 회원가입'));
      authBtn.type = 'button';
      authBtn.id = 'btnUnlockLogin';
      authBtn.onclick = () => window.openModal?.('modalAuth');
      card.append(authBtn);
      container.append(card);
      return;
    }

    const actions = makeEl('div', 'reader-unlock-actions');

    const runAction = async payload => {
      if (inflight || !valid()) return;
      if (!window.WebNovelsAuth?.getActor()) {
        setStatus(statusEl, t('로그인 후 포인트로 열람할 수 있습니다.'));
        window.openModal?.('modalAuth');
        return;
      }
      inflight = true;
      setStatus(statusEl, t('열람권을 확인하고 있습니다.'));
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
        // Another device may have bought this episode while the sheet was open.
        const already=err?.detail?.quote;
        if(['ALREADY_OWNED','ALREADY_ACCESSIBLE'].includes(err?.code)&&already?.accessGranted===true&&
           String(already.workId)===String(quote.workId)&&String(already.episodeId)===String(quote.episodeId)){
          pendingAction=null;
          if(typeof already.balance==='number')window.userPoints=already.balance;
          reset();
          await options.onUnlocked?.({pointsSpent:0,balance:already.balance},already);
          return;
        }
        if (err?.code === 'PRICE_CHANGED') {
          pendingAction = null;
          const fresh = err.detail?.quote;
          if (fresh && String(fresh.workId) === String(quote.workId) && String(fresh.episodeId) === String(quote.episodeId)) {
            render(container, fresh, { ...options, priceChanged: true });
          } else {
            setStatus(statusEl, t('열람 정보를 불러오지 못했습니다.'));
          }
          return;
        }
        if (err?.code === 'ADULT_VERIFICATION_REQUIRED') {
          setStatus(statusEl, t('만 19세 이상 성인 확인이 필요합니다.'));
          window.openModal?.('modalPassAdultVerify');
          return;
        }
        if (err?.code === 'INSUFFICIENT_POINTS') {
          pendingAction = null;
          const req = err.detail?.requiredPoints;
          const bal = err.detail?.balance;
          const detailText = typeof req === 'number' && typeof bal === 'number'
            ? t('포인트가 부족합니다 (필요: {required}P / 보유: {balance}P).', { required: amount(req), balance: amount(bal) })
            : t('보유 포인트가 부족합니다.');
          setStatus(statusEl, detailText, quote);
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
    rentalBtn.textContent = t('{hours}시간 대여 ({points}P)', {hours: rHours, points: amount(rPts)});
    rentalBtn.disabled = quote.rental?.eligible !== true || !(rPts > 0);
    rentalBtn.onclick = () => runAction({
      workId: quote.workId,
      episodeId: quote.episodeId,
      mode: 'RENTAL_72H',
      expectedPoints: rPts
    });


    // 2. 영구 소장권 (대여 중 전환 시 차액 할인)
    const ownBtn = makeEl('button', 'btn btn-primary reader-unlock-option', '');
    ownBtn.type = 'button';
    ownBtn.id = 'btnUnlockOwn';
    const ownFinal = Number(quote.own?.finalPoints ?? quote.own?.pricePoints ?? 100);
    const upgradeDisc = Number(quote.own?.upgradeDiscountPoints ?? 0);
    ownBtn.textContent = quote.own?.upgradeFromRental
      ? t('영구 소장 전환 · 차액 {points}P ({discount}P 대여 차감)', {points: amount(ownFinal), discount: amount(upgradeDisc)})
      : t('영구 소장 ({points}P)', {points: amount(ownFinal)});
    ownBtn.disabled = quote.own?.eligible !== true;
    ownBtn.onclick = () => runAction({
      workId: quote.workId,
      episodeId: quote.episodeId,
      mode: 'OWN',
      expectedPoints: ownFinal
    });
    if(quote.policy?.globalPrice){
      ownBtn.textContent+=' · KRW '+amount(ownFinal);
      if(window.ReaderCollection){
        card.append(makeEl('p','collection-note',window.ReaderCollection.help()));
        const cost=window.ReaderCollection.cost(quote.balance,ownFinal);
        const breakdown=makeEl('p','collection-note',[
          (window.PurchaseReturn?.text('charge')||'Cost')+' '+amount(ownFinal)+'P',cost
        ].join(' · '));
        card.append(breakdown);
        ownBtn.disabled ||= Number(quote.balance)<ownFinal;
      }
      actions.append(ownBtn);
    }else actions.append(ownBtn, rentalBtn);

    card.append(actions);

    // 다회차 묶음 할인 (기보유 자동 제외)
    const bundles = Array.isArray(quote.bundles)
      ? quote.bundles.filter(b => Number(b.windowCount || 0) > 0 && Number(b.episodeCount || 0) > 0)
      : [];
    if (bundles.length) {
      const bundleSection = makeEl('div', 'reader-unlock-bundles');
      bundleSection.append(makeEl('h3', 'reader-unlock-subtitle', t('묶음 구매 · 보유 회차 제외')));
      const bundleList = makeEl('div', 'reader-unlock-bundle-grid');
      for (const b of bundles) {
        const bBtn = makeEl('button', 'btn btn-outline reader-unlock-bundle-btn', '');
        bBtn.type = 'button';
        bBtn.setAttribute('data-bundle-kind', b.kind);
        bBtn.setAttribute('data-bundle-grant', b.grantType);
        const exclText = Number(b.excludedCount) > 0 ? ' · ' + t('기보유 {count}화 제외', {count: b.excludedCount}) : '';
        const kindLabel = t(BUNDLE_LABELS[b.kind] || b.kind);
        const grantLabel = t(GRANT_LABELS[b.grantType] || b.grantType);
        bBtn.textContent = quote.policy?.globalPrice ? kindLabel+' · '+amount(b.episodeCount)+' × '+amount(quote.policy.ownPricePoints)+'P = '+amount(b.finalPoints)+'P'+exclText : t('{kind} {grant} ({count}화, {discount}% 할인) · {points}P', {kind:kindLabel, grant:grantLabel, count:b.episodeCount, discount:b.discountPercent, points:amount(b.finalPoints)}) + exclText;
        if(quote.policy?.globalPrice&&window.ReaderCollection){
          bBtn.textContent+=' · '+window.ReaderCollection.cost(quote.balance,b.finalPoints);
          bBtn.disabled ||= Number(quote.balance)<Number(b.finalPoints);
        }
        bBtn.onclick = () => runAction({
          workId: quote.workId,
          episodeId: quote.episodeId,
          mode: 'BUNDLE',
          bundleKind: b.kind,
          bundleGrantType: b.grantType,
          selection:b.selection,
          ...(quote.policy?.globalPrice ? {expectedUnitPoints:quote.policy.ownPricePoints} : {}),
          expectedPoints: b.finalPoints
        });
        bundleList.append(bBtn);
      }
      bundleSection.append(bundleList);
      card.append(bundleSection);
    }

    container.append(card);
  }

  async function open({ workId, epNumber, episodeId, shouldPushState = true, rawOpenReaderDirect }) {
    window.ReaderSession?.reset?.();
    const ticket = ++generation;
    const valid = () => ticket === generation;
    let quote;
    try { quote = await fetchQuote({ workId, episodeId, episodeNumber: epNumber }); }
    catch (error) { if (valid()) throw error; return null; }
    if (!valid()) return null;

    if (quote.accessGranted) return rawOpenReaderDirect?.(workId, epNumber, shouldPushState);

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
    const episodeTitle = quote.episodeTitle || t('{number}화', {number: quote.episodeNumber});
    if (workTitleEl) workTitleEl.textContent = quote.workTitle || '';
    if (epTitleEl) epTitleEl.textContent = episodeTitle;
    if (headingEl) headingEl.textContent = episodeTitle;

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
        window.switchWebNovelsView?.('view-reader', null, false);
        const status = document.getElementById('readerChapterStatus');
        if (status) {
          status.hidden = false;
          status.replaceChildren(makeEl('p', '', t('열람 정보를 불러오지 못했습니다.')));
          const retry = makeEl('button', 'btn btn-outline', t('다시 시도'));
          retry.type = 'button'; retry.onclick = () => wrapped(workId, epNumber, shouldPushState);
          status.append(retry);
        }
        return null;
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
    navigateToWallet,
    unlock,
    render,
    open,
    reset,
    installReaderHook
  });
})();
