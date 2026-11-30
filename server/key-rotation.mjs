// Zero-dependency zero-downtime key rotation helper for Cloudflare Workers & Node 24 CLI.
import { providerKeyReady, providerKeyStatus, reencryptProviderSettings } from './provider-settings-crypto.mjs';
import { settlementKeyReady, settlementKeyStatus, reencryptSettlement } from './author-settlement-crypto.mjs';

export function keyRotationReadiness(env = {}) {
  return {
    providerSettings: providerKeyStatus(env),
    authorSettlement: settlementKeyStatus(env)
  };
}

export async function rotateProviderEnvelopes({ rows = [], env = {} }) {
  if (!providerKeyReady(env)) throw Object.assign(Error('KEY_ROTATION_NOT_READY'), { code: 'KEY_ROTATION_NOT_READY', status: 503 });
  const targetVersion = env.PROVIDER_SETTINGS_KEY_VERSION;
  const updates = [];
  let scanned = 0;
  let skipped = 0;
  let failed = 0;
  const errors = [];

  for (const row of rows) {
    scanned++;
    if (!row?.envelope || row.envelope.keyVersion === targetVersion) {
      skipped++;
      continue;
    }
    try {
      const nextEnvelope = await reencryptProviderSettings(row.envelope, {
        provider: row.provider,
        mode: row.mode,
        env
      });
      updates.push({
        provider: row.provider,
        mode: row.mode,
        revision: String(row.revision),
        fromVersion: String(row.envelope.keyVersion || 'unknown'),
        toVersion: targetVersion,
        envelope: nextEnvelope
      });
    } catch (err) {
      failed++;
      errors.push({ provider: row.provider, mode: row.mode, error: err?.message || 'PROVIDER_KEY_UNAVAILABLE' });
    }
  }

  return { targetVersion, scanned, rotated: updates.length, skipped, failed, updates, errors };
}

export async function rotateSettlementEnvelopes({ rows = [], env = {} }) {
  if (!settlementKeyReady(env)) throw Object.assign(Error('KEY_ROTATION_NOT_READY'), { code: 'KEY_ROTATION_NOT_READY', status: 503 });
  const targetVersion = env.AUTHOR_SETTLEMENT_KEY_VERSION;
  const updates = [];
  let scanned = 0;
  let skipped = 0;
  let failed = 0;
  const errors = [];

  for (const row of rows) {
    scanned++;
    if (!row?.envelope || row.envelope.keyVersion === targetVersion) {
      skipped++;
      continue;
    }
    try {
      const nextEnvelope = await reencryptSettlement(row.envelope, row.context, env);
      updates.push({
        id: row.id,
        fromVersion: String(row.envelope.keyVersion || 'unknown'),
        toVersion: targetVersion,
        envelope: nextEnvelope
      });
    } catch (err) {
      failed++;
      errors.push({ id: row.id, error: err?.message || 'SETTLEMENT_KEY_UNAVAILABLE' });
    }
  }

  return { targetVersion, scanned, rotated: updates.length, skipped, failed, updates, errors };
}
