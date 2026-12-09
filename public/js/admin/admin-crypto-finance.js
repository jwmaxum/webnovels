/* Stage 46: Unified Admin Crypto Deposit, Live Quotes, Unmatched Queue & OP-16 Settlement Overview (zero innerHTML). */
(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  function copyLabel(...args) {
    const element = el(...args);
    element.setAttribute?.("data-global-copy","");
    return element;
  }


  let generation = 0;
  let activeRoot = null;
  let stopBalanceRefresh = () => {};
  const balanceNetworks = {
    TRX: ['TRON'], SOL: ['SOLANA'], AVAX: ['AVAX_C'], BNB: ['BSC'],
    USDT: ['ETH', 'AVAX_C', 'BSC', 'TRON', 'SOLANA'],
    USDC: ['ETH', 'AVAX_C', 'BSC', 'SOLANA'], ETH: ['ETH']
  };
  const networkLabels = { ETH: 'Ethereum', AVAX_C: 'Avalanche C-Chain', BSC: 'BNB Smart Chain', TRON: 'Tron', SOLANA: 'Solana' };

  const actor = () => window.WebNovelsAuth?.getActor?.();
  const enabled = () => window.WEBNOVELS_CONFIG?.adminCmsV2Enabled === true;
  const isSuperAdmin = () => actor()?.admin?.is_active !== false && actor()?.admin?.role === 'SUPER_ADMIN';

  function el(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = String(text);
    if (className) node.className = className;
    if (parent) parent.append(node);
    return node;
  }

  function btn(parent, label, onClick, primary = false) {
    const node = el(parent, 'button', label, primary ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm');
    node.type = 'button';
    node.onclick = onClick;
    return node;
  }

  function formatKrw(value) {
    const n = Number(value);
    return Number.isFinite(n) ? '₩' + n.toLocaleString('ko-KR') : '₩0';
  }

  function formatTime(value) {
    const ms = Date.parse(value || '');
    if (!Number.isFinite(ms)) return '-';
    try {
      return new Date(ms).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
    } catch {
      return String(value);
    }
  }

  function leave() {
    generation++;
    stopBalanceRefresh();
    stopBalanceRefresh = () => {};
    if (activeRoot) activeRoot.replaceChildren();
  }

  function reset() {
    leave();
    activeRoot = null;
  }

  function renderIsolationBanner(wrap, isolation) {
    const banner = el(wrap, 'aside', null, 'co-panel admin-isolation-banner');
    banner.setAttribute('aria-label', 'LIVE 및 TEST 환경 격리 안내');
    copyLabel(banner, 'strong', 'LIVE 금융/정산 보호 · TEST 샌드박스 격리 원칙');
    const flags = isolation?.activeTestFlags || {};
    const activeNames = [
      flags.pointsTestEnabled ? '포인트 TEST' : null,
      flags.chargingTestEnabled ? '충전 TEST' : null,
      flags.settlementsTestEnabled ? '정산 TEST' : null
    ].filter(Boolean);
    const summaryText = activeNames.length
      ? `활성 TEST 플래그(${activeNames.join(', ')})는 [설정 › 제한된 시험 도구]에만 격리되며, 본 LIVE 온체인/정산 원장에 절대 합산되지 않습니다.`
      : '모든 TEST 모드가 비활성 상태이며, 본 LIVE 온체인/정산 관제는 독립된 원장만 조회합니다.';
    el(banner, 'p', summaryText, 'small text-muted');
  }

  function renderQuotesAndTreasuries(wrap, data, valid) {
    const sec = el(wrap, 'section', null, 'co-panel');
    copyLabel(sec, 'h4', '충전 수취 주소·네트워크별 잔액');
    copyLabel(sec, 'p', '아래 주소는 독자 충전용입니다. 작가에게 송금할 때는 승인된 정산 명세의 네트워크와 수령 주소를 확인하세요.', 'small');
    const treasuries = data.treasuryWallets || {};
    const tList = el(sec, 'dl', null, 'members-values');
    for (const [chain, addr] of [['TRON (TRX/TRC-20)', treasuries.TRON], ['SOLANA (SOL/SPL)', treasuries.SOLANA], ['EVM (AVAX/ETH/BNB)', treasuries.EVM]]) {
      el(tList, 'dt', chain);
      el(tList, 'dd', addr || interfaceCopy('미설정'));
    }
    el(sec, 'p', data.quotes?.quotedAtKst ? `시세 기준 (KST) ${data.quotes.quotedAtKst}` : interfaceCopy('실시간 시세 조회 대기 중'), 'small text-muted');
    const tableWrap = el(sec, 'div', null, 'cms-table-wrap');
    tableWrap.setAttribute('tabindex', '0');
    tableWrap.setAttribute('aria-label', '시세 및 네트워크별 관리 지갑 잔액');
    const table = el(tableWrap, 'table', null, 'members-table');
    const thead = el(el(table, 'thead'), 'tr');
    for (const h of ['통화', '원화 단가(KRW)', '출처', '관리 지갑 잔액']) el(thead, 'th', h).scope = 'col';
    const tbody = el(table, 'tbody');
    const cells = new Map();
    for (const [currency, chains] of Object.entries(balanceNetworks)) {
      const tr = el(tbody, 'tr');
      el(tr, 'th', currency).scope = 'row';
      el(tr, 'td', data.quotes?.prices?.[currency] ? formatKrw(data.quotes.prices[currency]) : interfaceCopy('시세 확인 중'));
      el(tr, 'td', data.quotes?.sources?.[currency] || '—');
      const cell = el(tr, 'td');
      const list = el(cell, 'ul', null, 'treasury-balance-list');
      for (const chain of chains) {
        const row = el(list, 'li');
        el(row, 'span', networkLabels[chain]);
        cells.set(currency + ':' + chain, {
          currency, amount: copyLabel(row, 'strong', '확인 중'), stamp: el(row, 'small')
        });
      }
    }
    refreshTreasury(sec, cells, () => valid() && isSuperAdmin());
  }

  function refreshTreasury(parent, cells, valid) {
    const note = copyLabel(parent, 'p', '온체인 확정 잔액을 조회하고 있습니다.', 'small text-muted');
    const refresh = btn(parent, '지갑 잔액 새로고침', load);
    const lastGood = new Map();
    let busy = false, timer;
    const visible = () => document.visibilityState !== 'hidden';
    const clear = () => window.clearTimeout?.(timer);
    const visibility = () => { if (visible()) void load(); else clear(); };
    document.addEventListener?.('visibilitychange', visibility);
    stopBalanceRefresh = () => { clear(); document.removeEventListener?.('visibilitychange', visibility); };
    async function load() {
      if (!valid() || !visible() || busy) return;
      clear(); busy = true; refresh.disabled = true;
      let balances = new Map();
      try {
        const result = await window.WebNovelsAuth.api('/api/v2/admin/cms/treasury-balances');
        if (!valid()) return;
        if (!Array.isArray(result?.balances) || !Number.isFinite(Date.parse(result.checkedAt))) throw Error('INVALID_BALANCES');
        balances = new Map(result.balances.filter(row => row?.status === 'OK' &&
          typeof row.balance === 'string' && /^\d{1,78}(\.\d{1,18})?$/.test(row.balance) &&
          Number.isFinite(Date.parse(row.observedAt))).map(row => [row.currency + ':' + row.network, row]));
        const verified = [...cells.keys()].filter(key => balances.has(key)).length;
        note.textContent = `온체인 확정 잔액 ${verified}/${cells.size}개 조회 · ${formatTime(result.checkedAt)} KST · 30초마다 갱신`;
      } catch (error) {
        if (!valid()) return;
        if (error?.status === 401 || error?.status === 403) lastGood.clear();
        note.textContent = interfaceCopy('온체인 잔액을 조회하지 못했습니다. 지갑 잔액 새로고침으로 다시 확인할 수 있습니다.');
      } finally {
        busy = false;
        if (valid()) {
          for (const [key, cell] of cells) {
            const verified = balances.get(key);
            if (verified) lastGood.set(key, verified);
            const row = verified || lastGood.get(key);
            cell.amount.textContent = row ? row.balance + ' ' + cell.currency : interfaceCopy('조회 불가');
            cell.stamp.textContent = row ? (verified ? interfaceCopy('확인 ') : interfaceCopy('갱신 실패 · 마지막 확인 ')) + formatTime(row.observedAt) + ' KST'
              + (verified && row.height ? ' · ' + (row.network === 'SOLANA' ? interfaceCopy('슬롯 ') : interfaceCopy('블록 ')) + row.height : '') : '';
          }
          refresh.disabled = false;
          if (visible()) timer = window.setTimeout?.(load, 30000);
        }
      }
    }
    void load();
  }

  function renderOrders(wrap, data) {
    const sec = el(wrap, 'section', null, 'co-panel');
    copyLabel(sec, 'h4', '2. 온체인 입금 주문 현황');
    const summary = Array.isArray(data.ordersByStatus) ? data.ordersByStatus : [];
    if (summary.length) {
      const list = el(sec, 'dl', null, 'members-values');
      for (const row of summary) {
        el(list, 'dt', `${row.status} (${row.count}건)`);
        el(list, 'dd', formatKrw(row.krwTotal));
      }
    } else {
      copyLabel(sec, 'p', '집계된 온체인 입금 주문이 없습니다.', 'small text-muted');
    }
    const orders = Array.isArray(data.recentOrders) ? data.recentOrders : [];
    if (!orders.length) return;
    const tableWrap = el(sec, 'div', null, 'cms-table-wrap');
    const table = el(tableWrap, 'table', null, 'members-table');
    const thead = el(el(table, 'thead'), 'tr');
    for (const h of ['주문 ID', '티어 / 포인트', '네트워크 / 수량', '상태', '생성 시각']) el(thead, 'th', h).scope = 'col';
    const tbody = el(table, 'tbody');
    for (const o of orders) {
      const tr = el(tbody, 'tr');
      el(tr, 'td', o.id);
      el(tr, 'td', `${formatKrw(o.krwAmount)} (${Number(o.totalPoints || 0).toLocaleString('ko-KR')}P)`);
      el(tr, 'td', `${o.network} · ${o.expectedAmountDecimal} ${o.currency}`);
      el(tr, 'td', o.status);
      el(tr, 'td', formatTime(o.createdAt));
    }
  }

  function renderUnmatched(wrap, data, { isActive, reload, statusEl, pendingOnly = false }) {
    const sec = el(wrap, 'section', null, 'co-panel');
    const items = Array.isArray(data.unmatchedDeposits) ? data.unmatchedDeposits : [];
    const rows = pendingOnly ? items.filter(item => item.status === 'PENDING_REVIEW') : items;
    el(sec, 'h4', pendingOnly ? `미매칭 입금 ${rows.length}건 표시 · 최대 100건` : `3. 미매칭 입금 예외 관제함 (대기 ${Number(data.unmatchedPendingCount || 0)}건)`);
    if (!rows.length) {
      copyLabel(sec, 'p', '검토가 필요한 미매칭 입금이 없습니다.', 'small text-muted');
      return;
    }
    for (const item of rows) {
      const card = el(sec, 'article', null, 'co-panel');
      el(card, 'p', `[${item.status}] ${item.currency} (${item.network}) · tx: ${item.txHash}`);
      el(card, 'p', `송신지: ${item.fromAddress} · 수량(units): ${item.receivedUnits} · 사유: ${item.reason}`, 'small text-muted');
      if (item.status === 'PENDING_REVIEW') {
        const actions = el(card, 'div', null, 'members-actions');
        const resolve = async (decision) => {
          if (!isActive()) return;
          const noteInput = window.prompt?.(`미매칭 입금 ${decision === 'APPROVE' ? '승인(포인트 지급)' : '반려'} 사유 (3~500자):`);
          if (!noteInput || noteInput.trim().length < 3) return;
          statusEl.textContent = interfaceCopy('미매칭 입금 결정을 처리하는 중입니다…');
          try {
            await window.WebNovelsAuth.api('/api/v2/admin/crypto/unmatched', {
              method: 'POST',
              body: JSON.stringify({ unmatchedId: item.id, decision, note: noteInput.trim() })
            });
            if (!isActive()) return;
            await reload();
          } catch (err) {
            if (isActive()) statusEl.textContent = window.WebNovelsAuth?.message?.(err) || err?.message || interfaceCopy('처리 실패');
          }
        };
        btn(actions, '수동 승인(지급)', () => resolve('APPROVE'), true);
        btn(actions, '반려', () => resolve('REJECT'), false);
      }
    }
  }

  function renderFirstTopup(wrap, audit) {
    const section = el(wrap, 'section', null, 'co-panel');
    copyLabel(section, 'h4', '첫 충전 대조');
    const labels = {
      WAITING: '첫 확정 입금을 기다리고 있습니다.',
      OBSERVED: '입금이 관측되었습니다. 승인된 충전 주문을 기다리고 있습니다.',
      MATCHED: '확정 입금·회원 주문·포인트 장부가 일치합니다.',
      MISMATCH: '충전 기록이 일치하지 않습니다. 입금과 포인트 장부를 확인하세요.'
    };
    el(section, 'p', labels[audit?.status] || interfaceCopy('대조 결과를 불러올 수 없습니다.'));
    if (!audit?.orderId) return;
    el(section, 'p', interfaceCopy('주문 ') + audit.orderId + (audit.reviewed ? interfaceCopy(' · 관리자 승인 입금') : ''));
    el(section, 'p', interfaceCopy('주문 수량 ') + audit.expectedAmount + interfaceCopy(' / 실입금 ') + (audit.receivedAmount ?? interfaceCopy('미확인')) + ' ' + audit.currency);
    el(section, 'p', interfaceCopy('예정 ') + Number(audit.expectedPoints).toLocaleString('ko-KR') + interfaceCopy('P / 지급 ') + Number(audit.creditedPoints || 0).toLocaleString('ko-KR') + 'P');
  }

  async function renderDetected(wrap, valid, reload) {
    const section = el(wrap, 'section', null, 'co-panel');
    copyLabel(section, 'h4', '자동 감지 입금 검토');
    const status = copyLabel(section, 'p', '확정 입금을 조회하고 있습니다.', 'small');
    status.setAttribute('role', 'status');
    try {
      const { observations } = await window.WebNovelsAuth.api('/api/v2/crypto/observations');
      if (!valid()) return;
      status.textContent = observations.length ? `검토 대기 ${observations.length}건 표시 · 최대 100건` : interfaceCopy('검토할 확정 입금이 없습니다.');
      for (const item of observations) {
        const row = el(section, 'article', null, 'co-panel');
        el(row, 'strong', `${item.asset} · ${formatTime(item.confirmedAt)}`);
        el(row, 'p', `거래 ${item.txHash} · 보낸 주소 ${item.fromAddress || '확인 필요'}`);
        el(row, 'p', `최소 단위 입금량 ${item.receivedUnits} · 검토 사유 ${item.reason}`);
        const order = el(copyLabel(row, 'label', '대조한 충전 주문 ID'), 'input');
        const note = el(copyLabel(row, 'label', '검토 근거 (3~500자)'), 'input');
        note.maxLength = 500;
        let saving = false;
        async function decide(decision) {
          if (!valid() || saving) return;
          if (note.value.trim().length < 3 || (decision === 'APPROVE' && !order.value.trim())) {
            status.textContent = interfaceCopy('검토 근거를 입력하세요. 지급 시 대조한 주문 ID도 필요합니다.');
            return;
          }
          saving = true;
          try {
            await window.WebNovelsAuth.api('/api/v2/crypto/observations', { method:'POST', body:JSON.stringify({
              observationId:item.id, decision, note:note.value.trim(), ...(decision === 'APPROVE' ? {orderId:order.value.trim()} : {})
            }) });
            if (valid()) await reload();
          } catch (err) { if (valid()) status.textContent = window.WebNovelsAuth?.message?.(err) || interfaceCopy('처리하지 못했습니다.'); }
          finally { saving = false; }
        }
        btn(row, '주문에 포인트 지급', () => decide('APPROVE'), true);
        btn(row, '반려', () => decide('REJECT'));
      }
    } catch { if (valid()) status.textContent = interfaceCopy('자동 감지 입금 목록을 불러오지 못했습니다.'); }
  }

  function renderSettlements(wrap, data, onNavigate) {
    const sec = el(wrap, 'section', null, 'co-panel');
    copyLabel(sec, 'h4', '작가 정산 명세·조정 내역');
    const summary = Array.isArray(data.settlementsByStatus) ? data.settlementsByStatus : [];
    if (summary.length) {
      const list = el(sec, 'dl', null, 'members-values');
      for (const row of summary) {
        el(list, 'dt', `${row.status} (${row.count}건)`);
        el(list, 'dd', formatKrw(row.netPayableKrw));
      }
    } else {
      copyLabel(sec, 'p', '집계된 정산 명세서가 없습니다.', 'small text-muted');
    }
    const stmts = Array.isArray(data.recentStatements) ? data.recentStatements : [];
    if (stmts.length) {
      const tableWrap = el(sec, 'div', null, 'cms-table-wrap');
      const table = el(tableWrap, 'table', null, 'members-table');
      const thead = el(el(table, 'thead'), 'tr');
      for (const h of ['작가', '기준월', '수령 방식/통화', '실지급액', '상태', '지급 참조']) el(thead, 'th', h).scope = 'col';
      const tbody = el(table, 'tbody');
      for (const s of stmts) {
        const tr = el(tbody, 'tr');
        el(tr, 'td', `${s.authorPenName || s.authorId}`);
        el(tr, 'td', s.periodYm);
        el(tr, 'td', `${s.payoutMethod} · ${s.payoutCurrency}`);
        el(tr, 'td', formatKrw(s.netPayableKrw));
        el(tr, 'td', s.status);
        el(tr, 'td', s.payoutRef || '-');
      }
    }
    const recons = Array.isArray(data.recentReconciliations) ? data.recentReconciliations : [];
    if (recons.length) {
      el(sec, 'h5', `최근 소급 대사 기록 (${recons.length}건)`);
      for (const r of recons.slice(0, 10)) {
        el(sec, 'p', `${r.periodYm} · 작가 #${r.authorId} · ${r.sourceLedger} · 차액 ${formatKrw(r.deltaKrw)} · ${r.reasonRef}`, 'small');
      }
    }
    if (typeof onNavigate === 'function') {
      btn(sec, '작가 정산 승인/지급 화면으로 이동', () => onNavigate('/admin/finance?tab=payouts'), false);
    }
  }

  async function renderLifecycleStatus(wrap, isActive) {
    if (window.WEBNOVELS_CONFIG?.opsLifecycleV2Enabled !== true) return;
    const sec = el(wrap, 'section', null, 'co-panel');
    copyLabel(sec, 'h4', '5. 키 회전(v1→v2) · SMTP 아웃박스 · 탈퇴 법정 보존 현황');
    const info = copyLabel(sec, 'p', '운영 라이프사이클 상태를 불러오는 중입니다…', 'small text-muted');
    try {
      const [rot, outbox] = await Promise.all([
        window.WebNovelsAuth.api('/api/v2/admin/ops/key-rotation'),
        window.WebNovelsAuth.api('/api/v2/admin/ops/outbox')
      ]);
      if (!isActive()) return;
      info.textContent = interfaceCopy('운영 보안 키, 트랜잭션 알림 큐 및 탈퇴 비식별화 보존 원장 현황입니다.');
      const list = el(sec, 'dl', null, 'members-values');
      const ps = rot?.readiness?.providerSettings || {};
      const st = rot?.readiness?.authorSettlement || {};
      copyLabel(list, 'dt', '결제/인증 키 버전 (활성 / 복호화 허용)');
      el(list, 'dd', `${ps.activeVersion || '미설정'} (${(ps.readVersions || []).join(', ') || '없음'})`);
      copyLabel(list, 'dt', '정산 개인정보 키 버전 (활성 / 복호화 허용)');
      el(list, 'dd', `${st.activeVersion || '미설정'} (${(st.readVersions || []).join(', ') || '없음'})`);
      const ret = outbox?.retention || {};
      copyLabel(list, 'dt', '탈퇴 유예 / 비식별 완료 / 법정 보존 금고');
      el(list, 'dd', `유예 ${Number(ret.pendingWithdrawals || 0)}건 · 비식별 ${Number(ret.deidentifiedWithdrawals || 0)}건 · 보존 금고 ${Number(ret.legalVaultCount || 0)}건`);
      const countsText = (outbox?.counts || []).map(c => `${c.status}: ${c.count}건`).join(' · ') || '대기 0건';
      copyLabel(list, 'dt', 'SMTP 아웃박스 큐');
      el(list, 'dd', countsText);
    } catch (err) {
      if (isActive()) {
        info.textContent = window.WebNovelsAuth?.message?.(err) || err?.message || interfaceCopy('운영 라이프사이클 현황을 불러오지 못했습니다.');
      }
    }
  }

  async function render(root, { tab = 'payments', pendingOnly = false, isCurrent = () => true, onNavigate } = {}) {
    leave();
    if (!root) return;
    activeRoot = root;
    const turn = ++generation;
    const userId = actor()?.userId;
    const valid = () => turn === generation && actor()?.userId === userId && isCurrent() && root.isConnected !== false;

    root.replaceChildren();
    if (!enabled()) {
      copyLabel(root, 'p', '통합 금융/크립토 관제가 아직 활성화되지 않았습니다.');
      return;
    }
    if (!isSuperAdmin()) {
      copyLabel(root, 'p', '최고 관리자(SUPER_ADMIN)만 온체인 입금 및 정산 원장을 조회할 수 있습니다.');
      return;
    }

    const wrap = el(root, 'section', null, 'admin-crypto-finance');
    el(wrap, 'h3', pendingOnly ? interfaceCopy('입금 대조 대기') : tab === 'reconciliation' ? interfaceCopy('온체인 미매칭 입금·원장 대사 관제') : tab === 'refunds' ? interfaceCopy('크립토/포인트 환불·예외 관제') : interfaceCopy('온체인 입금·실시간 시세 관제'));
    const statusEl = el(wrap, 'p', pendingOnly ? interfaceCopy('대조할 입금을 불러오는 중입니다…') : interfaceCopy('온체인 입금·시세·정산 원장 현황을 불러오는 중입니다…'), 'text-muted small');
    statusEl.setAttribute('role', 'status');

    const reload = () => {
      if (!valid()) return;
      window.AdminOperations?.refreshFinance?.();
      return render(root, { tab, pendingOnly, isCurrent, onNavigate });
    };
    try {
      if (pendingOnly) {
        const { unmatched } = await window.WebNovelsAuth.api('/api/v2/admin/crypto/unmatched');
        if (!valid()) return;
        if (!Array.isArray(unmatched)) throw Error('INVALID_UNMATCHED_DEPOSITS');
        statusEl.textContent = '';
        renderUnmatched(wrap, { unmatchedDeposits: unmatched }, { isActive: valid, reload, statusEl, pendingOnly });
        await renderDetected(wrap, valid, reload);
        if (valid()) btn(wrap, '입금 대조 새로고침', reload);
        return;
      }
      const data = await window.WebNovelsAuth.api('/api/v2/admin/cms/crypto-finance');
      if (!valid()) return;
      statusEl.textContent = interfaceCopy('입금 및 정산 내역을 조회했습니다. 지갑 잔액은 네트워크별 확인 시각을 참고하세요.');
      renderIsolationBanner(wrap, data.testIsolation);
      renderFirstTopup(wrap, data.firstTopup);
      if (tab === 'reconciliation') {
        renderUnmatched(wrap, data, { isActive: valid, reload, statusEl });
        await renderDetected(wrap, valid, reload);
        if (!valid()) return;
        renderSettlements(wrap, data, onNavigate);
        renderQuotesAndTreasuries(wrap, data, valid);
      } else {
        renderQuotesAndTreasuries(wrap, data, valid);
        renderOrders(wrap, data);
        renderUnmatched(wrap, data, { isActive: valid, reload, statusEl });
        renderSettlements(wrap, data, onNavigate);
      }
      await renderLifecycleStatus(wrap, valid);
      if (!valid()) return;
      btn(wrap, '관제 현황 새로고침', reload, false);
    } catch (err) {
      if (valid()) {
        statusEl.textContent = window.WebNovelsAuth?.message?.(err) || err?.message || interfaceCopy('금융 관제 정보를 불러오지 못했습니다.');
        btn(wrap, '다시 불러오기', reload, false);
      }
    }
  }

  window.AdminCryptoFinance = Object.freeze({ enabled, render, leave, reset });
})();
