# Global interface and Arabic novel pilot

The interface follows the saved language or the device preference, with English as fallback. Supported locales are en, ko, ja, zh-Hans and ar. Interface copy ships with the site. There is no external translation request for interface text.

## What is connected

- Author enrollment shows a reference translation only for an exact match to the known rights declaration. The Korean original and version remain available. A changed declaration falls back to the supplied original. The original document hash is still submitted. Changing language clears the consent checkbox.
- Author registration, payout controls, member filters, selected CMS actions and authentication errors share fixed strings. The local dictionary includes fixed labels, error messages and templates. Values, signed challenges, transaction amounts and content are separate from those labels.
- Arabic uses RTL. Wallet identifiers, signatures and quoted quantities remain LTR. A narrow statement table scrolls within its container.
- The reader selects an approved translation matching the interface language if available. Explicit selection takes precedence within that episode. Missing or stale translations fall back to the original. Review remains tied to the current publication version.
- Migration 079 extends the existing pilot and the optional V2 author RPC when installed. Apply after 033 and after installing or reinstalling 035. It preserves the existing budget, permissions and consent checks. It does not enable translation. No catalog metadata migration is included.

## Verification and remaining work

Run `npm run test:ml01` and `npm run test:ml03`. The optional `node scripts/check_global_mobile.cjs` needs Playwright and Chrome, explicit permission, and synthetic local data only. It exercises enrollment, new work, a synthetic USDC quote and populated author detail at 320, 375, 430, 768 and 1280 pixels in all five languages. It checks both collapsed and expanded payout tools across 125 layouts. It checks horizontal bounds, button overlap, visible Korean text in those fixtures, direction and selected input preservation. This is limited to the fixture panels. Repeat with additional records, errors, real devices, native fonts and assistive technology before full acceptance.

Run `node scripts/audit_global_copy.cjs --list` to inventory remaining candidates by file. This includes inactive tools, source fragments, labels already translated by other paths and internal values. A matching dictionary entry does not guarantee that a composed sentence renders in that language. Full localization is still open.

1. Exercise populated CMS work and member detail, policy comparison, moderation, payout exceptions and support. Bind each composed message at its source with named placeholders. Keep member names, titles, evidence and original documents outside translation.
2. Separate retired screens from reachable screens. Add populated and failure fixtures to the mobile check, including RTL keyboard and screen reader review. Have native speakers review financial and rights wording.
3. Check new labels with the inventory and add a populated screen fixture. Composite strings need context, especially dates, units and Korean particles. Keep original values out of dictionary lookups.

## Device translation rollout

Apply database/launch/080_device_translation.sql after 079, and again after installing optional stage 48 functions. Use the reviewed migration gate. The migration leaves rollout flags, selected works and limits unchanged. Only the service role may call the new save RPC through the application. Reverting to a cloud-enabled build requires a separate cost and consent decision. Disable the pilot first.

No cloud credentials are required. The old generate action is rejected, including when legacy provider keys exist. On a supported browser, the author presses the device translation button. The browser may download language packs over the network. A missing API, unsupported pair or failed download leaves manual entry available. No paid fallback or automatic retry runs. Device output stays in the form until the author saves. Ordinary site hosting, storage and connectivity costs still apply.

For a controlled trial, confirm the appropriate pilot flag, select a rights-cleared work with a current free Korean episode and configure a finite character allowance. Obtain device-translation-v1 consent. An author can withdraw a previous consent. Renewing consent hides earlier translations. A new draft consumes the server-counted original characters from the shared cumulative pilot allowance, including manual drafts. It is independent of provider billing. Invalid submissions roll back. Only a separately reviewed and approved current revision can reach readers.

Run node scripts/check_global_mobile.cjs with Playwright and local Chrome for synthetic checks. Before wider rollout test actual browser language packs for Korean to English, Japanese, Simplified Chinese and Arabic, a denied download, quota exhaustion, withdrawal, source replacement and reader fallback. Check character names, paragraph boundaries, numbers and RTL punctuation with a human reviewer. Never submit private manuscripts to an external API for this check.
