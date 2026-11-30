// Zero-dependency Cloudflare Workers transactional email outbox dispatcher (SMTP HTTP relay).
const EMAIL_RE = /^[^@\s<>]{1,64}@[^@\s<>]{2,188}$/;

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function notificationWorkerEnabled(env = {}) {
  return env?.TRANSACTIONAL_EMAIL_WORKER_ENABLED === 'true';
}

export function validateTransportConfig(env = {}) {
  const rawUrl = String(env.TRANSACTIONAL_EMAIL_TRANSPORT_URL || '').trim();
  const apiKey = String(env.TRANSACTIONAL_EMAIL_API_KEY || '').trim();
  const fromEmail = String(env.TRANSACTIONAL_EMAIL_FROM || env.BETA_SMTP_ADMIN_EMAIL || '').trim().toLowerCase();
  const fromName = String(env.BETA_SMTP_SENDER_NAME || 'WebNovels').trim().slice(0, 60);

  if (!rawUrl || !apiKey || !EMAIL_RE.test(fromEmail)) {
    throw Object.assign(Error('EMAIL_TRANSPORT_CONFIGURATION_MISSING'), { code: 'EMAIL_TRANSPORT_CONFIGURATION_MISSING' });
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw Object.assign(Error('INVALID_EMAIL_TRANSPORT_URL'), { code: 'INVALID_EMAIL_TRANSPORT_URL' });
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) {
    throw Object.assign(Error('INVALID_EMAIL_TRANSPORT_URL'), { code: 'INVALID_EMAIL_TRANSPORT_URL' });
  }
  return { endpoint: parsed.href, apiKey, fromEmail, fromName };
}

export function renderTransactionalEmail(item) {
  const subject = String(item?.subject || '[WebNovels] 알림').replace(/[<>\x00-\x1f\x7f]/g, '').slice(0, 160);
  const payload = item?.payload && typeof item.payload === 'object' ? item.payload : {};
  const tpl = String(item?.templateKey || 'SECURITY_ALERT');

  const lines = [];
  if (tpl === 'DEPOSIT_CREDITED') {
    lines.push('암호화폐 포인트 충전이 완료되었습니다.');
    if (payload.totalPoints != null) lines.push(`지급 포인트: ${Number(payload.totalPoints).toLocaleString('ko-KR')}P`);
    if (payload.currency) lines.push(`결제 통화: ${String(payload.currency).slice(0, 16)}`);
  } else if (tpl === 'PAYOUT_APPROVED') {
    lines.push('작가 정산 출금 신청이 승인되었습니다.');
    if (payload.periodYm) lines.push(`정산 기준월: ${String(payload.periodYm).slice(0, 16)}`);
    if (payload.netPayableKrw != null) lines.push(`실지급 예정액: ₩${Number(payload.netPayableKrw).toLocaleString('ko-KR')}`);
  } else if (tpl === 'PAYOUT_PAID') {
    lines.push('작가 정산금 지급이 완료되었습니다.');
    if (payload.periodYm) lines.push(`정산 기준월: ${String(payload.periodYm).slice(0, 16)}`);
    if (payload.payoutRef) lines.push(`지급 참조번호: ${String(payload.payoutRef).slice(0, 80)}`);
  } else if (tpl === 'ACCOUNT_WITHDRAWAL_REQUESTED') {
    lines.push('회원 탈퇴 요청이 접수되어 7일 유예 기간이 시작되었습니다.');
    if (payload.graceUntil) lines.push(`비식별화 예정 시각(UTC): ${String(payload.graceUntil).slice(0, 40)}`);
  } else if (tpl === 'ACCOUNT_DEIDENTIFIED') {
    lines.push('회원 탈퇴 처리 및 개인정보 비식별화가 완료되었습니다.');
    if (payload.pseudonymPrefix) lines.push(`가명 보존 식별코드: ${String(payload.pseudonymPrefix).slice(0, 16)}`);
    if (payload.retainUntil) lines.push(`법정 보존 만료 시각(UTC): ${String(payload.retainUntil).slice(0, 40)}`);
  } else if (tpl === 'POLICY_PUBLISHED') {
    lines.push('서비스 이용약관 또는 운영 정책이 개정·공시되었습니다.');
    if (payload.versionLabel) lines.push(`버전: ${String(payload.versionLabel).slice(0, 32)}`);
  } else {
    lines.push('보안 및 운영 상태 알림입니다.');
    if (payload.message) lines.push(String(payload.message).slice(0, 300));
  }

  const text = [subject, '', ...lines, '', '본 메일은 발신 전용 트랜잭션 안내입니다.'].join('\n');
  const htmlBody = lines.map(l => `<p>${escapeHtml(l)}</p>`).join('');
  const html = `<!doctype html><html lang="ko"><body><h2>${escapeHtml(subject)}</h2>${htmlBody}<hr><p>본 메일은 발신 전용 트랜잭션 안내입니다.</p></body></html>`;

  return { subject, text, html };
}

export async function processTransactionalEmailOutbox({ env = {}, rpc, fetchImpl = fetch, limit = 20 }) {
  if (!notificationWorkerEnabled(env)) {
    return { skipped: true, claimed: 0, sent: 0, retried: 0, deadLettered: 0 };
  }
  const transport = validateTransportConfig(env);
  const batch = await rpc('stage47_claim_outbox_batch', { p_limit: Math.min(50, Math.max(1, Number(limit) || 20)) });
  const items = Array.isArray(batch?.items) ? batch.items : [];

  let sent = 0;
  let retried = 0;
  let deadLettered = 0;

  for (const item of items) {
    const rendered = renderTransactionalEmail(item);
    let ok = false;
    let providerId = null;
    let errorCode = null;

    try {
      const response = await fetchImpl(transport.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${transport.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': String(item.dedupeKey || item.id)
        },
        body: JSON.stringify({
          from: { email: transport.fromEmail, name: transport.fromName },
          to: String(item.recipientEmail),
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          metadata: { templateKey: item.templateKey, outboxId: item.id, dedupeKey: item.dedupeKey }
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000)
      });
      if (response.ok) {
        const resBody = await response.json().catch(() => ({}));
        providerId = typeof resBody?.id === 'string' ? resBody.id : (typeof resBody?.messageId === 'string' ? resBody.messageId : `relay-${item.id}`);
        ok = true;
      } else {
        errorCode = `HTTP_${response.status}`;
      }
    } catch (err) {
      errorCode = err?.name === 'TimeoutError' ? 'TRANSPORT_TIMEOUT' : 'TRANSPORT_NETWORK_ERROR';
    }

    const done = await rpc('stage47_complete_outbox_item', {
      p_id: item.id,
      p_ok: ok,
      p_provider_id: providerId,
      p_error_code: errorCode
    });
    if (done?.status === 'SENT') sent++;
    else if (done?.status === 'DEAD_LETTER') deadLettered++;
    else retried++;
  }

  return { skipped: false, claimed: items.length, sent, retried, deadLettered };
}
