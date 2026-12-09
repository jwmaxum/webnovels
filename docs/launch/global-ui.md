# Global interface and Arabic novel pilot

The interface follows the saved language or the device preference, with English as fallback. Supported locales are en, ko, ja, zh-Hans and ar. Interface copy ships with the site. There is no external translation request for interface text.

## What is connected

- Author enrollment shows a reference translation only for an exact match to the known rights declaration. The Korean original and version remain available. A changed declaration falls back to the supplied original. The original document hash is still submitted. Changing language clears the consent checkbox.
- Author registration, payout controls, member filters, selected CMS actions and authentication errors share fixed strings. The dictionary has 1,140 entries, including template labels. Values, signed challenges, transaction amounts and content are separate from those labels.
- Arabic uses RTL. Wallet identifiers, signatures and quoted quantities remain LTR. A narrow statement table scrolls within its container.
- The reader selects an approved translation matching the interface language if available. Explicit selection takes precedence within that episode. Missing or stale translations fall back to the original. Review remains tied to the current publication version.
- Migration 079 extends the existing pilot and the optional V2 author RPC when installed. Apply after 033 and after installing or reinstalling 035. It preserves the existing budget, permissions and consent checks. It does not enable translation. No catalog metadata migration is included.

## Verification and remaining work

Run `npm run test:ml01` and `npm run test:ml03`. The optional `node scripts/check_global_mobile.cjs` needs Playwright and Chrome, explicit permission, and synthetic local data only. It exercises enrollment, new work, a synthetic USDC quote and populated author detail at 320, 375, 430, 768 and 1280 pixels in all five languages. It checks both collapsed and expanded payout tools across 125 layouts. It checks horizontal bounds, button overlap, visible Korean text in those fixtures, direction and selected input preservation. This is limited to the fixture panels. Repeat with additional records, errors, real devices, native fonts and assistive technology before full acceptance.

Run `node scripts/audit_global_copy.cjs --list` to inventory remaining candidates by file. This includes inactive tools, source fragments, labels already translated by other paths and internal values. A matching dictionary entry does not guarantee that a composed sentence renders in that language. Full localization is still open.

1. Exercise populated CMS work and member detail, policy comparison, moderation, payout exceptions and support. Bind each composed message at its source with named placeholders. Keep member names, titles, evidence and original documents outside translation.
2. Separate retired screens from reachable screens. Add populated and failure fixtures to the mobile check, including RTL keyboard and screen reader review. Have native speakers review financial and rights wording.
3. Before enabling the novel pilot, confirm the provider, authorization, cost ceiling, selected free episodes, author consent and review workflow. The existing service uses Google Cloud Translation. A Gemini key does not configure it. Do not send manuscripts or enable flags as part of UI deployment.
