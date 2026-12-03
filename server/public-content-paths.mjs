export const NOTICES_PATH = '/notices/';
export const PUBLIC_SITE_ORIGIN = 'https://webnovels.uk';
export const BASELINE_POLICY_VERSION = 'web-2026-12-02';
export const POLICY_PAGES = Object.freeze({
  TERMS: { slug: 'terms', title: 'Terms of Service', baseline: true },
  REFUND: { slug: 'refund', title: 'Refund Policy', baseline: true },
  PRIVACY: { slug: 'privacy', title: 'Privacy Notice', baseline: true },
  SETTLEMENT: { slug: 'settlement', title: 'Creator Payouts', baseline: true },
  YOUTH: { slug: 'youth', title: 'Youth Protection Policy', baseline: false }
});
export const CMS_NOTICE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const noticePath = id => CMS_NOTICE_ID.test(id) ? NOTICES_PATH + id.toLowerCase() + '/' : null;

export function publicPolicyPages(items) {
  return Object.entries(POLICY_PAGES).map(([policyType, page]) => {
    const active = items.find(item => item.policyType === policyType);
    return {
      policyType, publicPath: `/policies/${page.slug}/`, title: active?.title ?? page.title,
      source: active ? 'CMS' : page.baseline ? 'BASELINE' : 'UNPUBLISHED',
      versionLabel: active?.versionLabel ?? (page.baseline ? BASELINE_POLICY_VERSION : null),
      publishedAt: active?.publishedAt ?? null, effectiveAt: active?.effectiveAt ?? null
    };
  });
}
