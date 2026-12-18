# Event-driven independent executive reviews (v2)

This experimental branch replaces the scheduled executive decision call with
opportunities arising from new application activity. An authenticated conversation
completion, committed calendar mutation, or changed engineering check can offer
a review. The routine maintenance heartbeat, notifications, awareness and existing
metacognitive/legacy cognitive reflection cycles remain unchanged; they are not
the new executive review scheduler. The Worker is still event-driven, not a
continuously running conscious process.

## Decision contract

The existing conversation provider receives a restricted aggregate evidence
snapshot (counts, data availability, diagnostic status, correction categories,
and up to four recent job outcomes). It chooses one of:

- Daily plan or task priority review from existing organizer entries.
- System review of independently saved diagnostics (only when recent).
- Feedback review of distinct explicit correction signals in conversation
  history. The report lists categories and priorities, not verified mistakes.
- Idle: no work is forced.

The selector is called only for changed evidence, not each conversation. The
Durable Object claims an atomic ticket, deduplicates evidence using a hash,
caps paid decision opportunities at six per rolling 24 hours and imposes a
two-minute minimum interval. These are limits, not an execution schedule.
There is no retry timer: a later application event must provide an opportunity.
The review state records chosen/completed/idle/insufficient-evidence/provider-
unavailable outcomes, and the existing owner-only executive status reports
which cycles were event-driven. The user can ask “Alfred, what have you been
working on?” or “Show me your executive activity.”

No additional speech generation, push notification, user-data modification,
camera or microphone activation, unrestricted web search, automatic deployment,
or self-modification is permitted. A security epoch check before reads, before
the ticket, and after inference prevents completing work under revoked access.
The existing chat response proceeds without awaiting the background review.
Only aggregate counts and status enter the selector; private tasks may appear in
the existing owner-only report, not in the selector. Event signals can be
missed if eventually consistent KV returns older data, or if an opportunity
falls inside the budget/cooldown; a later event can reconsider changed evidence.
The service does not claim continual operation, free will or subjective experience.

## Verification

Run `node --test tests/event-executive.test.mjs`, `npm test`,
`npm run check`, and `npm run build` (dry run). The test harness uses simulated
storage, model decisions and security state. A staged Worker and real device
latency, provider-choice quality and quota consumption remain to be measured
before release. No production deployment is requested by this change.
