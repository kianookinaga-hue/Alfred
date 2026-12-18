# Experiment 3 — Change-sensitive metacognition

**Date:** December 18, 2026  
**Status:** offline, isolated research. No deployment or runtime changes.

## What was inspected

At the start of this run, the newest research head in the repository was
`research/independent-listening-v1` at
`131b042a6d505c7c5ef0e58037bd895c17a36548`. It includes
the earlier self-directed research notebook and metacognitive core. The
metacognitive core is unchanged from its original research branch
`1f7f6d6bb91a320f8973feeedfc7668fa147d2cd`. The earlier
[metacognition report](METACOGNITION-CORE.md) showed a weakness on abrupt
changes in independently recorded memory-read diagnostics, motivating
this experiment.

See [the frozen protocol](change-sensitive-protocol.md) for research
references, fixed parameters, comparator definitions, synthetic data
generation, scoring rules and acceptance criteria. The aim is functional
belief revision and uncertainty evaluation only.

## Implementation

`change-sensitive-forecast.mjs` maintains a normalized mixture over
possible recent regime lengths using only past independently recorded
binary checks. A fixed 5% change hazard and Beta(1,1) prior give more influence
to a sustained change in outcomes while avoiding absolute confidence.
It is intentionally an experimental alternative, not a replacement for the
production diagnoser. The tested estimator reports a probability of the next
observed check succeeding; it cannot establish that the service is up now.

The code does not fetch, read or store personal records, modify security
or production logic, write prompts, schedule work, run tools or take actions.
The actual existing metacognitive state machine is imported unchanged into
the offline benchmark to ensure aligned issuance, scoring and expiration.
Candidate forecasts are frozen at the exact time the unchanged baseline
issues its forecast, then scored against the same subsequent eligible outcome.
No observations after issuance reach the predictor.

## Reproduced results

Node.js 24.24.0; 21 targeted tests passed (7 new and all 14 existing
metacognitive tests). Two complete benchmark runs produced byte-identical
JSON. The seven new tests cover minimum sample and freshness, rejection
of out-of-order and future data, finite bounded probabilities and symmetry,
independent mathematical enumeration of a small posterior, reaction to
sustained change, non-extreme response to one anomaly, purity and missing
time gaps.

Each regime contains 32 seeded simulation streams of 128 scheduled slots.
One regime uses deterministic alternation, so its streams are identical.
All results are synthetic and the regimes were authored for this experiment.
Lower Brier error is better; Brier error is mean squared probability error.

| Regime | Scored | Legacy | Change-sensitive | Fixed recency | Neutral | Persistence |
|---|---:|---:|---:|---:|---:|---:|
| Stable healthy | 4,000 | 0.09332 | 0.10438 | 0.09768 | 0.25000 | 0.15175 |
| Stable near-chance | 4,000 | 0.25400 | 0.26127 | 0.25811 | 0.25000 | 0.31112 |
| Abrupt degradation | 4,000 | 0.20784 | 0.13050 | 0.14063 | 0.25000 | 0.17087 |
| Abrupt recovery | 4,000 | 0.20882 | 0.13223 | 0.14222 | 0.25000 | 0.17137 |
| Repeated changes | 4,000 | 0.24684 | 0.17997 | 0.22398 | 0.25000 | 0.19175 |
| Linear drift | 4,000 | 0.23004 | 0.21569 | 0.21189 | 0.25000 | 0.25962 |
| Alternating | 4,000 | 0.25582 | 0.27305 | 0.27127 | 0.25000 | 0.56250 |
| Missing checks plus degradation | 2,940 | 0.23384 | 0.12841 | 0.14516 | 0.25000 | 0.16590 |
| **Pooled** | **30,940** | **0.21572** | **0.17989** | **0.18778** | **0.25000** | **0.25093** |

The candidate beat the legacy estimate in 162 of 256 streams, reduced
pooled error by 16.61% relative to the legacy and 4.20% relative to the
fixed-recency comparator, and passed all five predeclared provisional
criteria. There were 1,016 missing check slots and 44 expired predictions;
neither was scored as a failure. Some final unscored predictions also
remain beyond the end of the simulation.

The candidate nevertheless **lost** to the legacy in stable healthy,
stable near-chance and perfectly alternating regimes, and to the fixed
recency comparator for stable healthy, stable near-chance, linear drift
and alternating regimes. Neutral was also stronger in the near-chance
and alternating regimes. The 5% hazard is a design assumption, not a
measured service change rate. The results are not an independently
collected held-out dataset, and pooled error depends on our chosen regime
mix. Brier error alone does not isolate calibration from resolution.
Missingness may be informative in reality; this model ignores missing
outcomes and does not model elapsed-time-dependent change hazards.
No physical device, actual service, voice behavior or end-user assistant
quality was assessed. Do not replace the production algorithm yet.

## Reproduce

From the repository root, using Node 24:

```sh
node --test tests/metacognitive-core.test.mjs tests/change-sensitive-forecast.test.mjs
node research/sapience/change-sensitive-experiment.mjs
node research/sapience/change-sensitive-experiment.mjs --json
```

The complete numeric output is stored in
[change-sensitive-results.json](change-sensitive-results.json).

## Next research

Freeze this candidate and compare against a stronger regime-aware baseline
on an independently designed set of hidden synthetic streams with different
hazards, clustered failures and missingness mechanisms. Separately verify
whether source excerpts in the independent knowledge notebook actually
support the claimed proposition and flag conflicting evidence, rather than
treating retrieval as understanding. Before any integration, require an
independent review, full release suite, authorization and staged evaluation
with no effects on security or user-facing action decisions.

None of these tests establishes sapience or consciousness.
