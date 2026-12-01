// Display the server's fixed Ethereum payout quote without rounding token units in the browser.
(function () {
  'use strict';
  const address = value => typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value);
  const states = {ISSUED:'산출 완료', PAYOUT_REQUESTED:'승인 대기', APPROVED:'송금 대기', PAID:'지급 완료', CANCELLED:'신청 취소'};
  const errors = {
    PAYOUT_WALLET_REQUIRED:'서명으로 인증한 본인의 Ethereum 지갑과 USDC 또는 USDT를 선택하세요.',
    MINIMUM_PAYOUT_NOT_MET:'실지급액 10,000원 이상부터 신청할 수 있습니다.',
    SETTLEMENT_PERIOD_OPEN:'기간이 끝난 월의 수익부터 정산을 신청할 수 있습니다.',
    SETTLEMENT_IDENTITY_REQUIRED:'국내 작가의 지갑 정산 신청에는 PASS 본인확인이 필요합니다. 인증이 열리면 국내 정산 작가 본인확인을 완료한 뒤 다시 신청하세요.',
    STATEMENT_CHANGED:'명세서가 변경되었습니다. 갱신된 실지급액과 수령 지갑을 확인하고 다시 신청하세요.',
    PAYOUT_REISSUE_REQUIRED:'수령 설정을 확인하고 월별 명세서를 다시 산출하세요. 이미 접수된 이전 신청은 먼저 취소하세요.',
    INVALID_PAYOUT_STATE:'상태가 변경되었습니다. 최신 명세서를 확인하세요.',
    INVALID_TX_HASH:'Ethereum 거래 해시(0x로 시작하는 66자)를 입력하세요.',
    TX_NOT_FOUND:'거래를 아직 찾지 못했습니다. 같은 해시로 다시 확인하세요.',
    TX_FAILED:'체인에서 실패한 거래입니다. 지갑의 송금 내역을 확인하세요.',
    TX_CONFIRMATIONS_PENDING:'거래 확정을 기다리고 있습니다. 잠시 후 같은 해시로 다시 확인하세요.',
    PAYOUT_TRANSFER_MISMATCH:'거래의 토큰·금액·주소 또는 전송 시점이 확정된 정산과 다릅니다.',
    PAYOUT_REF_ALREADY_USED:'다른 정산에 기록된 거래입니다. 원장을 확인하세요.',
    CHAIN_RPC_UNAVAILABLE:'네트워크 확인이 지연되고 있습니다. 동일한 송금 해시로 다시 확인하세요.',
    QUOTE_UNAVAILABLE:'토큰의 원화 시세를 확인할 수 없습니다. 잠시 후 다시 신청하세요.',
    INVALID_PAYOUT_QUOTE:'정산 시세가 만료되었거나 유효하지 않습니다. 다시 신청해 최신 시세를 확인하세요.'
  };
  function details(statement) {
    const quote = statement?.stablecoin;
    if (!quote || quote.network !== 'ETH' || !['USDC','USDT'].includes(quote.currency) ||
        statement.payoutCurrency !== quote.currency || !address(quote.recipient) || !address(quote.tokenContract) ||
        typeof quote.amountAtomic !== 'string' || !/^[1-9]\d*$/.test(quote.amountAtomic) ||
        !Number.isFinite(Date.parse(quote.quotedAt)) || !/^\d+(?:\.\d+)?$/.test(String(quote.rateKrw))) return null;
    const digits = quote.amountAtomic.padStart(7, '0');
    return [
      ['네트워크', 'Ethereum 메인넷 (ERC-20)'],
      ['송금 수량', digits.slice(0,-6) + '.' + digits.slice(-6) + ' ' + quote.currency],
      ['수령 주소', quote.recipient],
      ['토큰 계약 주소', quote.tokenContract],
      ['적용 시세', '1 ' + quote.currency + ' = ' + quote.rateKrw + '원'],
      ['시세 기준 시각', new Date(quote.quotedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST'],
      ...(quote.rateSource ? [['시세 출처', quote.rateSource]] : [])
    ];
  }
  function renderDetails(root, rows) {
    const list = document.createElement('dl');
    list.className = 'settlement-transfer-facts';
    for (const [label, value] of rows) {
      const term = document.createElement('dt'), definition = document.createElement('dd');
      term.textContent = label;
      definition.textContent = String(value);
      list.append(term, definition);
    }
    root.append(list);
  }
  window.SettlementTransfer = Object.freeze({details, renderDetails, address, states, errors});
})();
