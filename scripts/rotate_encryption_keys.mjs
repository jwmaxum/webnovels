#!/usr/bin/env node
// Operator CLI for zero-downtime key rotation (v1 -> v2). Dry-run by default; pass --apply to commit.
import { rotateProviderEnvelopes, keyRotationReadiness } from '../server/key-rotation.mjs';

function parseArgs(argv) {
  const args = { scope: 'provider', apply: false, reason: '', adminUserId: '', target: '' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--apply') args.apply = true;
    else if (k === '--scope') args.scope = String(argv[++i] || 'provider');
    else if (k === '--reason') args.reason = String(argv[++i] || '');
    else if (k === '--admin-user-id') args.adminUserId = String(argv[++i] || '');
    else if (k === '--target') args.target = String(argv[++i] || '');
  }
  return args;
}

export async function runCli({ argv = process.argv.slice(2), env = process.env, fetchImpl = fetch } = {}) {
  const opts = parseArgs(argv);
  const readiness = keyRotationReadiness(env);
  if (opts.scope !== 'provider') {
    throw new Error('Only --scope provider is supported via direct RPC rotation; settlement envelopes rotate via live-commerce/settlement APIs.');
  }
  if (!readiness.providerSettings.configured) {
    throw new Error('PROVIDER_KEY_REQUIRED: set PROVIDER_SETTINGS_MASTER_KEY, PROVIDER_SETTINGS_KEY_VERSION, and optional PROVIDER_SETTINGS_MASTER_KEYS_JSON.');
  }
  if (opts.target && opts.target !== readiness.providerSettings.activeVersion) {
    throw new Error(`Target mismatch: --target=${opts.target} != activeVersion=${readiness.providerSettings.activeVersion}`);
  }
  const base = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base || '') || !secret) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY');
  }
  if (!/^[0-9a-f-]{36}$/i.test(opts.adminUserId)) {
    throw new Error('Valid --admin-user-id UUID is required');
  }
  if (opts.apply && opts.reason.trim().length < 3) {
    throw new Error('--reason (3..500 chars) is required with --apply');
  }

  const rpc = async (action, data = {}) => {
    const res = await fetchImpl(new URL('/rest/v1/rpc/stage47_key_rotation_batch', base), {
      method: 'POST',
      headers: {
        apikey: secret,
        ...(secret.startsWith('eyJ') ? { Authorization: 'Bearer ' + secret } : {}),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ p_admin: opts.adminUserId, p_action: action, p_data: data })
    });
    const body = await res.json();
    if (!res.ok || body?.error) throw new Error(body?.error || `RPC failed (${res.status})`);
    return body;
  };

  const listed = await rpc('list-provider', { targetVersion: readiness.providerSettings.activeVersion });
  const plan = await rotateProviderEnvelopes({ rows: listed.items || [], env });
  const summary = {
    mode: opts.apply ? 'APPLY' : 'DRY_RUN',
    readiness: readiness.providerSettings,
    scanned: plan.scanned,
    rotated: plan.rotated,
    skipped: plan.skipped,
    failed: plan.failed
  };

  if (!opts.apply) return summary;

  let committed = 0;
  let commitFailures = 0;
  for (const item of plan.updates) {
    try {
      await rpc('commit-provider', {
        provider: item.provider,
        mode: item.mode,
        revision: item.revision,
        envelope: item.envelope
      });
      committed++;
    } catch {
      commitFailures++;
    }
  }

  const runRecord = await rpc('record-run', {
    scope: 'PROVIDER_SETTINGS',
    fromVersion: plan.updates[0]?.fromVersion || readiness.providerSettings.activeVersion,
    toVersion: plan.targetVersion,
    status: plan.failed + commitFailures > 0 ? 'PARTIAL_FAILED' : 'COMPLETED',
    scannedCount: plan.scanned,
    rotatedCount: committed,
    skippedCount: plan.skipped,
    failedCount: plan.failed + commitFailures,
    note: opts.reason.trim()
  });

  return { ...summary, committed, commitFailures, run: runRecord.run };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  runCli().then(out => console.log(JSON.stringify(out, null, 2))).catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}
