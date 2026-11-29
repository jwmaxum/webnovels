// Stage 45 pure settlement tax & statement export helpers. No node:* imports.

export const TAX_ENTITY_LABELS = Object.freeze({
  INDIVIDUAL: '개인 작가 (3.3% 원천징수)',
  SOLE_PROPRIETOR: '개인사업자 (+VAT 10%)',
  CORPORATION: '법인 사업자 (+VAT 10%)',
  FOREIGN: '해외 거주 작가 (22% 원천징수)'
});

export function computeSettlementTax({
  grossPoints = 0,
  authorShareBps = 6250,
  reconciliationAdjKrw = 0,
  taxEntityType = 'INDIVIDUAL'
}) {
  const pts = Math.max(0, Math.trunc(Number(grossPoints) || 0));
  const bps = Math.min(9500, Math.max(1000, Math.trunc(Number(authorShareBps) || 6250)));
  const adj = Math.trunc(Number(reconciliationAdjKrw) || 0);
  const baseShareKrw = Math.floor((pts * bps) / 10000);
  const grossKrw = Math.max(0, baseShareKrw + adj);

  let incomeTaxKrw = 0;
  let localTaxKrw = 0;
  let vatKrw = 0;
  let netPayableKrw = grossKrw;

  if (taxEntityType === 'INDIVIDUAL') {
    incomeTaxKrw = Math.floor((grossKrw * 300) / 10000);
    localTaxKrw = Math.floor(incomeTaxKrw / 10);
    netPayableKrw = Math.max(0, grossKrw - incomeTaxKrw - localTaxKrw);
  } else if (taxEntityType === 'SOLE_PROPRIETOR' || taxEntityType === 'CORPORATION') {
    vatKrw = Math.floor((grossKrw * 1000) / 10000);
    netPayableKrw = grossKrw + vatKrw;
  } else if (taxEntityType === 'FOREIGN') {
    incomeTaxKrw = Math.floor((grossKrw * 2000) / 10000);
    localTaxKrw = Math.floor(incomeTaxKrw / 10);
    netPayableKrw = Math.max(0, grossKrw - incomeTaxKrw - localTaxKrw);
  } else {
    throw new Error('INVALID_TAX_ENTITY');
  }

  return {
    grossPoints: pts,
    authorShareBps: bps,
    reconciliationAdjKrw: adj,
    grossKrw,
    incomeTaxKrw,
    localTaxKrw,
    vatKrw,
    netPayableKrw
  };
}

export function formatStatementText(stmt = {}) {
  const won = v => `${Number(v || 0).toLocaleString('ko-KR')} KRW`;
  const pts = v => `${Number(v || 0).toLocaleString('ko-KR')} P`;
  const lines = [
    '=== WebNovels 정산 명세서 (Stage 45) ===',
    `명세서 ID: ${stmt.id || ''}`,
    `정산 기간: ${stmt.periodYm || ''}`,
    `상태: ${stmt.status || ''}`,
    `세무 구분: ${TAX_ENTITY_LABELS[stmt.taxEntityType] || stmt.taxEntityType || ''}`,
    `수령 방식: ${stmt.payoutMethod || ''} (${stmt.payoutCurrency || 'KRW'})`,
    ...(stmt.payoutWalletAddress ? [`수령 지갑: ${stmt.payoutWalletAddress}`] : []),
    `총 매출 포인트: ${pts(stmt.grossPoints)}`,
    `작가 배분율: ${(Number(stmt.authorShareBps || 6250) / 100).toFixed(2)}%`,
    `소급 대사 보정: ${won(stmt.reconciliationAdjKrw)}`,
    `배분 총액: ${won(stmt.grossKrw)}`,
    `소득세(원천): ${won(stmt.incomeTaxKrw)}`,
    `지방소득세: ${won(stmt.localTaxKrw)}`,
    `부가가치세(VAT): ${won(stmt.vatKrw)}`,
    `실지급 예정액: ${won(stmt.netPayableKrw)}`,
    ...(stmt.payoutRef ? [`지급 참조번호: ${stmt.payoutRef}`] : [])
  ];
  return lines.join('\n') + '\n';
}
