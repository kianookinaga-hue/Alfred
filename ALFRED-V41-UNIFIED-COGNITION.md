# Alfred V41 — Unified Cognitive Architecture (private test)

Baseline: V36 e861a18db5b5237b1afd552710c5f3c16728e064. V41 integrates the previously implemented workspace, continuous core, anticipation, reflective feedback and evidence runtime rather than duplicating those modules.

- The existing authenticated event-driven runtime feeds a single versioned, epoch-scoped, bounded world model with observed organizer, connection, diagnostics, memory and source availability. It retains 24 evidence-change events, six fixed review goals, the latest verified internal review and feedback/prediction summary.
- The isolated test Worker receives a five-minute cron pulse; the pulse performs deterministic read-only review of local evidence, not continuous sensing or model inference. It performs no production service RPC, network research, notification delivery, or external mutation. Foreground events continue to use the existing interaction pipeline; the schedule does not change production's cron.
- The existing cognition controller reconciles evidence and chooses reviews. V41 exposes their actual status and receipt; a review is not remediation. Every external action still requires separate explicit owner authorization through existing tool permissions. No arbitrary command execution or private companion-app control is added.
- An optional foreground question about recorded overlapping organizer entries is time/epoch/freshness checked, deduplicated by the existing spoken receipt mechanism, respects the existing quiet state, and does not alter the organizer.
- Say “Show your unified cognition”, “Pause background awareness” or “Resume background awareness”. Pausing stops scheduled pulses (a pulse already in flight may finish); foreground tools and their existing initiative policy remain independent.
- Stale or missing data is not evidence of current conditions. Revoked sessions cannot restore the V41 snapshot. No live microphone/camera/location surveillance is enabled and no claim of consciousness is made.

No additional paid inference provider or speech/UI change apart from the displayed build number. The five-minute cadence consumes ordinary test Worker and KV/DO usage; availability, quotas and actual scheduled execution depend on Cloudflare. An owner device test is still needed for live speech latency. All production writes remain disabled.

Verification: npm run check, npm test, npm run test:smoke; build only with wrangler.test.jsonc. Version upload, asset upload and cron configuration only for alfred-2-test.
