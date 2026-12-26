# Alfred Sapience Initiative — current-goal revalidation on event replay
**2026-12-26 (HST)** | Research-only prototype; not imported by live Alfred.

## Question and research rationale

Can an event-driven personal assistant distinguish the fact that it has processed an event from the question of whether that event still supports a current, authorized intention?

Prospective memory is the ability to remember a future intention. Scullin, Bugg & McDaniel (2012), *Whoops, I did it again: Commission errors in prospective memory*, Psychology and Aging 27(1), 46–53, experimentally observed responses to previously relevant cues after participants were told the intention was complete. DOI: https://doi.org/10.1037/a0026112 ; full text: https://pmc.ncbi.nlm.nih.gov/articles/PMC3295914/. Bugg & Scullin (2013), *Controlling intentions: the surprising ease of stopping after going relative to stopping after never having gone*, Psychological Science, studied intention deactivation in three experiments; fulfilled intentions were easier to stop than unfulfilled ones in their tasks. DOI: https://doi.org/10.1177/0956797613494850 ; abstract: https://pubmed.ncbi.nlm.nih.gov/24091550/. These motivate separate tests of remembering and deactivating an intention, not a claim that a software retry is a human mental process.

Butlin et al. (2023), *Consciousness in Artificial Intelligence: Insights from the Science of Consciousness*, https://arxiv.org/abs/2308.08708, surveys theory-derived computational indicators of consciousness. This experiment evaluates a narrow functional control mechanism, not a consciousness indicator validation or a test of subjective experience. No established definitive consciousness test exists.

## Baseline and hypothesis

On 2026-12-26, the latest dated research-branch head identified among the repository's 36 research branches was `research/japan-cognitive-core` at `d87812bdaf9907058c55075522c8dec5fbfb26e5` (2026-12-22 06:32 UTC). Its branch-specific GitHub Actions test run reported success. The two existing research modules and their tests were retrieved at that exact SHA and local blob hashes matched GitHub.

The actual baseline, `advanceCognition` in `research/continuous-cognition.mjs`, checks whether an incoming event ID has been seen and immediately returns the previous state if so. That avoids repeat learning, but it also returns a cached assessment even if the supplied authoritative goals now differ or the wall clock has advanced. A retry can therefore retain a proposal for a now-revoked/finished goal, a lower-priority goal, or an expired observation. On new events, the baseline purges revoked observations and counters but retains evidence of completed authorized goals.

**Hypothesis:** separating event idempotence from assessment revalidation should suppress stale/inactive proposals while preserving valid selections, without double-counting outcomes.

The candidate wraps the original transition logic, so a previously seen event is never processed again within the baseline's replay window. Every call, including retries, separately recomputes initiative from the authoritative current goal snapshot and a caller-supplied trusted nondecreasing decision clock. It excludes inactive goals, drops their active evidence and prediction counters, expires evidence at the same one-hour threshold used by the existing evaluator, retains the accepted event timestamp, and keeps proposals explicitly subject to human approval. Duplicate goal identities and invalid/regressing decision clocks are rejected rather than interpreted. Generic historical outcome records remain intact; this is not a data-erasure API.

## Reproduction

Node v24.24.0 was used locally (the existing branch's CI uses Node 22). From repository root:

```sh
node --test tests/continuous-cognition.test.mjs tests/japan-cognitive-core.test.mjs research/sapience/2026-12-26-goal-revalidation/experiment.test.mjs
```

No external model, libraries, network calls, device inputs, private records or credentials are needed. The paired deterministic experiment seeds two synthetic goals with two observations each and one outcome each, then crosses nine independently labeled current-goal snapshots, four observation ages (including both sides of the one-hour boundary), and three deliveries (old observation retry, old outcome retry, new tick). There are 108 matched scenarios per implementation. The expected selected goal is specified in the fixture table before running either implementation; at/after expiry no goal should be proposed. The existing evaluator's priority and threshold rules are not retuned.

## Measured results

| Metric (108 paired scenarios) | Existing research core | Candidate |
|---|---:|---:|
| Correct selected goal or abstention | 40/108 (37.0%) | 108/108 (100%) |
| Proposals for inactive goals | 48 | 0 |
| Proposals backed by expired evidence | 36 | 0 |
| Missed or incorrect expected valid selection | 20 | 0 |
| Cases retaining inactive evidence/counters | 56 | 0 |
| Cases with unexpected outcome updates | 0 | 0 |

Error categories overlap; do not sum them. A proposal is an internal suggestion requiring approval, not an executed action. These are not estimates of real-life error rates.

**25/25 local test functions passed** (18 existing branch tests plus 7 new tests, including the paired matrix). Additional checks cover current snapshot revocation on a duplicate, reauthorization needing new evidence, completion/reopening, replay idempotence, expiration with an old event timestamp, a regressing clock, ambiguous goal identities, out-of-order events and reserved string goal IDs. Two successive experiment runs emitted byte-identical metric summaries. The candidate preserves the existing evaluator's approval requirement and never invokes tools, changes external state, or adds a surveillance capability.

## Limitations and safety boundary

- The deterministic matrix deliberately stresses a specific known failure mode. It is not a held-out representative user distribution, a latency benchmark or an evaluation of general intelligence. Text and speech models, actual iPhone behavior, full repository tests, and production integration were not exercised.
- Candidate assumes a fresh authoritative goal snapshot and trusted decision clock on every call; it cannot detect a revocation/regrant that happens entirely between observations of the authorization state. It also cannot attribute a delayed event to a previous authorization generation. Actual permissions must be checked again at any future execution boundary, and no action execution is implemented here.
- An observed completion/revocation purges **active** evidence and predictions. That is a conservative research policy; it can lose useful historical statistics for re-opened goals. Historical generic outcomes are separate and are not purged.
- The baseline's capped 256-ID replay buffer and 128-entry outcome/observation limits remain. Long-delayed replays after ID eviction, persistent state corruption, auth-snapshot integrity, asynchronous delivery, concurrency and restart durability require further review. This is not a security audit.
- This wrapper is opt-in research code only; it was not wired into production, and the original branch remains unchanged. It introduces no new permissions, self-modification, monitoring or external actions.

## Next experiment

Test authorization generations (an opaque revision from an authoritative permission source) on synthetic delayed-event and revoke/regrant traces. A receipt recorded under an old generation should not seed fresh evidence after a regrant, including when the assistant did not observe the intermediate revocation. Compare against this candidate while preserving valid new evidence, no double counting, and explicit approval. No production merge or deployment without separate approval.
