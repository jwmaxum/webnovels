#!/usr/bin/env node
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateGrandOpenEnvReadiness, GRAND_OPEN_REQUIRED_GATES } from '../server/grand-open-api.mjs';

const REQUIRED_MIGRATION_FILES = [
  'database/launch/029_member_wallets_and_web3_auth.sql',
  'database/launch/030_crypto_oracle_and_deposit_points.sql',
  'database/launch/031_episode_entitlements_rental_wuf_bundles.sql',
  'database/launch/032_crypto_krw_settlement_ledger_and_tax.sql',
  'database/launch/033_admin_cms_unification_and_policies.sql',
  'database/launch/034_notifications_key_rotation_and_account_retention.sql',
  'database/launch/035_multilingual_v2_and_grand_open_gates.sql',
  'database/authoring/035_stage38_free_adult_and_minor_edits.sql',
  'database/authoring/036_creator_studio_v2_lorebook_and_recurring_schedule.sql',
  'database/authoring/037_reader_discovery_v2_notifications_and_spoilers.sql',
  'database/authoring/038_creator_analytics_v2_funnel_and_conversions.sql'
];

const CLOUDFLARE_MODULES = [
  'server/novel-translation-api.mjs',
  'server/episode-entitlement-api.mjs',
  'server/growth-api.mjs',
  'server/growth-seo.mjs',
  'server/grand-open-api.mjs',
  'server/ops-lifecycle-api.mjs',
  'server/secure-api.mjs',
  'functions/api/public-config.js'
];

async function fileExists(absPath) {
  try {
    await access(absPath);
    return true;
  } catch {
    return false;
  }
}

export async function runGrandOpenAudit({ env = process.env, rootDir } = {}) {
  const root = rootDir || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  const missingMigrations = [];
  for (const rel of REQUIRED_MIGRATION_FILES) {
    if (!(await fileExists(path.join(root, rel)))) missingMigrations.push(rel);
  }

  const nodeImportViolations = [];
  for (const rel of CLOUDFLARE_MODULES) {
    const src = await readFile(path.join(root, rel), 'utf8').catch(() => null);
    if (src === null || /from\s+['"]node:/.test(src)) {
      nodeImportViolations.push(rel);
    }
  }

  const envExample = await readFile(path.join(root, '.env.example'), 'utf8').catch(() => '');
  const defaultFlagsSafe =
    /(?:^|\r?\n)NOVEL_TRANSLATION_V2_ENABLED=false\s*(?:\r?\n|$)/.test(envExample) &&
    /(?:^|\r?\n)GRAND_OPEN_GATE_ENABLED=false\s*(?:\r?\n|$)/.test(envExample);

  const envReadiness = evaluateGrandOpenEnvReadiness(env);
  const localCodeReady =
    missingMigrations.length === 0 && nodeImportViolations.length === 0 && defaultFlagsSafe;

  return {
    stage: 48,
    scope: 'LOCAL_CODE_AND_ENV_READINESS_AUDIT_READ_ONLY',
    localCodeReady,
    liveEnvReady: envReadiness.ready,
    overallDecision: localCodeReady && envReadiness.ready ? 'GO' : 'NO_GO',
    requiredMigrationsCount: REQUIRED_MIGRATION_FILES.length,
    missingMigrations,
    nodeImportViolations,
    defaultFlagsSafe,
    requiredAcceptanceGates: GRAND_OPEN_REQUIRED_GATES,
    envReadiness
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const strict = process.argv.includes('--strict');
  const report = await runGrandOpenAudit();
  console.log(JSON.stringify(report, null, 2));
  if (strict && report.overallDecision !== 'GO') process.exit(1);
}
