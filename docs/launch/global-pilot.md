# Global novel pilot

## Release boundary

Apply database/launch/081_global_pilot.sql after 080, then 082_pin_pilot_source.sql under the reviewed migration gate. Reapply 079, 080, 081 and 082 in order after installing optional stage 48 functions. Do not enable the optional paid/adult extension for the free pilot. This migration does not enroll works, change consent, allocate storage or enable a flag.

For a limited trial, confirm the current public free source and its author. With operator authorization, select the work in authoring.novel_translation_works using the actual works.author_id and set pilot_episodes to 1. Pin pinned_episode and pinned_version to the reviewed public IDs. A replacement version must be reviewed and explicitly selected again. Check the other selected works before enabling the shared authoring.novel_translation_settings switch. Set a finite cumulative character_limit covering the original title and body once per language plus existing reservations. Never reset the counter to bypass the limit. Enable NOVEL_TRANSLATION_PILOT_ENABLED on the intended Pages environment only after the migration and application deploy. Confirm public config and the reader endpoint. Leave third-party translation keys unused.

The base pilot takes the first N public free episodes, ordered by episode number. A changed source, withdrawal, restriction, loss of eligibility or moderation hold removes the affected translation from the live index. An open reader may retain content already delivered. Releasing a hold preserves all other eligibility checks. The storage switch stops new drafts. The application flag disables the base pilot routes. Neither action substitutes for withdrawing consent.

## Author

Open the work’s Episodes tab and expand the novel translation pilot. Confirm rights personally. Choose a language, enter one original = translation pair per line and save. Use the exact original work title as a term to include a localized title in the index on approval. Changes to the glossary guide subsequent translations. They do not rewrite approved text.

Chrome may download a language pack. Automatic translation stays on the device, can be cancelled and never falls back to a paid provider. A whole-segment match uses the saved wording. If the browser changes a protected marker, the studio retries with spacing around the term, then retries locally without markers if needed. Check the resulting terminology warnings, names, dates, honorifics, negations and narrative continuity. Manual entry is available. Save a complete draft, review it against the original and approve separately. The warning check is literal and can flag valid inflections or shorter names nested in longer names.

## Readers and CMS

Discover has a separate translated-episode search across original titles, approved localized work titles and translated episode titles. The home and recommendation shelves intersect the current editorial selection in its existing order. Empty shelves stay hidden. The language link opens the normal reader and retains entitlement checks. Readers can switch back to the original at the same paragraph.

In Works and episodes, expand translation progress for all selected works or a single novel. Content reviewers can inspect the current eligible episode × language rows. Approved counts include held translations. Live is the subset currently available. A hold or release requires a reason. The latest reason is visible in the CMS and the private moderation table preserves the history. Admin actions cannot approve an author's draft. With the pilot off, the report is read-only.

## Quality gate

The first Korean sample had 62 segments including its title. Chrome returned all segments in four languages, but the duration of a promise, historical clothing, names and the final change in weather needed editorial correction. The private review file is excluded from Git. Require author review and a fluent reviewer before wider publication. Test withdrawal, stale versions, quota exhaustion and a suspended translation after each migration.
