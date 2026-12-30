# Alfred Sapience Initiative — contradictory evidence and selective abstention
**2026-12-30 (HST)** | Research-only, isolated, opt-in assessment

## Question and scientific motivation

Can Alfred handle independent reports that disagree on a defined binary claim, instead of counting all observations as support or forcing a conclusion from a narrow majority? Example: two permitted interfaces report contradictory states of the same synthetic reminder; the assistant should distinguish support, opposition and insufficient evidence. This experiment does not access any actual reminder, audio, app, person or device.

- Koriat (2012), *The self-consistency model of subjective confidence*, Psychological Review 119(1), 80–113, https://doi.org/10.1037/a0025648 ; https://pubmed.ncbi.nlm.nih.gov/22022833/. The model and experiments link confidence to consistency of sampled representations, but consistency predicts correctness only when the shared representations are valid. This motivates explicitly testing shared mistaken evidence, not asserting that Alfred reproduces human confidence or experience.
- Geifman & El-Yaniv (2017), *Selective Classification for Deep Neural Networks*, NeurIPS, https://arxiv.org/abs/1705.08500 ; https://papers.neurips.cc/paper_files/paper/2017/hash/4a8423d5e91fda00bb7e46540e2b0cf1-Abstract.html. Selective classification trades coverage for lower error among accepted predictions. Our fixed rule is much simpler; we report observed coverage and error, not their statistical guarantees.
- Butlin et al. (2023), *Consciousness in Artificial Intelligence: Insights from the Science of Consciousness*, https://arxiv.org/abs/2308.08708. The report proposes computational indicator properties based on several scientific theories. This narrow functional decision experiment does not establish subjective experience, consciousness or sapience. There is no established definitive test.

## Baseline and hypothesis

On December 30, all 40 listed research heads were inspected. The latest was `research/alfred-evidence-lineage-20261229` at `5a702d4a39a4f15eb4582082937329fd108f3b4d`. The relevant blobs were fetched at that pinned commit, hashes matched, and the prior 48 targeted tests passed.

The new experiment uses the previous replay-safe checkpoint and lineage gate unchanged. Previous initiative scoring groups unique roots, but does not distinguish whether an observation supports or opposes a claim; it is a priority heuristic, not a truth classifier. For clarity, we include a deliberately weak **positive-only proxy**: map the previous goal proposal to a positive claim verdict and its absence to abstention. This is not a claim about the prior system's truth-classification accuracy. The primary baseline is **matched-information signed-root majority**: same verified roots and polarities as the candidate, choose the larger side, abstain on ties.

**Hypothesis:** use a fixed two-vote margin over signed acquisition roots, improving selective accuracy at a coverage cost under independently informative evidence, but potentially failing when roots share a systematic error.

Read-only candidate `assessContestedClaim` calls yesterday's `assessIndependentEvidence` to validate provenance and select representatives. Then it examines matching aliases for each admitted root. Stances are bound to a fixed synthetic claim identity within a goal generation. A missing/unknown or incompatible claim/stance, inconsistent acquisition time, or opposing stances within one root make that root ambiguous (neither vote). Receipt IDs and aliases cannot add additional roots. The candidate cannot reinstate roots excluded by the previous gate. A misbound alias can conservatively veto support but not add it. It rechecks authorization at assessment, abstains for inactive/unbound state, returns no action, and requires human approval.

Decision rule declared before the experiment: count verified supporting roots S and opposing roots O. Choose supports if S-O >= 2, opposes if O-S >= 2, else abstain. A nominal log-odds output is (S-O) × ln(3), derived from symmetric independent 75%-accurate votes and an equal prior. This is a **model assumption**, not source reliability measurement or guaranteed confidence. No thresholds were fitted to the evaluation data. The new interface is not connected to the production proposal path.

## Reproduce

Node v24.24.0; no packages or network needed. From repository root:

```sh
node --test tests/continuous-cognition.test.mjs tests/japan-cognitive-core.test.mjs research/sapience/2026-12-26-goal-revalidation/experiment.test.mjs research/sapience/2026-12-27-authorization-generation/experiment.test.mjs research/sapience/2026-12-28-replay-checkpoint/experiment.test.mjs research/sapience/2026-12-29-evidence-lineage/experiment.test.mjs research/sapience/2026-12-30-contested-claim/experiment.test.mjs
```

Four frozen xorshift32 seeds (0x231adc81, 0x82b6cda2, 0xa7e2096b, 0x198da769), 600 synthetic trials each. Latent binary truth generated with equal probability, unknown to both methods. Each trial has 1–7 originating observations and 1–3 receipt aliases per root. Ten percent of roots lack attestations; in roots with at least two aliases, an 8% chance of a contradictory last alias makes the root ambiguous. Independent per-root correctness q is 0.75, 0.60 or 0.90; the fourth regime has q=0.85 except on a 25% common-cause draw when every root is wrong. All events are submitted to the existing checkpoint; forward/reversed order alternates. Ground truth is not part of input. The oracle verifies exact valid root counts from the generator; performance is scored against latent truth, not the candidate decision rule. This is a deterministic synthetic evaluation, not a representative real-user validation. No model or data fitting; no private records.

## Actual measured results

| All 2,400 trials | Positive-only proxy | Signed-root majority | Two-vote margin |
|---|---:|---:|---:|
| Answered | 1,966 | 2,109 | 1,360 |
| Correct answers | 966 | 1,697 | 1,160 |
| Incorrect answers | 1,000 | 412 | 200 |
| Abstentions | 434 | 291 | 1,040 |
| Coverage | 81.9% | 87.9% | 56.7% |
| Accuracy among answered | 49.1% | 80.5% | 85.3% |

| Regime (600 each) | Majority accuracy / coverage | Margin accuracy / coverage |
|---|---:|---:|
| Nominal independent 0.75 | 86.7% / 85.5% | 95.0% / 53.3% |
| Weak independent 0.60 | 63.4% / 79.7% | 70.5% / 36.7% |
| Strong independent 0.90 | 97.2% / 94.2% | 99.5% / 69.0% |
| Common-cause shift | 72.3% / 92.2% | **71.2% / 67.7%** |

Accuracy is conditional on answered cases; coverage is answered divided by trials. The candidate withheld **537 correct majority answers**, as well as 212 incorrect ones. Both answers and abstention costs matter. In the common-cause stress test, conditional accuracy *decreased*, despite fewer answers. This is concrete counterevidence to assuming agreement implies correctness. We also measured nominal Brier score (mean squared probability error for logistic of nominal log odds, across all trials): overall 0.1710; nominal 0.1239, weak 0.2645, strong 0.0467, common-cause 0.2489. For a fixed neutral 0.5 probability the Brier score is 0.25. The weak regime was worse than that neutral comparator; these numbers do not establish real-world calibration.

**55/55 targeted local test functions passed** (48 prior + seven new including the 2,400-trial experiment). Two successive runs emitted byte-identical metrics. Additional cases cover balanced and narrow-margin evidence, alias conflict, independent recovery, origin-time expiry, missing provenance, mismatched claim or unknown stance, revoked/completed/changed generations, duplicated/contradictory records, read-only evaluation and deliberately wrong consensus. A test explicitly demonstrates that the candidate can be wrong even when confidently supported; passing the suite means meeting the stated contract, not perfect truth accuracy.

## Limitations and oversight

- Trusted source provenance, polarity and claim identity are assumed rather than authenticated or inferred. Distinct root IDs may be correlated, biased, fabricated or jointly wrong. The common-cause regime demonstrates that a stricter agreement margin is not sufficient; no guarantee of safety, correctness or calibrated uncertainty.
- Fixed symmetric reliability, equal prior, binary claims and synthetic error distributions are simplifications. No semantic entailment, natural-language interpretation, live correction, evidence hierarchy, source-specific reliability learning or repeated cross-claim context. The weak/common-mode results are meaningful limits, not defects hidden by aggregation.
- Abstention can harm usefulness and may require interactive confirmation; we did not measure user experience, latency or the penalty of missed valid answers. No production integration, action execution, privacy-invasive inputs, surveillance, self-modification, raw transcripts or external I/O. No actual iPhone, full repository or deployment tests. Actual permission checks and human review would still be necessary at an execution boundary.
- All future runtime callers must treat abstention/error as a reason to withhold a conclusion, not substitute the previous positive-proposal proxy. Real source reliability and provenance would need separate validation before integration.

## Next experiment

The common-cause failure is the priority: compare a dependence-aware, bounded uncertainty policy against this candidate on seeded data with explicit trusted dependency-group metadata and imperfect group labels. Measure accuracy and coverage by independent and shifted regimes, not just pooled accuracy; report missed correct judgments and any remaining overconfidence. Keep approval-only behavior and no production merge or deployment.
