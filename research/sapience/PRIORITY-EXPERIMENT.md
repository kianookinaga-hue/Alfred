# Experiment 2 — Grounded priority judgment

Hypothesis: integrating recorded appointment timing, task deadlines, and recent
system diagnostics can produce more context-sensitive recommendations than the
existing deadline-only task ranking. This is a functional assistant capability,
not evidence of phenomenal consciousness or human-level sapience.

## Implementation

`priority-briefing.js` recognizes narrow, natural-language priority questions
(e.g. "What should I focus on today?"), independently reads existing organizer
and diagnostic records, and ranks imminent appointments, same-start calendar
conflicts, due or overdue tasks and verified recent diagnostic failures. It
retains uncertainty about missing or stale sources, invalid dates, and untimed
appointments. It gives a reason for recommendations and performs no writes,
provider calls, or external actions. Calendar time is Honolulu local time.
The module is integrated through the existing `extendedDecision` path for text
and voice-enabled requests using that path.

Ordering is a hand-designed heuristic: it does not know the urgency, length,
or personal importance of a task. It does not detect overlapping events with
different start times or infer real-world circumstances. It makes no claims
about environmental sensing. This experiment is on a research branch, not
deployed. No actual organizer data was used for tests.

## Reproduce

```sh
node --test tests/priority-briefing.test.mjs tests/executive-core.test.mjs tests/decision-core.test.mjs tests/live-awareness.test.mjs tests/field-assistance.test.mjs tests/sapience-research.test.mjs
node research/sapience/priority-experiment.mjs
```

Local Node 24 results: all 53 selected tests passed, including 13 new tests.
On six hand-authored development cases, the integrated workspace selected
6/6 expected categories while the deadline-only baseline selected 3/6.
These are illustrative cases designed around the rule set, not an unbiased
held-out benchmark. The baseline is Alfred's existing task-priority logic,
not Siri. No comparison to Siri has been performed.

Full application regression, independent validation, voice testing and a
production release are not complete. A future experiment should freeze the
heuristic and use randomized or independently specified held-out situations
with constraints derived from the user's explicit preferences, distinguishing
success, unknown and error. For research background, see the Phase 1 README.
