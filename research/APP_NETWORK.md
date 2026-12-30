# Alfred / Batcomputer app network
Research integration branch, 2026-12-30 HST. No production deployment or merge.

## Inventory verified from Cloudflare and repository source

| App | Existing connection | What this change does |
| --- | --- | --- |
| Alfred | Owner-gated Worker, existing shared KV and Durable Objects | Shared app network hub, exact voice launch/status commands |
| Batcomputer OS | ALFRED_CORE and INCIDENT_CORE service bindings to AlfredCore | Owner-gated proxy to the same hub, using only that fixed internal destination |
| BatCalendar | ALFRED binding, existing organizer routes | Link and shared organizer count/status; existing calendar actions unchanged |
| BatVision | Explicit origin-checked postMessage transfer into Batcomputer shared library | Link and shared library status; existing confirmation remains |
| Honolulu Project / Drifter Log | JOURNAL_ORIGIN binding to Batcomputer; published archive through AlfredCore | Link and published archive status, no unpublished drafts |
| BatNav | BATCOMPUTER service binding and existing device-session check | Link; no coordinates, routes, or background location collection |
| BatGarage | BATCOMPUTER service binding and Alfred chat path | Link; no unrequested synchronization of vehicle/maintenance data |
| BatComms | Separate private ROOM and authentication | Link only, no messages/keys/push subscriptions |
| Alfred Speech Core | Active Worker and Alfred's existing private speech-core interface | Link to existing authenticated control screen |
| BatTracker | Repository present, no active named Worker in account inventory | Unavailable entry; no destination fabricated |

Legacy/lab/preview Workers are deliberately excluded. Proposed or undeployed apps are not represented as working. This is an integration layer over the current production main source, not a merge of experimental cognition branches.

## Behavior/security

On either authenticated app: open /app-network.html (Alfred home link or Batcomputer Tools -> App Network). GET /api/app-network returns a read-only snapshot. AlfredCore's private service entrypoint handles the Batcomputer requests. Existing owner login, codeword revocation, keypad/session verification, and emergency incident controls remain in front of the new routes. No auth credentials are forwarded to any third-party app. Links are fixed catalog entries, with explicit click and original app authentication. Selected app query can only highlight a catalog entry. The hub has no scripts, redirects, automatic app launches, browser storage, audio capture, tracking, private-chat access or arbitrary external actions.

Status checks run only when deliberately requested: desktop heartbeat freshness, calendar KV record count, shared library metadata count, published journal count. Report absent, stale and failing stores honestly; counts are not health of an entire app. Calendar shared data, journal publishing, and media sharing work through previously implemented paths; the hub does not add new unattended data gathering. An existing service binding does not establish live availability or authorize broad data access. Other app data should be separately scoped and manually approved if expanded.

Alfred: ask "check app connections", "open BatNav", "open BatCalendar", "open BatComms", etc. In the voice interface the prepared link targets the selected app in the hub; tap to launch it. The old local desktop window commands and calendar/journal read commands are unchanged. The plain text replies never claim an app has opened.

## Verification

Alfred: `node --test tests/release.test.mjs tests/app-network.test.mjs` — 23/23 passed.
Batcomputer: `node --test tests/release.test.mjs tests/app-network.test.mjs` — 8/8 passed.
From Batcomputer: `node scripts/test-app-network-e2e.mjs /path/to/Alfred` — passed actual Worker to AlfredCore in Node with synthetic platform bindings. This exercised the authenticated hub, real shared-store status logic, credential boundary, redaction and lockdown. Both Worker entrypoints also bundled with the Alfred lockfile's esbuild, and changed inline scripts parsed with Node.
These are targeted local tests with mock stores and synthetic auth, not a full asset build, iPhone test, live network health test, or production deploy.

Release order if separately approved: Alfred first, then Batcomputer, retaining current deployment secrets/bindings. Test owner login, hub, selected app launches, real store status, voice commands, and user-confirmed import with synthetic content. Check live BatTracker availability separately. Restore prior code versions if release validation fails. Do not merge main or deploy without approval.
