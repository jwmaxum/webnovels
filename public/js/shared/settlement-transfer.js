// Display the server's fixed payout quote without rounding token units in the browser.
(function () {
  'use strict';
  const networks = {
    ETH:{label:'Ethereum 메인넷 (ERC-20)',walletChain:'EVM',currencies:['USDC','USDT']},
    AVAX_C:{label:'Avalanche C-Chain (ERC-20)',walletChain:'EVM',currencies:['USDC','USDT']},
    TRON:{label:'TRON 메인넷 (TRC-20)',walletChain:'TRON',currencies:['USDT']}
  };
  function network(id){return Object.hasOwn(networks,id)?networks[id]:null;}
  function address(value,id='ETH'){
    if(!network(id)||typeof value!=='string')return false;
    return id==='TRON'?/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value):/^0x[0-9a-f]{40}$/i.test(value);
  }
  function transactionHash(value,id){
    if(!network(id)||typeof value!=='string')return null;
    const hash=value.trim().toLowerCase();
    if(id==='TRON')return /^(?:0x)?[0-9a-f]{64}$/.test(hash)?hash.replace(/^0x/,''):null;
    return /^0x[0-9a-f]{64}$/.test(hash)?hash:null;
  }
  const states = {ISSUED:'산출 완료', PAYOUT_REQUESTED:'승인 대기', APPROVED:'송금 대기', PAID:'지급 완료', CANCELLED:'신청 취소'};
  const errors = {
    PAYOUT_WALLET_REQUIRED:'선택한 네트워크에서 서명으로 인증한 본인 지갑을 선택하세요.',
    MINIMUM_PAYOUT_NOT_MET:'실지급액 10,000원 이상부터 신청할 수 있습니다.',
    SETTLEMENT_PERIOD_OPEN:'기간이 끝난 월의 수익부터 정산을 신청할 수 있습니다.',
    STATEMENT_CHANGED:'명세서가 변경되었습니다. 갱신된 실지급액과 수령 지갑을 확인하고 다시 신청하세요.',
    PAYOUT_REISSUE_REQUIRED:'수령 설정을 확인하고 월별 명세서를 다시 산출하세요. 이미 접수된 이전 신청은 먼저 취소하세요.',
    INVALID_PAYOUT_STATE:'상태가 변경되었습니다. 최신 명세서를 확인하세요.',
    INVALID_TX_HASH:'명세서에 표시된 네트워크의 거래 해시를 입력하세요.',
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
    const route=network(quote?.network);
    if (!route?.currencies.includes(quote.currency) || (statement.payoutNetwork!=null&&statement.payoutNetwork!==quote.network) ||
        statement.payoutCurrency !== quote.currency || !address(quote.recipient,quote.network) || !address(quote.tokenContract,quote.network) ||
        typeof quote.amountAtomic !== 'string' || !/^[1-9]\d*$/.test(quote.amountAtomic) ||
        !Number.isFinite(Date.parse(quote.quotedAt)) || !/^\d+(?:\.\d+)?$/.test(String(quote.rateKrw))) return null;
    const digits = quote.amountAtomic.padStart(7, '0');
    return [
      ['네트워크', route.label],
      ['송금 수량', digits.slice(0,-6) + '.' + digits.slice(-6) + ' ' + quote.currency],
      ['수령 주소', quote.recipient],
      ['토큰 계약 주소', quote.tokenContract],
      ['적용 시세', '1 ' + quote.currency + ' = ' + quote.rateKrw + '원'],
      ['시세 기준 시각', new Date(quote.quotedAt).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR',{timeZone:'Asia/Seoul'})+' KST'],
      ...(quote.rateSource ? [['시세 출처', quote.rateSource]] : [])
    ];
  }
  function renderDetails(root, rows) {
    const list = document.createElement('dl');
    list.className = 'settlement-transfer-facts';
    for (const [label, value] of rows) {
      const term = document.createElement('dt'), definition = document.createElement('dd');
      term.textContent = label;
      // Isolate addresses and exact decimal amounts from surrounding RTL labels.
      definition.dir='ltr';
      definition.translate=false;
      const translated=window.ReaderI18n?.locale?.() && window.ReaderI18n.locale()!=='ko';
      const display=translated && label==='네트워크' ? String(value).replace('메인넷','Mainnet')
        : translated && label==='적용 시세' ? String(value).replace(/원$/,' KRW') : String(value);
      definition.textContent = display;
      list.append(term, definition);
    }
    root.append(list);
  }
  window.SettlementTransfer = Object.freeze({details, renderDetails, address, transactionHash, network, networks, states, errors});
})();
