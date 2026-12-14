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
    if (!(Date.parse(order.expiresAt) > Date.now())) {
      el(parent, 'p', label('depositExpired', '주문 유효시간이 지났습니다. 추가로 송금하려면 새 주문을 만드세요.'));
      return;
    }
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
    let quotes;
    let summary;
    try {
      summary = await window.WebNovelsAuth.api('/api/v2/crypto/summary');
      if(!valid()||flow?.reconcile(summary))return;
      const qRes = await fetch('/api/v2/crypto/quotes', { credentials: 'omit', cache: 'no-store' });
      quotes = await qRes.json();
      if (!qRes.ok) throw Object.assign(Error(quotes.error || 'PRICE_ORACLE_UNAVAILABLE'), { code: quotes.error });
    } catch (err) {
      if(valid()&&flow?.current()?.order)refreshTimer=setTimeout(()=>{if(valid())void render(root,{isCurrent});},15000);
      if (valid()) status.textContent = errorText(err);
      return;
    }
    if (!valid()) return;

    const locale = window.ReaderI18n?.locale?.() || 'en';
    const kstTime = new Intl.DateTimeFormat(locale, {dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Seoul'});
    const formatKst = value => Number.isFinite(Date.parse(value)) ? kstTime.format(new Date(value)) : '—';
    writeCopy(status, '시세 기준(KST) {time}', {time: formatKst(quotes.quotedAtKst)});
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
    const choice = saved?.owner === owner ? saved : null;
    function rememberSelection(value) {
      try {
        const state = {...window.history.state};
        if (value) state.walletSelection = {owner, tier: tierSelect.value, asset: assetSelect.value};
        else delete state.walletSelection;
        window.history.replaceState(state, '');
      } catch { /* The mounted form also keeps the selection when history is unavailable. */ }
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

    const checkout = el(wrap, 'div', null, 'wallet-checkout');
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
    async function refreshOrders() {
      if (!valid()) return;
      if (!busy && !document.hidden) {
        const revision = orderRevision;
        try {
          const latest = await window.WebNovelsAuth.api('/api/v2/crypto/summary');
          if (!valid()) return;
          if (!busy && revision === orderRevision) {
            const credited=(latest.recentOrders||[]).filter(o=>o.status==='CREDITED'&&summary.recentOrders?.some(old=>old.id===o.id&&old.status==='PENDING'));
            if(unavailable)actionFeedback.textContent=interfaceCopy('입금 확인 연결이 복구되었습니다.');
            applySummary(latest);
            if(credited.length)actionFeedback.textContent=interfaceCopy('입금 확인 완료 · ')+credited.reduce((n,o)=>n+Number(o.totalPoints),0).toLocaleString('ko-KR')+interfaceCopy('P 지급');
          }
        } catch {
          if(valid()&&!busy&&revision===orderRevision){
            unavailable=true;updateControls();
            actionFeedback.textContent=interfaceCopy('입금 상태를 확인할 수 없습니다. 다시 송금하지 마세요. 자동으로 재조회합니다.');
          }
        }
      }
      if (valid()) renderOrders();
    }

    const renderOrders = () => {
      ordersList.replaceChildren();
      orderSelect.replaceChildren();
      if(valid()&&flow?.reconcile(summary))return;
      returnControls();
      const orders = summary.recentOrders || [];
      clearTimeout(refreshTimer);
      const waiting = orders.filter(o => o.status === 'PENDING');
      const pending = waiting.filter(o => !tracked(o));
      verifyBox.hidden = !pending.length;
      if (unavailable||waiting.some(tracked)||waiting.some(o=>String(o.id)===flow?.current()?.order)) refreshTimer = setTimeout(refreshOrders, 15000);
      else if(flow?.current()?.order||quotes.assets.some(delayed))refreshTimer=setTimeout(refreshOrders,60000);
      for (const o of pending) {
        const opt = el(orderSelect, 'option', `${o.expectedAmountDecimal} ${o.currency} (${o.network}) → ${o.totalPoints.toLocaleString('ko-KR')}P`);
        opt.value = o.id;
      }
      verifyBtn.disabled = !pending.length;
      if (!orders.length) {
        copyLabel(ordersList, 'p', '생성된 코인 충전 주문이 없습니다.', 'text-muted small');
        return;
      }
      copyLabel(ordersList, 'h3', '최근 코인 충전 주문 내역', 'small');
      for (const o of orders.slice(0, 10)) {
        el(ordersList, 'p', `${formatKst(o.quotedAtKst)} KST · ${o.expectedAmountDecimal} ${o.currency} (${o.network}) · ${number(o.totalPoints)}${interfaceCopy('P · 상태:')} ${o.status}`, 'small');
        if (o.status === 'PENDING') {
          if(flow?.current()&&flow.current().order!==String(o.id)){
            const choose=el(ordersList,'button',flow.text('choose'),'btn btn-outline btn-sm');
            choose.type='button';choose.onclick=()=>{if(valid()){flow.bind(o);renderOrders();}};
          }
          const asset=quotes.assets.find(a=>a.network===o.network&&a.currency===o.currency);
          if(o.network==='BSC'){el(ordersList,'p',networkWarning[language]||networkWarning.en,'small');continue;}
          if(tracked(o)&&(unavailable||!asset||delayed(asset))){
            copyLabel(ordersList,'p','입금 확인이 지연되고 있습니다. 추가 송금하지 마세요. 이미 보냈다면 자동 확인을 기다리거나 문의해 주세요.','small');
            continue;
          }
          depositInstructions(ordersList, o);
          if (tracked(o)) copyLabel(ordersList, 'p', '입금 확정 후 포인트가 자동 반영됩니다.', 'small');
        }
      }
    };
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
        rememberSelection(false);
        if(flow?.current()&&!flow.current().order)flow.bind(res.order);
        summary.recentOrders = [res.order, ...(summary.recentOrders || [])];
        renderOrders();
        actionFeedback.textContent = tracked(res.order) ? interfaceCopy('주문이 생성되었습니다. 아래 입금 안내에 따라 보내면 자동으로 확인합니다.')
          : `주문이 생성되었습니다. ${res.order.expectedAmountDecimal} ${res.order.currency}를 ${res.order.treasuryAddress}로 전송한 뒤 txHash를 검증하세요.`;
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
