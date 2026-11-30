// Stage 48: Grand-open gate audit & live acceptance evidence ledger (zero node:* imports).

export const GRAND_OPEN_REQUIRED_GATES = Object.freeze([
  'INDEPENDENT_RESTORE',
  'ONCHAIN_TRON_DEPOSIT',
  'ONCHAIN_SOLANA_DEPOSIT',
  'ONCHAIN_EVM_DEPOSIT',
  'SMTP_DELIVERY',
  'KEY_ROTATION_V2',
  'LEGAL_RETENTION_DEID',
  'MULTILINGUAL_SEO'
]);

const GATE_SET = new Set(GRAND_OPEN_REQUIRED_GATES);
const STATUS_SET = new Set(['PASSED', 'FAILED', 'WAIVED']);
const TRON_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RE = /^0x[a-fA-F0-9]{40}$/;
const TX_RE = /^(0x[a-fA-F0-9]{16,128}|[1-9A-HJ-NP-Za-km-z]{32,128}|[a-fA-F0-9]{32,128})$/;

export function grandOpenGateEnabled(env = {}) {
  return env?.P0_API_ENABLED === 'true' && env?.GRAND_OPEN_GATE_ENABLED === 'true';
}

function maskAddress(value, regex) {
  if (typeof value !== 'string') return { valid: false, masked: null };
  const trimmed = value.trim();
  if (!regex.test(trimmed)) return { valid: false, masked: null };
  return { valid: true, masked: trimmed.slice(0, 6) + '...' + trimmed.slice(-4) };
}

function validHttpsOrigin(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.pathname === '/' && !u.search && !u.hash;
  } catch {
    return false;
  }
}

function hasKeyVersionV2(env = {}) {
  const versionMatch = env?.PROVIDER_SETTINGS_KEY_VERSION === 'v2' && env?.AUTHOR_SETTLEMENT_KEY_VERSION === 'v2';
  let providerV2 = false;
  let settlementV2 = false;
  try {
    const parsed = env?.PROVIDER_SETTINGS_MASTER_KEYS_JSON ? JSON.parse(env.PROVIDER_SETTINGS_MASTER_KEYS_JSON) : null;
    providerV2 = Boolean(parsed && typeof parsed.v2 === 'string' && parsed.v2.trim().length >= 32);
  } catch { providerV2 = false; }
  try {
    const parsed = env?.AUTHOR_SETTLEMENT_ENCRYPTION_KEYS_JSON ? JSON.parse(env.AUTHOR_SETTLEMENT_ENCRYPTION_KEYS_JSON) : null;
    settlementV2 = Boolean(parsed && typeof parsed.v2 === 'string' && parsed.v2.trim().length >= 32);
  } catch { settlementV2 = false; }
  return versionMatch && providerV2 && settlementV2;
}

export function evaluateGrandOpenEnvReadiness(env = {}) {
  const tron = maskAddress(env?.CRYPTO_TREASURY_TRON, TRON_RE);
  const solana = maskAddress(env?.CRYPTO_TREASURY_SOLANA, SOLANA_RE);
  const evm = maskAddress(env?.CRYPTO_TREASURY_EVM, EVM_RE);

  const canonicalOriginValid = validHttpsOrigin(env?.GROWTH_CANONICAL_ORIGIN);
  let smtpTransportValid = false;
  try {
    if (typeof env?.TRANSACTIONAL_EMAIL_TRANSPORT_URL === 'string' && env.TRANSACTIONAL_EMAIL_TRANSPORT_URL.trim()) {
      const su = new URL(env.TRANSACTIONAL_EMAIL_TRANSPORT_URL.trim());
      smtpTransportValid = su.protocol === 'https:' && !su.username && !su.password;
    }
  } catch { smtpTransportValid = false; }
  const smtpConfigured = env?.TRANSACTIONAL_EMAIL_WORKER_ENABLED === 'true'
    && smtpTransportValid
    && typeof env?.TRANSACTIONAL_EMAIL_API_KEY === 'string'
    && env.TRANSACTIONAL_EMAIL_API_KEY.trim().length >= 8;

  const keyRotationV2Configured = hasKeyVersionV2(env);

  const flags = {
    p0Api: env?.P0_API_ENABLED === 'true',
    walletAuth: env?.WALLET_AUTH_ENABLED === 'true',
    cryptoCommerce: env?.CRYPTO_COMMERCE_ENABLED === 'true',
    episodeEntitlements: env?.EPISODE_ENTITLEMENTS_ENABLED === 'true',
    creatorStudioV2: env?.CREATOR_STUDIO_V2_ENABLED === 'true',
    readerExperienceV2: env?.READER_EXPERIENCE_V2_ENABLED === 'true',
    creatorAnalyticsV2: env?.CREATOR_ANALYTICS_V2_ENABLED === 'true',
    settlementLedgerV2: env?.SETTLEMENT_LEDGER_V2_ENABLED === 'true',
    adminCmsV2: env?.ADMIN_CMS_V2_ENABLED === 'true',
    opsLifecycleV2: env?.OPS_LIFECYCLE_V2_ENABLED === 'true',
    novelTranslationV2: env?.NOVEL_TRANSLATION_V2_ENABLED === 'true',
    grandOpenGate: env?.GRAND_OPEN_GATE_ENABLED === 'true'
  };

  const blockers = [];
  if (!flags.p0Api || !flags.walletAuth || !flags.cryptoCommerce || !flags.episodeEntitlements) {
    blockers.push('CORE_COMMERCE_FLAGS_INACTIVE');
  }
  if (!flags.creatorStudioV2 || !flags.readerExperienceV2 || !flags.creatorAnalyticsV2 || !flags.settlementLedgerV2 || !flags.adminCmsV2 || !flags.opsLifecycleV2) {
    blockers.push('V2_SURFACE_FLAGS_INACTIVE');
  }
  if (!flags.novelTranslationV2) blockers.push('NOVEL_TRANSLATION_V2_INACTIVE');
  if (!tron.valid) blockers.push('TREASURY_TRON_INVALID_OR_MISSING');
  if (!solana.valid) blockers.push('TREASURY_SOLANA_INVALID_OR_MISSING');
  if (!evm.valid) blockers.push('TREASURY_EVM_INVALID_OR_MISSING');
  if (!canonicalOriginValid) blockers.push('GROWTH_CANONICAL_ORIGIN_INVALID');
  if (!smtpConfigured) blockers.push('TRANSACTIONAL_SMTP_NOT_CONFIGURED');
  if (!keyRotationV2Configured) blockers.push('KEY_ROTATION_V2_NOT_CONFIGURED');

  return {
    ready: blockers.length === 0,
    blockers,
    treasuries: { tron, solana, evm },
    canonicalOriginValid,
    smtpConfigured,
    keyRotationV2Configured,
    flags
  };
}

function unwrapRpc(result, fail) {
  if (result?.error) {
    fail([400, 401, 403, 404, 409, 429, 503].includes(result.status) ? result.status : 503, result.error);
  }
  if (!result || typeof result !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  return result;
}

function cleanText(value, min, max) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return false;
  return !/[<>\x00-\x1f\x7f]/.test(value);
}

export async function grandOpenApi({ request, env, actor, db, readBody, fail }) {
  if (!grandOpenGateEnabled(env)) fail(503, 'GRAND_OPEN_GATE_NOT_ACTIVATED');

  const url = new URL(request.url);
  if (url.pathname !== '/api/v2/admin/ops/grand-open') fail(404, 'NOT_FOUND');
  if ([...url.searchParams.keys()].length) fail(400, 'INVALID_QUERY');

  const who = await actor();
  if (who?.admin?.role !== 'SUPER_ADMIN' || who?.admin?.is_active !== true) fail(403, 'ADMIN_FORBIDDEN');

  const rpc = async (name, body) => unwrapRpc(await db('rpc/' + name, {}, { method: 'POST', body }), fail);

  if (request.method === 'GET') {
    const dbReadiness = await rpc('stage48_grand_open_readiness', { p_admin: who.userId });
    const envReadiness = evaluateGrandOpenEnvReadiness(env);
    const overallDecision = dbReadiness.goDecision === 'GO' && envReadiness.ready ? 'GO' : 'NO_GO';
    return { dbReadiness, envReadiness, overallDecision };
  }

  if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
  if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');

  const body = await readBody(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_GATE_EVIDENCE');
  const allowed = ['gateKey', 'status', 'evidenceRef', 'txHash', 'note'];
  if (Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'FIELD_NOT_ALLOWED');

  const gateKey = typeof body.gateKey === 'string' ? body.gateKey.trim() : '';
  const status = typeof body.status === 'string' ? body.status.trim() : '';
  const evidenceRef = typeof body.evidenceRef === 'string' ? body.evidenceRef.trim() : '';
  const txHash = body.txHash == null || body.txHash === '' ? null : String(body.txHash).trim();
  const note = body.note == null ? '' : String(body.note).trim();

  if (!GATE_SET.has(gateKey) || !STATUS_SET.has(status) || !cleanText(evidenceRef, 3, 300)) {
    fail(400, 'INVALID_GATE_EVIDENCE');
  }
  if (note && !cleanText(note, 1, 500)) fail(400, 'INVALID_GATE_EVIDENCE');
  if (gateKey.startsWith('ONCHAIN_') && status === 'PASSED' && !txHash) fail(400, 'INVALID_GATE_EVIDENCE');
  if (txHash && (txHash.length < 10 || txHash.length > 160 || !TX_RE.test(txHash))) {
    fail(400, 'INVALID_GATE_EVIDENCE');
  }

  return rpc('stage48_record_acceptance_gate', {
    p_admin: who.userId,
    p_data: { gateKey, status, evidenceRef, ...(txHash ? { txHash } : {}), ...(note ? { note } : {}) }
  });
}
