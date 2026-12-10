import {liveCommerceEnabled} from '../../server/live-commerce-policy.mjs';
import {webtoonEnabled} from '../../server/webtoon-api.mjs';
import {SECURITY_HEADERS} from '../../server/security-headers.mjs';
import {growthEnabled,measurementEnabled,publicSearchEnabled} from '../../server/growth-api.mjs';
import {recoveryEnabled} from '../../server/creator-draft-api.mjs';
import {recoveryReviewEnabled} from '../../server/recovery-review-policy.mjs';
import {pointsTestEnabled} from '../../server/points-test-api.mjs';
import {chargingTestEnabled} from '../../server/topups-test-api.mjs';
import {settlementsTestEnabled,manualPayoutWorkflowEnabled} from '../../server/author-payouts-test-api.mjs';
import {settlementReadinessEnabled} from '../../server/settlement-readiness-policy.mjs';
import {novelTranslationEnabled,novelTranslationV2Enabled} from '../../server/novel-translation-api.mjs';
import {adultSelfAttestationEnabled} from '../../server/adult-confirmation-api.mjs';
import {walletAuthEnabled} from '../../server/wallet-auth-api.mjs';
import {cryptoCommerceEnabled} from '../../server/crypto-commerce-api.mjs';
import {episodeEntitlementsEnabled} from '../../server/episode-entitlement-api.mjs';
import {creatorStudioV2Enabled} from '../../server/creator-studio-api.mjs';
import {readerExperienceV2Enabled} from '../../server/reader-experience-v2-api.mjs';
import {creatorAnalyticsV2Enabled} from '../../server/creator-analytics-api.mjs';
import {settlementLedgerV2Enabled} from '../../server/settlement-ledger-api.mjs';
import {adminCmsV2Enabled} from '../../server/admin-cms-v2-api.mjs';
import {opsLifecycleV2Enabled} from '../../server/ops-lifecycle-api.mjs';
import {grandOpenGateEnabled} from '../../server/grand-open-api.mjs';
// Cloudflare Pages runtime bindings; never serialize context.env.
export function onRequestGet({ env }) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY;
  let validKey = typeof key === 'string' && key.startsWith('sb_publishable_');
  if (typeof key === 'string' && key.startsWith('eyJ')) {
    try { validKey = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon'; } catch { validKey = false; }
  }
  const headers = { ...SECURITY_HEADERS, 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' };
  if (!validKey || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url || '')) {
    return new Response('/* Runtime override unavailable; keep public deployment settings. */', { status: 503, headers });
  }
  const config = { publicationChangeReviewEnabled: env.AUTHOR_PUBLICATION_REVIEW_ENABLED === 'true' && env.ADMIN_WORKFLOW_ENABLED === 'true' && env.ADMIN_OPERATIONS_ENABLED === 'true' && env.P0_API_ENABLED === 'true', authorRichTextEnabled: env.AUTHOR_RICH_TEXT_ENABLED === 'true', growthMeasurementEnabled:measurementEnabled(env), growthServiceEnabled:growthEnabled(env), publicSearchEnabled:publicSearchEnabled(env), webtoonServiceEnabled:webtoonEnabled(env), supabaseUrl: url, supabaseAnonKey: key, authorPublishEnabled: env.AUTHOR_PUBLISH_ENABLED === 'true',
    authorFilesEnabled: env.AUTHOR_FILES_ENABLED === 'true',
    authorRecoveryEnabled: recoveryEnabled(env),
    readerServiceEnabled: env.READER_SERVICE_ENABLED === 'true',
    readerDiscoveryEnabled: env.READER_DISCOVERY_ENABLED === 'true',
    authorOperationsEnabled: env.AUTHOR_OPERATIONS_ENABLED === 'true',
    adminOperationsEnabled: env.ADMIN_OPERATIONS_ENABLED === 'true',
    adminRecoveryReviewEnabled: recoveryReviewEnabled(env),
    adminWorkflowEnabled: env.ADMIN_WORKFLOW_ENABLED === 'true' && env.ADMIN_OPERATIONS_ENABLED === 'true' && env.P0_API_ENABLED === 'true',
    adminRoleChangesEnabled: env.ADMIN_ROLE_CHANGES_ENABLED === 'true' };
  config.liveCommerceEnabled = liveCommerceEnabled(env);
  config.freeBetaEnabled = env.FREE_BETA_ENABLED === 'true';
  config.novelTranslationPilotEnabled = novelTranslationEnabled(env);
  config.novelTranslationV2Enabled = novelTranslationV2Enabled(env);
  config.pointsTestEnabled = pointsTestEnabled(env);
  config.chargingTestEnabled = chargingTestEnabled(env);
  config.settlementsTestEnabled = settlementsTestEnabled(env);
  config.manualPayoutWorkflowEnabled = manualPayoutWorkflowEnabled(env);
  config.settlementReadinessEnabled = settlementReadinessEnabled(env);
  config.adultSelfAttestationEnabled = adultSelfAttestationEnabled(env);
  config.walletAuthEnabled = walletAuthEnabled(env);
  const projectId=String(env.WALLETCONNECT_PROJECT_ID||'').trim();
  if(config.walletAuthEnabled&&/^[a-f0-9]{32}$/i.test(projectId))config.walletConnectProjectId=projectId;
  config.cryptoCommerceEnabled = cryptoCommerceEnabled(env);
  config.episodeEntitlementsEnabled = episodeEntitlementsEnabled(env);
  config.creatorStudioV2Enabled = creatorStudioV2Enabled(env);
  config.readerExperienceV2Enabled = readerExperienceV2Enabled(env);
  config.creatorAnalyticsV2Enabled = creatorAnalyticsV2Enabled(env);
  config.settlementLedgerV2Enabled = settlementLedgerV2Enabled(env);
  config.adminCmsV2Enabled = adminCmsV2Enabled(env);
  config.opsLifecycleV2Enabled = opsLifecycleV2Enabled(env);
  config.grandOpenGateEnabled = grandOpenGateEnabled(env);
  return new Response('window.WEBNOVELS_CONFIG = Object.freeze(' + JSON.stringify(config).replace(/</g, '\\u003c') + ');', { headers });
}
