# Alfred V36 — Active System Control (private test)

Baseline: V35 commit 9b2ef541e0a35811de6d096c18874f9c6ba15835.

V36 adds deterministic, owner-authenticated commands for exact test organizer entries, test journal edits and desktop launch status. The voice pipeline and visual design are unchanged; only the displayed build number changes. No new inference or paid service is used by these commands.

Examples:
- Complete task Inspect equipment / Reopen task Inspect equipment.
- Add BatCalendar task called Check supplies.
- Add event called Appointment on 2027-02-28 at 14:30.
- List test BatCalendar.
- Update journal entry containing distinctive words with replacement text.
- Append new text to journal entry containing distinctive words.
- Open file explorer on the Batcomputer / Check last desktop launch status.

Task changes require an exact unique title. Journal edits use the existing transactional store and preserve previous content. A queued desktop launch is not a completed launch. A trusted desktop ACK plus a fresh post-queue snapshot reporting the nominated app open is required to describe it as observed open. A plain ACK alone is not proof of opening. Launch receipts track the most recent request only; test desktop integration is required for real acknowledgements.

The existing production service is read-only through the V35 fixed operation allowlist. Explicit production-targeted mutations are refused; all V36 action handlers are scoped to the test deployment. Test BatCalendar manages the isolated organizer, not production calendar entries. BatVision and Honolulu Project remain read-only via explicit shared/published content; BatComms, BatNav and BatGarage have no verified direct write connectors. No arbitrary commands, camera control, location access or physical controls are added. Do not deploy to production.

Validation: npm run check, npm test, npm run test:smoke (local emulated Worker and isolated services). Then build exclusively with wrangler.test.jsonc and deploy only to alfred-2-test.
