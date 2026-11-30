// Stage 47: Operational lifecycle endpoints (withdrawal grace/de-identification, zero-downtime key rotation, SMTP outbox summary).
import { keyRotationReadiness, rotateProviderEnvelopes } from './key-rotation.mjs';
import { notificationWorkerEnabled } from '../scheduler/notification-worker.mjs';

const REASON_CODES = new Set(['USER_REQUEST', 'PRIVACY', 'INACTIVE', 'ADMIN_ORDER']);
const EMAIL_RE = /^[^@\s<>]{1,64}@[^@\s<>]{2,188}$/;

export function opsLifecycleV2Enabled(env = {}) {
  return env?.OPS_LIFECYCLE_V2_ENABLED === 'true' && env?.P0_API_ENABLED === 'true';
}

function unwrapRpc(result, fail) {
  if (result?.error) {
    fail([400, 401, 403, 404, 409, 429, 503].includes(result.status) ? result.status : 503, result.error);
  }
  if (!result || typeof result !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  return result;
}

function assertAllowedKeys(body, allowed, fail) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_REQUEST');
  if (Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'FIELD_NOT_ALLOWED');
}

function cleanText(value, min, max) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return false;
  return !/[<>\x00-\x1f\x7f]/.test(value);
}

export async function opsLifecycleApi({ request, env, actor, db, readBody, fail }) {
  if (!opsLifecycleV2Enabled(env)) fail(503, 'OPS_LIFECYCLE_V2_NOT_ACTIVATED');

  const url = new URL(request.url);
  if ([...url.searchParams.keys()].length) fail(400, 'INVALID_QUERY');
  const path = url.pathname;
  const rpc = async (name, body) => unwrapRpc(await db('rpc/' + name, {}, { method: 'POST', body }), fail);

  const who = await actor();

  if (path === '/api/v2/account/withdrawal') {
    if (request.method === 'GET') {
      return rpc('stage47_account_withdrawal', { p_user: who.userId, p_action: 'status', p_data: {} });
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['action', 'reasonCode', 'reasonNote'], fail);
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
    if (!['request', 'cancel'].includes(action)) fail(400, 'INVALID_WITHDRAWAL_REQUEST');
    const payload = {};
    if (action === 'request') {
      const reasonCode = body.reasonCode || 'USER_REQUEST';
      if (!REASON_CODES.has(reasonCode)) fail(400, 'INVALID_WITHDRAWAL_REQUEST');
      const reasonNote = body.reasonNote == null ? '' : String(body.reasonNote);
      if (reasonNote && !cleanText(reasonNote, 1, 300)) fail(400, 'INVALID_WITHDRAWAL_REQUEST');
      payload.reasonCode = reasonCode;
      payload.reasonNote = reasonNote.trim();
    }
    return rpc('stage47_account_withdrawal', { p_user: who.userId, p_action: action, p_data: payload });
  }

  if (!who?.admin?.is_active || who.admin.role !== 'SUPER_ADMIN') fail(403, 'ADMIN_FORBIDDEN');

  if (path === '/api/v2/admin/ops/key-rotation') {
    if (request.method === 'GET') {
      const history = await rpc('stage47_key_rotation_batch', { p_admin: who.userId, p_action: 'list-runs', p_data: {} });
      return {
        ready: true,
        readiness: keyRotationReadiness(env),
        runs: history.runs || []
      };
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['action', 'note'], fail);
    if (body.action !== 'rotate-provider' || !cleanText(body.note, 3, 500)) {
      fail(400, 'INVALID_ROTATION_RUN');
    }

    const readiness = keyRotationReadiness(env);
    if (!readiness.providerSettings.configured) fail(503, 'KEY_ROTATION_NOT_READY');

    const listed = await rpc('stage47_key_rotation_batch', {
      p_admin: who.userId,
      p_action: 'list-provider',
      p_data: { targetVersion: readiness.providerSettings.activeVersion }
    });
    const plan = await rotateProviderEnvelopes({ rows: listed.items || [], env });
    let committed = 0;
    let commitFailures = 0;

    for (const item of plan.updates) {
      try {
        await rpc('stage47_key_rotation_batch', {
          p_admin: who.userId,
          p_action: 'commit-provider',
          p_data: {
            provider: item.provider,
            mode: item.mode,
            revision: item.revision,
            envelope: item.envelope
          }
        });
        committed++;
      } catch {
        commitFailures++;
      }
    }

    const recorded = await rpc('stage47_key_rotation_batch', {
      p_admin: who.userId,
      p_action: 'record-run',
      p_data: {
        scope: 'PROVIDER_SETTINGS',
        fromVersion: plan.updates[0]?.fromVersion || readiness.providerSettings.activeVersion,
        toVersion: plan.targetVersion,
        status: plan.failed + commitFailures > 0 ? 'PARTIAL_FAILED' : 'COMPLETED',
        scannedCount: plan.scanned,
        rotatedCount: committed,
        skippedCount: plan.skipped,
        failedCount: plan.failed + commitFailures,
        note: body.note.trim()
      }
    });

    return {
      ready: true,
      readiness,
      scanned: plan.scanned,
      rotated: committed,
      skipped: plan.skipped,
      failed: plan.failed + commitFailures,
      run: recorded.run
    };
  }

  if (path === '/api/v2/admin/ops/outbox') {
    if (request.method === 'GET') {
      const summary = await rpc('stage47_outbox_summary', { p_admin: who.userId });
      return {
        ...summary,
        workers: {
          transactionalEmailEnabled: notificationWorkerEnabled(env),
          accountDeidentificationEnabled: env.ACCOUNT_DEIDENTIFICATION_ENABLED === 'true'
        }
      };
    }
    if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    const body = await readBody(request);
    assertAllowedKeys(body, ['action', 'recipientEmail', 'subject', 'dedupeKey', 'message'], fail);
    if (body.action !== 'enqueue-test'
      || typeof body.recipientEmail !== 'string' || !EMAIL_RE.test(body.recipientEmail.trim())
      || !cleanText(body.subject, 2, 160)
      || !cleanText(body.dedupeKey, 4, 120)
      || (body.message !== undefined && !cleanText(body.message, 1, 300))) {
      fail(400, 'INVALID_OUTBOX_ITEM');
    }
    return rpc('stage47_enqueue_email', {
      p_data: {
        authUserId: who.userId,
        recipientEmail: body.recipientEmail.trim().toLowerCase(),
        templateKey: 'SECURITY_ALERT',
        subject: body.subject.trim(),
        dedupeKey: body.dedupeKey.trim(),
        payload: body.message ? { message: body.message.trim() } : {}
      }
    });
  }

  fail(404, 'NOT_FOUND');
}
