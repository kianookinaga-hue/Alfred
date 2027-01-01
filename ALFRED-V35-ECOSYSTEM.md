# Alfred V35 — Batcomputer integration

Baseline: V34.1, commit 4e15a93e39b2d93cde4826be73b41dd2763082cd. No change to the portrait, live waveform, speech capture, voice engine or local inference pipeline.

## Scope and commands
The owner-authenticated `/api/alfred`, legacy chat, and intent routes now resolve explicit ecosystem commands deterministically. Capability questions report the actual current deployment and the separately verified live bridge; there is no additional paid inference call for these exact commands.

- “Do you have access to the Batcomputer and the apps?” — current storage and live bridge status, current/stale/missing desktop heartbeat.
- “List Batcomputer notes” / “List Batcomputer files” — titles and synchronized filenames from the live service, not desktop-only file bytes.
- “List BatCalendar” — pending live organizer entries.
- “List BatVision shared files” — explicitly transferred shared library filenames (not necessarily all sourced from BatVision, no background camera access).
- “List Honolulu Project” — explicitly published archive titles, not private local Drifter Log drafts.
- “Add a task called …”, “Add a journal entry: …”, “List my journal” — test-deployment writes and reads. General profile memory, notes, files and calendar remain deployment-scoped. No production memory merge; an explicit live read's reply may be retained in the test conversation history.
- “Open file explorer on the Batcomputer” — queues only for a fresh heartbeat in **this** deployment; reports queued rather than opened. The live heartbeat is not authorization to queue a production launch.
- BatComms, BatNav and BatGarage retain separate private app access; no direct message, location or vehicle-data connector is claimed.

## Deployment isolation
Cloudflare's existing Batcomputer binds to production `alfred` entrypoint `AlfredCore`. BatCalendar also binds to production; Honolulu Project goes through Batcomputer, and BatNav and BatGarage have Batcomputer bindings. BatComms has its own authentication and storage. V35 adds a test-only service binding `BATCOMPUTER_CORE` to the existing `alfred` / `AlfredCore` entrypoint. The V35 application restricts remote calls to fixed read-only actions, no arbitrary URL or user-supplied request, and no forwarding of owner credentials. The target production core also checks its incident/security state. Production apps and bindings are not modified. The test KV and Durable Object namespaces remain separate; no test cron was enabled. For deployments use **only** `wrangler.test.jsonc` or the existing test-only version API pipeline. Never run an unqualified production deploy. The Cloudflare service binding is a privileged binding; the application's allowlist, not a Cloudflare read-only ACL, restricts how it is used.

## Validation
`npm run check`, `npm test`, `npm run test:smoke` (local Miniflare, isolated stores, synthetic external services). This exercises authenticated JSON/streaming routes, actual local KV and Durable Object writes, no production write, no extra model call, simulated live read contract, and unchanged V34.1 voice and portrait. These tests do not establish that live private data is populated, that a production display is currently on, or that iPhone microphone/voice timing matches a real-device measurement.
