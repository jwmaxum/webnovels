// Stage 40: No-PG KST live-quote crypto top-up & on-chain deposit verification UI.
(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  function copyLabel(...args) {
    const element = el(...args);
    element.setAttribute?.("data-global-copy","");
    return element;
  }
  function writeCopy(node, source, values) {
    if (window.GlobalUI?.write) window.GlobalUI.write(node, source, values);
    else node.textContent = source.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  }

  let generation = 0;
  let activeRoot = null;
  let refreshTimer;
  let countdownTimer;
  let onVisibility;

  const enabled = () => window.WEBNOVELS_CONFIG?.cryptoCommerceEnabled === true;

  const ERROR_MESSAGES = {
    CRYPTO_COMMERCE_NOT_ACTIVATED: '암호화폐 충전 기능이 아직 활성화되지 않았습니다.',
    MEMBER_WALLET_REQUIRED: '선택한 네트워크의 지갑을 연결한 뒤 주문하세요.',
    PRICE_ORACLE_UNAVAILABLE: 'UTC+9 실시간 코인 시세를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.',
    CHAIN_RPC_UNAVAILABLE: '블록체인 네트워크 노드에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.',
    CRYPTO_ASSET_DISABLED: '이 자산은 신규 충전에 사용할 수 없습니다. 충전 화면을 새로고침하고 다른 자산을 선택해 주세요.',
    DEPOSIT_TRACKER_DELAYED: '이 네트워크의 입금 확인이 지연되어 새 주문을 잠시 중지했습니다. 다른 네트워크를 선택해주세요.',
    TX_NOT_FOUND: '블록체인에서 해당 트랜잭션을 찾지 못했습니다. 전송 확정 후 다시 확인해주세요.',
    TX_FAILED: '실패(Reverted)된 온체인 트랜잭션은 포인트 지급이 불가능합니다.',
    TX_CONFIRMATIONS_PENDING: '블록 컨펌이 아직 부족합니다. 잠시 후 다시 확인해주세요.',
    TX_HASH_ALREADY_USED: '이미 포인트 지급 또는 검토에 등록된 트랜잭션 해시입니다.',
    TREASURY_MISMATCH: '수취 지갑 주소가 공식 입금 지갑과 일치하지 않습니다.',
    DEPOSIT_AMOUNT_UNDERPAID: '입금 수량이 주문 금액보다 부족합니다.',
    ORDER_EXPIRED: '시세 고정 유효시간(15분)이 만료되었습니다. 새 주문을 생성해주세요.',
    ORDER_LIMIT_REACHED: '진행 중인 대기 주문이 최대(5건)에 도달했습니다.'
  };

  function el(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = String(text);
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function errorText(err) {
    if (Object.hasOwn(ERROR_MESSAGES, err?.code)) return interfaceCopy(ERROR_MESSAGES[err.code]);
    return window.WebNovelsAuth?.message?.(err) || err?.message || '요청을 처리하지 못했습니다.';
  }

  const networkNames = { ETH: 'Ethereum Mainnet', BSC: 'BNB Smart Chain', AVAX_C: 'Avalanche C-Chain', SOLANA: 'Solana Mainnet', TRON: 'Tron Mainnet' };
  const label = (key, fallback) => window.ReaderI18n?.t('static.' + key) || fallback;

  function depositInstructions(parent, order) {
    const card = el(parent, 'section', null, 'crypto-deposit-instructions');
    const fields = el(card, 'dl');
    function field(key, fallback, value) {
      el(fields, 'dt', label(key, fallback));
      el(fields, 'dd', value).dir = 'ltr';
    }
    field('depositNetwork', '입금 네트워크', networkNames[order.network] || order.network);
    field('depositAmount', '정확한 입금 수량', order.expectedAmountDecimal + ' ' + order.currency);
    field('depositAddress', '수취 주소', order.treasuryAddress);
    if (order.expiresAt) field('depositUntil', '송금 기한', new Date(order.expiresAt).toLocaleTimeString(window.ReaderI18n?.locale(), {timeZoneName:'short'}));
    if (typeof window.qrcode === 'function') {
      const qr = window.qrcode(0, 'M');
      qr.addData(order.treasuryAddress, 'Byte');
      qr.make();
      const img = el(card, 'img');
      img.alt = label('depositQr', '수취 주소 QR코드');
      img.src = qr.createDataURL(5, 20);
      el(card, 'p', label('depositQrHelp', 'QR코드에는 주소만 담겨 있습니다. 연결한 지갑에서 위 네트워크와 수량을 확인하고 보내세요.'));
    }
  }

  function reset() {
    clearTimeout(refreshTimer);
    refreshTimer = null;
    window.clearInterval?.(countdownTimer);
    if (onVisibility) document.removeEventListener?.('visibilitychange', onVisibility);
    onVisibility = null;
    generation++;
    if (activeRoot) {
      activeRoot.replaceChildren();
      activeRoot.hidden = true;
    }
  }

  function formatUnitsApprox(krwAmount, price, decimals) {
    if (!price || price <= 0) return '—';
    const raw = krwAmount / price;
    return raw.toFixed(Math.min(6, Math.max(2, decimals === 6 ? 4 : 6)));
  }

  async function render(root, { isCurrent = () => true } = {}) {
    reset();
    if (!root) return;
    if (!enabled()) {
      root.hidden = true;
      return;
    }
    activeRoot = root;
    root.hidden = false;
    const seq = generation;
    const owner = window.WebNovelsAuth?.getActor()?.userId || null;
    const valid = () => seq === generation && enabled() && isCurrent() && window.WebNovelsAuth?.getActor()?.userId === owner;

    root.replaceChildren();
    const wrap = el(root, 'section', null, 'crypto-topup-section');
    const header = el(wrap, 'header', null, 'wallet-summary');
    const heading = el(header, 'div');
    copyLabel(heading, 'h1', '코인 포인트 충전 (No-PG)');

    if (!owner) {
      copyLabel(wrap, 'p', '회원 지갑 연결 및 포인트 충전을 위해 먼저 로그인해주세요.');
      return;
    }
    const status = copyLabel(heading, 'p', '실시간 코인 시세(KST)를 불러오는 중입니다.', 'text-muted small');
    status.setAttribute('role', 'status');
    const orderNotice = el(wrap, 'p', '', 'wallet-update');
    orderNotice.setAttribute('role', 'status');
    const pendingPanel = el(wrap, 'div', null, 'wallet-pending');
    pendingPanel.id = 'cryptoPendingOrders';
    pendingPanel.hidden = true;

    const flow=window.PurchaseReturn;
    const returnBox=flow?.current()?el(wrap,'div',null,'collection-quote'):null;
    function returnControls(){
      if(!returnBox)return;
      returnBox.replaceChildren();
      const intent=flow.current();
      returnBox.hidden=!intent;
      if(!intent)return;
      const back=el(returnBox,'button',flow.text('back')+(intent.episode?' · #'+intent.episode:''),'btn btn-outline');
      back.type='button';back.onclick=()=>{if(valid())flow.back();};
      el(returnBox,'p',intent.order?flow.text('note')+' · '+intent.order:flow.text('start'),'small');
      const stop=el(returnBox,'button',flow.text('stop'),'btn btn-ghost');
      stop.type='button';stop.onclick=()=>{if(valid()){flow.cancel();returnControls();}};
    }
    returnControls();
    // Use the server's clock even if the reader's wall clock is set incorrectly.
    const elapsed = () => window.performance?.now() ?? Date.now();
    let timeBase = Date.now() - elapsed();
    const now = () => timeBase + elapsed();
    function syncTime(response) {
      if (Number.isFinite(response.serverTime)) timeBase = response.serverTime - elapsed();
    }
    const isOpen = order => order.status === 'PENDING' && Date.parse(order.expiresAt) > now();
    let quotes;
    let summary;
    let checkedAt;
    try {
      summary = await window.WebNovelsAuth.api('/api/v2/crypto/summary');
      if(!valid()||flow?.reconcile(summary))return;
      syncTime(summary);
      checkedAt = now();
      const qRes = await fetch('/api/v2/crypto/quotes', { credentials: 'omit', cache: 'no-store' });
      quotes = await qRes.json();
      if (!qRes.ok) throw Object.assign(Error(quotes.error || 'PRICE_ORACLE_UNAVAILABLE'), { code: quotes.error });
    } catch (err) {
      if (!valid()) return;
      status.textContent = errorText(err);
      if (!summary) {
        refreshTimer = setTimeout(() => { if (valid()) void render(root, {isCurrent}); }, 15000);
        return;
      }
      // A missing price feed must not hide existing orders or stop deposit checks.
      quotes = {assets: [], tiers: [], prices: {}};
    }
    if (!valid()) return;

    const locale = window.ReaderI18n?.locale?.() || 'en';
    const kstTime = new Intl.DateTimeFormat(locale, {dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Seoul'});
    const formatKst = value => Number.isFinite(Date.parse(value)) ? kstTime.format(new Date(value)) : '—';
    if (quotes.quotedAtKst) writeCopy(status, '시세 기준(KST) {time}', {time: formatKst(quotes.quotedAtKst)});
    quotes.assets=(quotes.assets||[]).filter(a=>a.network!=='BSC');
    if(!quotes.assets.length)status.textContent=interfaceCopy('현재 충전 가능한 자산의 시세가 없습니다. 잠시 후 다시 확인해 주세요.');
    const language=(window.ReaderI18n?.locale?.()||'ko').split('-')[0];
    const networkWarning={
      en:'Do not send via BNB Smart Chain (BEP-20). Use only the network shown on your order.',
      ko:'BNB Smart Chain(BEP-20)으로 보내지 마세요. 주문에 표시된 네트워크만 사용하세요.',
      ja:'BNB Smart Chain（BEP-20）には送金せず、注文に表示されたネットワークを使用してください。',
      zh:'请勿通过 BNB Smart Chain（BEP-20）转账。仅使用订单所示网络。',
      ar:'لا ترسل عبر BNB Smart Chain (BEP-20). استخدم الشبكة المحددة في الطلب فقط.'
    };
    el(wrap,'p',networkWarning[language]||networkWarning.en,'reserve-warning');
    // This history entry remembers only the selection. Wallet ownership always comes from the server.
    const saved = window.history?.state?.walletSelection;
    const openOrders = (summary.recentOrders || []).filter(isOpen);
    const resume = openOrders.find(order => order.id === flow?.current()?.order) || openOrders[0];
    const choice = saved?.owner === owner ? saved :
      resume && { tier: resume.tierCode, asset: resume.assetCode };
    function rememberSelection(value) {
      try {
        const state = {...window.history.state};
        if (value) state.walletSelection = {owner, tier: tierSelect.value, asset: assetSelect.value};
        else delete state.walletSelection;
        window.history.replaceState(state, '');
      } catch { /* The mounted form also keeps the selection when history is unavailable. */ globalThis.window?.recordUiFallback?.('wallet-resume'); }
    }
    const selectedTier = choice ? quotes.tiers.find(t => t.code === choice.tier)
      : quotes.tiers.find(t => t.recommended) || quotes.tiers[0];
    const delayed = asset => summary.watchDelayedNetworks?.includes(asset.network) ||
      (asset.code === 'ETH_ETH' && summary.ethNativeWatchReady !== true);
    let busy = false;
    let orderRevision = 0, unavailable = false;

    const number = value => Number(value).toLocaleString(locale);
    const balCard = el(header, 'div', null, 'wallet-balance');
    copyLabel(balCard, 'span', '내 보유 포인트 잔액:');
    const balValue = el(balCard, 'strong', number(summary.balance || 0) + 'P');
    balValue.dir = 'ltr';

    const newOrderTitle = copyLabel(wrap, 'h2', '새 충전 주문', 'wallet-new-heading');
    const checkout = el(wrap, 'div', null, 'wallet-checkout');
    checkout.hidden = !quotes.assets.length;
    const controls = el(checkout, 'div', null, 'wallet-fields');
    copyLabel(controls, 'label', '충전 금액 티어 선택', 'small').htmlFor = 'cryptoTierSelect';
    const tierSelect = el(controls, 'select', null, 'form-control');
    tierSelect.id = 'cryptoTierSelect';
    for (const t of quotes.tiers) {
      const opt = el(tierSelect, 'option');
      const bonus = t.bonusPoints > 0 && t.basePoints > 0 ? ' (+' + number(t.bonusPoints / t.basePoints * 100) + '%)' : '';
      const tierText = '₩' + number(t.krwAmount) + ' · ' + number(t.totalPoints) + 'P' + bonus;
      if (t.recommended) writeCopy(opt, '{tier} · 추천', {tier:tierText});
      else opt.textContent = tierText;
      opt.value = t.code;
    }
    tierSelect.value = selectedTier?.code || '';
    const currentTier = () => quotes.tiers.find(t => t.code === tierSelect.value);

    copyLabel(controls, 'label', '결제 코인 및 네트워크 선택', 'small').htmlFor = 'cryptoAssetSelect';
    const assetSelect = el(controls, 'select', null, 'form-control');
    assetSelect.id = 'cryptoAssetSelect';
    const selectedRate = el(controls, 'small', '', 'text-muted');
    selectedRate.id = 'cryptoSelectedRate';
    selectedRate.dir = 'ltr';
    assetSelect.setAttribute('aria-describedby', selectedRate.id);
    const assetLabel = asset => asset.label + (delayed(asset) ? interfaceCopy(' · 입금 확인 지연') : '');
    const linkedTo = a => (summary.linkedWallets || []).some(w => w.chain === a.chain);
    const firstAvailable = choice ? quotes.assets.find(a => a.code === choice.asset && !delayed(a))
      : quotes.assets.find(a => !delayed(a) && linkedTo(a)) || quotes.assets.find(a => !delayed(a));
    for (const a of quotes.assets) {
      const opt = el(assetSelect, 'option', assetLabel(a));
      opt.disabled = !!delayed(a);
      opt.value = a.code;
      if (a === firstAvailable) opt.selected = true;
    }

    assetSelect.value = firstAvailable?.code || '';
    const selectedAsset = () => quotes.assets.find(a => a.code === assetSelect.value);
    const preview = el(checkout, 'div', null, 'wallet-estimate');
    const previewAmount = el(preview, 'strong', '');
    const previewTreasury = el(preview, 'p', '', 'small text-muted');
    const previewWallet = el(preview, 'p', '', 'small');
    const linkBox = el(preview, 'div', null, 'wallet-checkout-link');
    const notice = el(linkBox, 'p', label('walletSignNotice', 'Sign to verify address ownership. This does not authorize a transfer.'), 'small');
    notice.id = 'cryptoLinkNotice';
    notice.setAttribute('data-i18n', 'static.walletSignNotice');
    const connectBtn = copyLabel(linkBox, 'button', '브라우저 지갑 연결', 'btn btn-primary');
    connectBtn.type = 'button';
    connectBtn.id = 'cryptoLinkWallet';
    connectBtn.setAttribute('aria-describedby', notice.id);
    const qrBox = el(linkBox, 'div');
    const pairing = window.WebNovelsPairing;
    const qrBtn = pairing?.ready() ? pairing.mount(qrBox, () => connect(true), true) : null;
    if (qrBtn) {
      qrBtn.id = 'cryptoLinkWalletQr';
      qrBtn.setAttribute('aria-describedby', notice.id);
    }
    const linkingEnabled = () => window.WEBNOVELS_CONFIG?.walletAuthEnabled === true && !!window.WebNovelsWallet?.linkWallet;

    const updatePreview = () => {
      const tier = currentTier();
      const asset = selectedAsset();
      if (!asset || !tier) {
        selectedRate.textContent = previewTreasury.textContent = previewWallet.textContent = '';
        previewAmount.textContent = interfaceCopy('충전 금액과 사용 가능한 네트워크를 선택하세요.');
        return;
      }
      const price = quotes.prices[asset.currency];
      selectedRate.textContent = price > 0 ? '1 ' + asset.currency + ' = ₩' + number(price) : '—';
      const linked = (summary.linkedWallets || []).filter(w => w.chain === asset.chain);
      writeCopy(previewAmount, '예상 입금 {amount} · {points}P 지급', {
        amount: formatUnitsApprox(tier.krwAmount, price, asset.decimals) + ' ' + asset.currency,
        points: number(tier.totalPoints)
      });
      previewTreasury.textContent = interfaceCopy('정확한 입금 수량과 수취 주소는 충전 주문을 만들면 표시됩니다.');
      if (linked.length) writeCopy(previewWallet, '내 발신 지갑 ({chain}) · {wallet}', {chain:asset.chain, wallet:linked.map(w => w.addressDisplay).join(', ')});
      else if (linkingEnabled()) writeCopy(previewWallet, '주문에 사용할 {chain} 지갑을 연결하세요.', {chain:networkNames[asset.network] || asset.chain});
      else previewWallet.textContent = interfaceCopy('지갑 연결 기능이 아직 활성화되지 않았습니다.');
    };

    const actionFeedback = el(preview, 'p', '', 'small');
    actionFeedback.setAttribute('role', 'status');

    const createBtn = copyLabel(preview, 'button', '시세 고정 충전 주문 생성 (15분 유효)', 'btn btn-primary');
    const canOrder = () => {
      const asset = selectedAsset();
      return !unavailable && !!currentTier() && !!asset && !delayed(asset) && linkedTo(asset);
    };
    function updateControls() {
      const asset = selectedAsset();
      linkBox.hidden = !currentTier() || !asset || linkedTo(asset) || delayed(asset) || !linkingEnabled();
      connectBtn.disabled = busy || unavailable || linkBox.hidden;
      if (qrBtn) qrBtn.disabled = connectBtn.disabled;
      tierSelect.disabled = assetSelect.disabled = busy;
      createBtn.hidden = !linkBox.hidden;
      createBtn.disabled = busy || !canOrder();
    }
    tierSelect.onchange = assetSelect.onchange = () => {
      if (!valid() || busy) return;
      rememberSelection(true);
      actionFeedback.textContent = '';
      updatePreview();
      updateControls();
    };
    connectBtn.onclick = () => connect(false);
    createBtn.type = 'button';
    createBtn.id = 'cryptoCreateOrderBtn';
    updatePreview();
    updateControls();

    const verifyBox = el(wrap, 'div', null, 'glass-panel p-4 mb-3');
    copyLabel(verifyBox, 'h3', '입금 트랜잭션(txHash) 온체인 검증', 'small');
    const orderSelect = el(verifyBox, 'select', null, 'form-control mb-2');
    orderSelect.id = 'cryptoPendingOrderSelect';
    const txInput = el(verifyBox, 'input', null, 'form-control mb-2');
    txInput.id = 'cryptoTxHashInput';
    txInput.type = 'text';
    txInput.placeholder = interfaceCopy('전송 완료된 txHash를 입력하세요');
    const verifyBtn = copyLabel(verifyBox, 'button', '입금 확인 및 포인트 지급', 'btn btn-outline');
    verifyBtn.type = 'button';
    verifyBtn.id = 'cryptoVerifyTxBtn';

    const ordersList = el(wrap, 'div', null, 'wallet-orders');
    const tracked = o => Date.parse(o.createdAt) >= Date.parse(summary.watchStartedAt?.[o.network]);
    function applySummary(latest) {
      syncTime(latest);
      checkedAt = now();
      summary = latest;
      unavailable = false;
      for (const [i, asset] of quotes.assets.entries()) {
        const opt = assetSelect.children[i];
        opt.disabled = !!delayed(asset);
        opt.textContent = assetLabel(asset);
      }
      balValue.textContent = number(summary.balance || 0) + 'P';
      updatePreview();
      updateControls();
    }
    async function connect(useQr) {
      const asset = selectedAsset();
      if (!valid() || busy || unavailable || !linkingEnabled() || !currentTier() || !asset || delayed(asset) || linkedTo(asset)) return;
      busy = true;
      orderRevision++;
      rememberSelection(true);
      updateControls();
      actionFeedback.textContent = label('signing', 'Approve the ownership message in your wallet.');
      let verified = false;
      let confirmed = false;
      try {
        // A null label links a sending address without renaming it or selecting it as the profile wallet.
        const result = await window.WebNovelsWallet.linkWallet(asset.chain, null, {
          network: useQr ? asset.network : undefined, reportErrors: true, matches: valid
        });
        if (!valid()) return;
        const wallet = result?.wallet;
        verified = !!(wallet?.id && wallet.verifiedAt && wallet.chain === asset.chain);
        if (!verified) throw Error('WALLET_MISMATCH');
        const latest = await window.WebNovelsAuth.api('/api/v2/crypto/summary');
        if (!valid()) return;
        applySummary(latest);
        confirmed = latest.linkedWallets?.some(w => w.id === wallet.id && w.chain === asset.chain);
        if (!confirmed) throw Error('WALLET_NOT_CONFIRMED');
        actionFeedback.textContent = interfaceCopy('지갑 소유 확인이 완료되었습니다.');
      } catch (error) {
        if (!valid()) return;
        if (verified) {
          unavailable = true;
          actionFeedback.textContent = interfaceCopy('인증된 지갑을 다시 확인하고 있습니다. 잠시 기다려 주세요.');
        } else {
          actionFeedback.textContent = window.WebNovelsWallet.explain(error);
          if (error?.code === 'WALLET_PROVIDER_NOT_FOUND') pairing?.offer(qrBox, asset.chain);
        }
      } finally {
        busy = false;
        if (valid()) {
          updateControls();
          renderOrders();
          if (confirmed && canOrder()) createBtn.focus?.();
        }
      }
    }
    const syncBar = el(pendingPanel, 'div', null, 'wallet-sync');
    const lastChecked = el(syncBar, 'span', '', 'small text-muted');
    const checkBtn = copyLabel(syncBar, 'button', '상태 확인', 'btn btn-outline btn-sm');
    checkBtn.type = 'button';
    checkBtn.id = 'cryptoRefreshOrders';
    const cards = el(pendingPanel, 'div', null, 'wallet-pending-cards');
    const counters = [];
    const historyLabels = {
      CREDITED: '충전 완료', EXPIRED: '주문 기한 만료', CANCELLED: '충전 취소',
      UNMATCHED_REVIEW: '검토 중', PENDING: '주문 기한 만료'
    };
    let refreshing = false;
    let previousView = '';

    function showLastCheck() {
      if (unavailable) {
        lastChecked.textContent = interfaceCopy('확인 불가');
        return;
      }
      const time = new Date(checkedAt).toLocaleTimeString(locale);
      writeCopy(lastChecked, '입금 상태 확인 {time}', {time});
    }

    async function refreshOrders() {
      if (!valid() || refreshing) return;
      clearTimeout(refreshTimer);
      if (busy || document.hidden) {
        refreshTimer = setTimeout(refreshOrders, 15000);
        return;
      }
      refreshing = true;
      checkBtn.disabled = true;
      lastChecked.textContent = interfaceCopy('확인 중');
      const revision = orderRevision;
      try {
        const latest = await window.WebNovelsAuth.api('/api/v2/crypto/summary');
        if (!valid() || busy || revision !== orderRevision) return;
        const credited = (latest.recentOrders || []).filter(order =>
          order.status === 'CREDITED' && summary.recentOrders?.some(old =>
            old.id === order.id && ['PENDING', 'EXPIRED', 'UNMATCHED_REVIEW'].includes(old.status)));
        if (unavailable) orderNotice.textContent = interfaceCopy('입금 확인 연결이 복구되었습니다.');
        applySummary(latest);
        if (credited.length) {
          const points = credited.reduce((sum, order) => sum + Number(order.totalPoints), 0);
          writeCopy(orderNotice, '입금 확인 완료 · {points}P 지급', {points: number(points)});
        }
      } catch {
        if (valid() && !busy && revision === orderRevision) {
          unavailable = true;
          updateControls();
          orderNotice.textContent = interfaceCopy('입금 상태를 확인할 수 없습니다. 다시 송금하지 마세요. 자동으로 재조회합니다.');
        }
      } finally {
        refreshing = false;
        if (valid()) {
          checkBtn.disabled = false;
          renderOrders();
        }
      }
    }
    checkBtn.onclick = refreshOrders;

    function updateTimers(time = now()) {
      if (!valid()) {
        if (generation === seq) reset();
        return;
      }
      for (const {deadline, node} of counters) {
        const seconds = Math.ceil((deadline - time) / 1000);
        if (seconds <= 0) {
          orderNotice.textContent = interfaceCopy('송금 기한이 지났습니다. 이미 송금했다면 다시 보내지 마세요.');
          renderOrders();
          return;
        }
        const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
        node.textContent = minutes + ':' + String(seconds % 60).padStart(2, '0');
      }
    }

    function pendingCard(order, expanded) {
      const card = el(cards, 'details', null, 'wallet-pending-card');
      card.open = expanded;
      const title = el(card, 'summary');
      const overview = el(title, 'span', null, 'wallet-order-label');
      const asset = quotes.assets.find(a => a.network === order.network && a.currency === order.currency);
      const paused = unavailable || order.network === 'BSC' || !asset || delayed(asset) ||
        !order.treasuryAddress || !order.expectedAmountDecimal;
      copyLabel(overview, 'strong', paused ? '입금 감시 지연' : '입금 대기');
      const amount = order.krwAmount ? '₩' + number(order.krwAmount) + ' · ' : '';
      el(overview, 'span', amount + number(order.totalPoints) + 'P · ' + order.currency + ' · ' +
        (networkNames[order.network] || order.network)).dir = 'ltr';
      const clock = el(title, 'span', null, 'wallet-clock');
      copyLabel(clock, 'span', '남은 송금 시간', 'small');
      const timer = el(clock, 'strong');
      timer.dir = 'ltr';
      timer.setAttribute('role', 'timer');
      timer.setAttribute('aria-live', 'off');
      counters.push({node:timer, deadline:Date.parse(order.expiresAt)});

      if (order.network === 'BSC') {
        el(card, 'p', networkWarning[language] || networkWarning.en, 'reserve-warning');
      } else if (paused) {
        copyLabel(card, 'p', '입금 확인이 지연되고 있습니다. 추가 송금하지 마세요. 이미 보냈다면 자동 확인을 기다리거나 문의해 주세요.', 'reserve-warning');
      } else {
        depositInstructions(card, order);
        if (tracked(order)) copyLabel(card, 'p', '입금 확정 후 포인트가 자동 반영됩니다.', 'small');
      }
      const intent = flow?.current();
      if (intent && intent.order !== String(order.id)) {
        const choose = el(card, 'button', flow.text('choose'), 'btn btn-outline btn-sm');
        choose.type = 'button';
        choose.onclick = () => {
          if (valid() && isOpen(order)) { flow.bind(order); renderOrders(); }
        };
      }
      return card;
    }

    const openCards = new Map();
    function renderOrders() {
      if (!valid()) return;
      if (flow?.reconcile(summary)) {
        if (generation === seq) reset();
        return;
      }
      const orders = summary.recentOrders || [];
      const renderTime = now();
      const active = orders.filter(order => order.status === 'PENDING' && Date.parse(order.expiresAt) > renderTime);
      const bound = flow?.current()?.order;
      const needsCheck = unavailable || active.length || orders.some(order => order.status === 'UNMATCHED_REVIEW');
      clearTimeout(refreshTimer);
      refreshTimer = null;
      if (needsCheck || bound || quotes.assets.some(delayed) || orders.some(o => o.status === 'PENDING' && tracked(o))) {
        refreshTimer = setTimeout(refreshOrders, needsCheck ? 15000 : 60000);
      }
      if (!refreshing) showLastCheck();
      // Keep the QR, keyboard focus and expanded orders intact on unchanged responses.
      const view = JSON.stringify([orders, active.map(o => o.id), bound, unavailable,
        summary.watchStartedAt, summary.watchDelayedNetworks, summary.ethNativeWatchReady]);
      if (view === previousView) return;
      previousView = view;
      returnControls();
      const manual = orders.filter(o => o.status === 'PENDING' && !tracked(o));
      const selectedOrder = orderSelect.value;
      orderSelect.replaceChildren();
      for (const order of manual) {
        const opt = el(orderSelect, 'option', order.expectedAmountDecimal + ' ' + order.currency +
          ' (' + order.network + ') → ' + number(order.totalPoints) + 'P');
        opt.value = order.id;
      }
      if (manual.some(o => o.id === selectedOrder)) orderSelect.value = selectedOrder;
      verifyBox.hidden = !manual.length;
      verifyBtn.disabled = !manual.length;

      pendingPanel.hidden = !active.length;
      newOrderTitle.hidden = !active.length || checkout.hidden;
      const expanded = new Map();
      for (const [id, card] of openCards) expanded.set(id, card.open);
      openCards.clear();
      cards.replaceChildren();
      counters.length = 0;
      window.clearInterval?.(countdownTimer);
      const primary = active.find(o => o.id === bound) || active[0];
      for (const order of active) {
        const open = expanded.get(order.id) ?? (order === primary);
        openCards.set(order.id, pendingCard(order, open));
      }
      if (active.length) {
        updateTimers(renderTime);
        countdownTimer = window.setInterval?.(updateTimers, 1000);
      }

      ordersList.replaceChildren();
      const history = orders.filter(order => !active.includes(order));
      ordersList.hidden = !history.length && !!active.length;
      if (!orders.length) {
        copyLabel(ordersList, 'p', '생성된 코인 충전 주문이 없습니다.', 'text-muted small');
        return;
      }
      if (history.length) copyLabel(ordersList, 'h2', '최근 코인 충전 주문 내역', 'small');
      for (const order of history.slice(0, 10)) {
        const row = el(ordersList, 'div', null, 'wallet-history-row');
        const unknownDeadline = order.status === 'PENDING' && !Number.isFinite(Date.parse(order.expiresAt));
        const state = unknownDeadline ? '확인 불가' : historyLabels[order.status] || '확인 대기';
        el(row, 'span', formatKst(order.quotedAtKst) + ' KST · ' + (order.expectedAmountDecimal || '—') +
          ' ' + order.currency + ' (' + order.network + ') · ' + number(order.totalPoints) + 'P', 'small');
        copyLabel(row, 'strong', state, 'small');
        if (unknownDeadline) {
          copyLabel(row, 'p', '입금 확인이 지연되고 있습니다. 추가 송금하지 마세요. 이미 보냈다면 자동 확인을 기다리거나 문의해 주세요.', 'small');
        }
      }
    }
    onVisibility = () => {
      if (!valid() || document.hidden) return;
      updateTimers();
      if (refreshTimer != null) void refreshOrders();
    };
    document.addEventListener?.('visibilitychange', onVisibility);
    renderOrders();

    createBtn.onclick = async () => {
      if (!valid() || busy || !canOrder()) return;
      orderRevision++;
      busy = true;
      updateControls();
      actionFeedback.textContent = interfaceCopy('KST 시세를 고정하여 주문을 생성 중입니다...');
      try {
        const res = await window.WebNovelsAuth.api('/api/v2/crypto/orders', {
          method: 'POST',
          body: JSON.stringify({ tierCode: tierSelect.value, assetCode: assetSelect.value })
        });
        if (!valid()) return;
        syncTime(res);
        checkedAt = now();
        rememberSelection(false);
        if(flow?.current()&&!flow.current().order)flow.bind(res.order);
        summary.recentOrders = [res.order, ...(summary.recentOrders || [])];
        renderOrders();
        actionFeedback.textContent = '';
        orderNotice.textContent = interfaceCopy('주문이 생성되었습니다.');
        const card = openCards.get(res.order.id);
        if (card) {
          card.open = true;
          card.querySelector?.('summary')?.focus();
          card.scrollIntoView?.({block:'nearest'});
        }
      } catch (err) {
        if (!valid()) return;
        actionFeedback.textContent = errorText(err);
        if (err?.code === 'MEMBER_WALLET_REQUIRED') {
          try {
            const latest = await window.WebNovelsAuth.api('/api/v2/crypto/summary');
            if (valid()) applySummary(latest);
          } catch {
            if (valid()) unavailable = true;
          }
          if (valid()) renderOrders();
        }
      } finally {
        busy = false;
        if (valid()) updateControls();
      }
    };

    verifyBtn.onclick = async () => {
      if (!valid() || busy) return;
      const orderId = orderSelect.value;
      const txHash = txInput.value.trim();
      if (!orderId || txHash.length < 16) {
        actionFeedback.textContent = interfaceCopy('대기 중인 주문과 유효한 txHash를 입력해주세요.');
        return;
      }
      busy = true;
      orderRevision++;
      updateControls();
      verifyBtn.disabled = true;
      actionFeedback.textContent = interfaceCopy('블록체인 입금 내역과 발신 지갑을 검증하는 중입니다...');
      try {
        const res = await window.WebNovelsAuth.api('/api/v2/crypto/orders/verify', {
          method: 'POST',
          body: JSON.stringify({ orderId, txHash })
        });
        if (!valid()) return;
        const latest = await window.WebNovelsAuth.api('/api/v2/crypto/summary');
        if (!valid()) return;
        applySummary(latest);
        renderOrders();
        actionFeedback.textContent = res.status === 'CREDITED'
          ? `입금 확인 완료: ${Number(res.pointsCredited || 0).toLocaleString('ko-KR')}P가 지급되었습니다.`
          : interfaceCopy('발신 지갑이 회원 연결 지갑과 달라 관리자 미매칭 검토 대기열에 접수되었습니다.');
      } catch (err) {
        if (valid()) actionFeedback.textContent = errorText(err);
      } finally {
        busy = false;
        if (valid()) { updateControls(); renderOrders(); }
      }
    };
  }

  window.CryptoWalletTopup = { render, reset };
})();
