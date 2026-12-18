# Experiment 3: change-sensitive diagnostic prediction (protocol)

Date: 2026-12-18. Scope: synthetic, offline, no production integration.

## Research question and rationale

Does a fixed Bayesian mixture of possible recent regime lengths improve
prediction of the next independently reported memory-read diagnostic when
conditions change, compared with Alfred's original smoothed 64-observation
mean? This is one measurable functional prediction skill, not a test of
subjective awareness, free will or general intelligence.

- Nassar et al. (2010), [*An approximately Bayesian delta-rule model explains
  the dynamics of belief updating in a changing environment*](https://doi.org/10.1523/JNEUROSCI.0822-10.2010):
  evidence from human experiments distinguishes random noise from changes
  in an underlying process. Our binary fixed-hazard mixture is inspired by
  the functional question, not a replication of their model or experiment.
- Fleming and Lau (2014), [*How to measure metacognition*](https://doi.org/10.3389/fnhum.2014.00443):
  probabilistic judgments can be evaluated against observed correctness;
  Brier error combines aspects of calibration and resolution.
- Butlin et al. (2026), [*Identifying indicators of consciousness in AI
  systems*](https://doi.org/10.1016/j.tics.2025.10.011): theory-derived
  properties can inform uncertain assessment, not conclusively establish
  consciousness.

## Frozen design for this run

The current `metacognitive-core.js` is used unchanged as the primary
baseline and as the event/expiry scheduler, so all comparators are scored
on exactly the same independently generated events. Compute each candidate
only when the baseline issues a prediction; freeze it until the next
eligible later check is scored. Never fit or choose parameters using the
evaluation outputs. This protocol is versioned in the research commit,
not independently preregistered.

Candidate: beta-Bernoulli mixture with fixed change hazard 0.05 per verified
observation, Beta(1,1) prior, maximum 64 past observations, three-check minimum
and 35-minute freshness. The model assumes changes occur between observed
checks, not in clock time. It cannot know whether a specific check is
correct; missing checks are not treated as failures.

Comparators: actual unchanged legacy probability; 0.5 constant; persistence
(0.75 following pass or 0.25 following failure); fixed exponential recency
with eight-observation half-life and matching Beta(1,1) prior.

Evaluation: eight declared synthetic regimes, 32 deterministic seed streams
per regime, 128 scheduled 15-minute slots per stream. Pseudorandom outcomes
are generated from predeclared rates; the candidate sees only past observed
outcomes, never rates, seed, regime labels or future data. Missing outcomes
are not scored and actual baseline expiry rules remain authoritative.
Regimes: stationary healthy (0.90), stationary near-chance (0.55), abrupt
degradation (0.90 to 0.15 halfway), abrupt recovery (0.15 to 0.90 halfway),
repeated changes (0.85/0.15 every 24 slots), linear drift (0.90 to 0.10),
deterministic alternation, and abrupt degradation with missing checks
(independent 15% missing plus a blackout at slots 56–69). A seeded Mulberry32
generator produces each stream; the seed is a deterministic function of
regime index and run number. No parameter search or selection on outcomes.

Print per-regime paired mean Brier errors and proportion of seeds beating
the legacy baseline. Include pooled metrics over all scored trials; report
all regimes, not only positives. Lower Brier error is better.

A priori provisional engineering gate: aggregate candidate Brier must beat
the unchanged legacy baseline; both single-change regimes (degradation and
recovery) must improve; stable healthy and stable near-chance errors must
not worsen by more than 0.02 absolute. Do not infer readiness to deploy if
this gate passes. Compare the candidate to the stronger recency comparator
and explicitly report losses. If the gate fails, preserve results rather
than tuning on these same data.

## Scope

The estimator is a pure module under research/sapience: it does not change
Alfred's predictions, diagnosis, safeguards, permissions, prompts, tools,
or runtime. No live user data, network/API use, background job, code
self-modification or autonomous action. A forecast is not a diagnostic
receipt; even a high predicted probability cannot certify safety or
availability.
