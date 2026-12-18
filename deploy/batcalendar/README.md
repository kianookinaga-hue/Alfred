## BatCalendar Cloudflare Worker

Standalone production URL: https://batcalendar.kianookinaga.workers.dev/

Upload `worker.mjs` as the main ES module on Worker `batcalendar`, compatibility date `2026-12-02`, with service binding `ALFRED` targeting production Worker `alfred`. Enable workers.dev and disable preview URLs. The worker forwards only the calendar and owner-auth routes; Alfred owns authentication, existing organizer records and voice integration. No duplicate KV namespace or credentials are needed.

Test: `node --test deploy/batcalendar/worker.test.mjs`.
