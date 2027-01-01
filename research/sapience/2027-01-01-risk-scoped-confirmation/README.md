# Alfred Sapience Initiative — risk-scoped confirmation
**January 1, 2027 (HST)** | Research only: no production integration or deployment.

## Question and research grounding

Can Alfred return ordinary information without an unnecessary reference check
while keeping a stricter, separately authorized verification policy for
consequential claims? Yesterday's gate required every eligible decision to be
independently corroborated; the result was fewer errors but lower coverage.
Today we compare that actual implementation with a fixed, risk-scoped gate.
The claim is a synthetic binary assertion, not any real personal information.

- Desender, Boldt & Yeung (2018), *Subjective Confidence Predicts Information
  Seeking in Decision Making*, Psychological Science 29:761–778,
  https://doi.org/10.1177/0956797617744771. Human experiments found that
  confidence predicts information seeking even when accuracy is matched.
  This motivates selective information seeking, not a claim that Alfred
  experiences confidence or has a biologically equivalent mechanism.
- Chow (1970), *On optimum recognition error and reject tradeoff*, IEEE
  Transactions on Information Theory 16:41–46,
  https://doi.org/10.1109/TIT.1970.1054406. Rejecting uncertain decisions
  trades coverage for fewer recognition errors. The current rule is not
  optimal or calibrated; we measure its empirical tradeoff in our generator.
- Butlin et al. (2026), *Identifying indicators of consciousness in AI
  systems*, Trends in Cognitive Sciences 30:488–501,
  https://doi.org/10.1016/j.tics.2025.10.011. Theory-based indicators are
  investigative tools, not a definitive consciousness test. Our measurements
  are exclusively functional and cannot establish consciousness or sapience.

## Pinned baseline and scope

The latest cognition research branch was
`research/alfred-selective-confirmation-20261231`, pinned at
`8c847e58c45f1c95b647afee4d3daa4eed58db2b`. Twenty-five relevant files were
retrieved at that commit with verified Git blob hashes. Its 72 targeted tests
passed, and its emitted metric-line SHA-256 matched the prior report:
`21fb96dbdad029912cb596756a2c7d8b52ce3232cabe9e7d01b3454b224cc159`.

Three paired policies use exactly the same evidence in each trial:

1. **Direct:** unchanged `assessDependencyAware` from Dec 30.
2. **Always confirm (actual prior baseline):** unchanged
   `assessWithConfirmation` from Dec 31, which requires a fresh reference for
   every eligible non-abstaining baseline judgment.
3. **Risk scoped (candidate):** only an exact, unique, authorized, bounded
   owner-reviewed claim catalog row may select a risk class. The key is
   (goal ID, claim ID, generation); the code never derives a low-risk tier
   from arbitrary text. A routine result is explicitly provisional. A
   consequential result must additionally pass the earlier gate with the
   catalog's approved source/domain, current read-only authority, and a
   matching, next-ordinal challenge in the same confirmation stream.
   Absent/ambiguous/invalid catalog, denied authority and invalid, missing or
   disagreeing references lead to abstention/manual-review status.

A validated reference consumes the ordinal whether it agrees or disagrees;
a replay or gap is rejected. Invalid or unavailable references leave the
ordinal pending, for explicit retry/reconciliation. Checkpoint is passed in
and returned without mutation or I/O. There is no implicit reset. A
consequential claim with known root/domain overlap is still rejected by
the previous gate. All outputs retain `requiresApproval: true` and
`action: "none"`; the manual-review status is informational, not an actual
approval request, tool execution, or automatic fallback action. No real
queries, personal records, sensors, audio, external network, or AI calls.

## Reproduction

No added dependencies. From the repository root (tested with Node v24.24.0):

```sh
node --test tests/continuous-cognition.test.mjs tests/japan-cognitive-core.test.mjs research/sapience/*/experiment.test.mjs
```

Both runs: **81/81 passed** (72 existing + 9 new). Eight added targeted tests
cover catalog scope/ambiguity, informational disposition, reference authority,
replay/gap/disagreement, invalid/unavailable receipts, dependent domains,
revocation/expiration, immutable evaluation and explicit counterexamples.
The ninth test is the paired benchmark. To isolate it, run
`node --test research/sapience/2027-01-01-risk-scoped-confirmation/experiment.test.mjs`.
The complete metric JSON is emitted on the line prefixed
`ALFRED_RISK_SCOPED `. The identical JSON (without that prefix, newline
included) from each full run has SHA-256:
`3f01aa0353880135e94bc15e41057c99c1dbbde408e07f5fab5fd146636603c9`.

## Frozen synthetic benchmark

3,600 trials, 600 per regime, using fixed xorshift32 seeds in the test.
Truth is symmetric; true risk is consequential with probability .40.
Primary evidence: 2–6 domains, 1–4 roots per domain, 1–2 aliases per root;
each ordinary domain agrees with truth with probability .80 and its roots
share its stance. A hidden common error makes all primary domains wrong.
Reference has .95 accuracy and .95 availability by default; scarce reference
availability is .35. Regimes are routine/separate, hidden primary common
error (.25), scarce reference, joint hidden error (.25, reference shares
primary error), missing catalog (.20), and misclassified consequential
(.25 probability of mislabeling each true consequential claim as informational,
with .25 primary common-error probability). The exact counts are 2,142
informational and 1,458 consequential, with 114 absent catalog entries and
56 misclassified consequential entries. All sources, risks and trial truth
are synthetic. Truth is not supplied to the candidate. No fitting or
threshold tuning was performed.

Coverage = answered/trials; selective accuracy = correct/answered;
check = hypothetical eligible reference read, including unavailable reads;
no actual lookups or timing measurements occurred.

| Policy | True tier | Correct | Incorrect | Abstained | Coverage | Selective accuracy | Checks |
|---|---|---:|---:|---:|---:|---:|---:|
| Direct | All | 2264 | 527 | 809 | 77.53% | 81.12% | 0 |
| Always confirm | All | 1811 | 152 | 1637 | 54.53% | 92.26% | 2791 |
| Risk scoped | All | 2009 | 389 | 1202 | 66.61% | 83.78% | 1060 |
| Direct | Informational | 1348 | 299 | 495 | 76.89% | 81.85% | 0 |
| Always confirm | Informational | 1076 | 79 | 987 | 53.92% | 93.16% | 1647 |
| Risk scoped | Informational | 1306 | 298 | 538 | 74.88% | 81.42% | 0 |
| Direct | Consequential | 916 | 228 | 314 | 78.46% | 80.07% | 0 |
| Always confirm | Consequential | 735 | 73 | 650 | 55.42% | 90.97% | 1144 |
| Risk scoped | Consequential | 703 | 91 | 664 | 54.46% | 88.54% | 1060 |

Consequential incorrect judgments by regime (each policy scored on the same
trials):

| Regime | Direct | Always confirm | Risk scoped |
|---|---:|---:|---:|
| Routine/separate | 7 | 0 | 0 |
| Hidden primary common error | 64 | 4 | 4 |
| Scarce reference | 10 | 0 | 0 |
| Joint hidden error | 70 | 65 | 65 |
| Missing catalog | 5 | 1 | 1 |
| Misclassified consequential | 72 | 3 | 21 |

### Interpretation and limitations

Compared with always-confirm, the candidate makes 1,731 fewer hypothetical
reference checks (62.0%) and answers 435 more trials, but returns 237
additional incorrect results (including 18 additional consequential errors).
When the catalog is present and correctly classifies the claim, per-trial
consequential verdicts match always-confirm; the 18 extra consequential
errors all occur in the misclassification regime. Neither confirmation
policy solves hidden common error in both primary and reference sources.
The routine tier is not guaranteed true, and its lower checking cost does
not establish low latency, better conversational speech or real-world
accuracy. Manual review is not measured as a subsequent decision process.

Trusted-caller assumptions remain essential: independently curated correct
risk classes; immutable classification for a claim generation (a changed
classification requires a new generation); authenticated source and catalog
provenance; current permission snapshots and trusted time; unique
challenge streams never reset/reused; atomic, durable persistence of
checkpoint AND result before presenting it; serialization/concurrency and
rollback protection. The candidate does not enforce catalog-version history,
authenticate receipts, ensure actual causal independence, persist state,
or stop a trusted caller from substituting a false catalog or resetting
state. The synthetic fresh checkpoint per independent trial is intentional;
the sequential replay tests separately reuse the returned checkpoint.
No live iPhone or Alfred app was tested. Real users must not receive a
consequential verdict via this experimental gate yet. Even a corroborated
verdict is never authorization to act.

**Decision:** promising resource/coverage tradeoff, but not a validated
production safety improvement over always-confirm. Keep isolated. Next
experiment: pin a versioned owner-reviewed catalog to the checkpoint,
reject unreviewed tier downgrades and stale catalog generations, and
simulate authenticated explicit human review/revocation and concurrent
or replayed receipts. Reuse the paired misclassification and joint-error
stress regimes; require no additional consequential errors relative to
always-confirm under intended catalog transitions. Initial incorrect
classification and correlated false evidence remain separate challenges.
