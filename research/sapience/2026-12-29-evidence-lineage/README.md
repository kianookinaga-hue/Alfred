# Alfred Sapience Initiative — provenance-aware corroboration
**2026-12-29 (HST)** | Research-only, isolated experiment

## Research question

When two different receipt IDs describe the same acquisition, can Alfred avoid interpreting the copies as independent corroboration, while retaining genuinely distinct evidence?

This addresses an important difference between yesterday's transport replay checkpoint (the same receipt delivered twice) and semantic duplication (two separate receipts reporting the same underlying observation). An example is two permitted app interfaces forwarding one reminder receipt. More reports are not necessarily more evidence.

### Research reviewed

- Johnson, Hashtroudi & Lindsay (1993), *Source monitoring*, Psychological Bulletin 114(1), 3–28. https://doi.org/10.1037/0033-2909.114.1.3 ; https://pubmed.ncbi.nlm.nih.gov/8346328/. Their framework concerns judgments about where memories and knowledge originate. We use explicit origin identity as an engineering analogy, not as a model of human subjective memory.
- Lorenz, Rauhut, Schweitzer & Helbing (2011), *How social influence can undermine the wisdom of crowd effect*, PNAS 108(22), 9020–9025. https://doi.org/10.1073/pnas.1008636108 ; https://pubmed.ncbi.nlm.nih.gov/21576485/. Their controlled estimation experiment (144 participants) found that exposure to others' estimates could reduce diversity without improving collective error. This motivates the risk of counting correlated reports as distinct supporting evidence; it does not establish a particular software algorithm.
- Hahn, Harris & Corner (2009), *Argument Content and Argument Source: An Exploration*, Informal Logic 29(4). https://doi.org/10.22329/il.v29i4.2903. Their two empirical studies examined the importance of source reliability to argument strength. Here we require source provenance for a narrow proposal gate, not calibrated Bayesian probabilities.
- Butlin et al. (2023), *Consciousness in Artificial Intelligence: Insights from the Science of Consciousness*, https://arxiv.org/abs/2308.08708. This study proposes computational indicators derived from scientific theories. Our engineering test is not a validation of those indicators or a test for subjective experience; no established definitive test of consciousness or sapience exists.

## Baseline and method

Checked all 39 listed research heads on 2026-12-29. Latest: `research/alfred-replay-checkpoint-20261228` at `46041525f5c2e54e8ba2dfdd4ff692c62c91c7a7`. Pinned relevant blobs were fetched and locally hash-verified, and all 40 existing targeted tests passed before changes.

The baseline is the actual assessment returned by yesterday's replay-safe controller, which uses `evaluateInitiative`. The evaluator counts distinct observation IDs for each goal and scores priority × min(1, observationCount / 2). Replaying an identical sequence is already prevented, but two IDs from the same origin still count twice.

**Hypothesis:** for proposal scoring, replace accepted-receipt count with count of verified, fresh acquisition roots scoped to the current goal and authorization generation; preserve the existing score, cooldown, threshold and approval flag.

The candidate is a pure, read-only assessment over the exact accepted checkpoint state, with separate provenance attestations supplied by an assumed trusted issuer. Each bounded record binds observation ID, goal ID, generation, receipt timestamp, origin identity and acquisition timestamp. Unverified/misbound receipts are excluded. Identical repeated attestations are harmless, conflicting attestations for one observation invalidate it, and conflicting acquisition times within one root invalidate that root. Freshness is measured from origin time as well as receipt time, so a new alias cannot revive an expired acquisition. Only one deterministic representative per root contributes. Rechecks current goal membership, completion and generation before scoring; future, invalid, regressing or oversized inputs fail closed. The existing controller and its underlying 0.5 threshold are not changed (a priority-1 goal can still qualify from one root). Scores are heuristic priority scores, **not probabilities or calibrated confidence**.

The checkpoint does not collect or persist lineage. The extra, bounded attestation table is a synthetic input to this experiment (up to 256 records, 128 accepted observations and 128 goals). The candidate uses only necessary metadata, returns count diagnostics, and does not modify state, authorize, execute actions, monitor people, use network tools or alter code. A future caller must exclusively consult the new assessment at the proposal boundary, not fall back to the baseline proposal on abstention. No runtime caller is modified.

## Reproduce

Node v24.24.0. From repository root (no packages, network, credentials or personal data needed):

```sh
node --test tests/continuous-cognition.test.mjs tests/japan-cognitive-core.test.mjs research/sapience/2026-12-26-goal-revalidation/experiment.test.mjs research/sapience/2026-12-27-authorization-generation/experiment.test.mjs research/sapience/2026-12-28-replay-checkpoint/experiment.test.mjs research/sapience/2026-12-29-evidence-lineage/experiment.test.mjs
```

The deterministic paired matrix crosses 12 independently labeled evidence patterns for goal A (empty, single, aliases, independent, mixed, missing, partial, old-generation, expired-root, conflicting-origin, conflicting-attestation, and misbound-time), four control patterns for goal B, two priority orderings (0.9/0.7, 0.7/0.9), and two receipt/attestation orders (forward/reversed). All observations are actually delivered to the prior checkpoint at a fixed receipt timestamp; origin time is separately supplied. Independent root counts are explicitly labeled in the fixture. Expected selections and scores use those counts and the pre-existing score formula, not the candidate's output. Both approaches see the same accepted state and current goals; only the candidate is given explicit root provenance. This is a contract test for exploiting that new information, not a matched-information intelligence comparison.

### Actual measured results

| Metric (192 paired scenarios) | Prior controller | Provenance gate |
|---|---:|---:|
| Correct goal selection or abstention | 68/192 (35.4%) | 192/192 (100%) |
| Exact correct selection and both priority scores | 48/192 (25.0%) | 192/192 (100%) |
| Unsupported proposal when reference abstains | 104 | 0 |
| Wrong goal when another is supported | 20 | 0 |
| Missed supported proposal | 0 | 0 |
| Cases with an overstated priority score | 144 | 0 |
| Cases with understated priority score | 0 | 0 |

Error metrics overlap. Counts are synthetic proposal outcomes, not actual executed actions or estimates of real-world error rates.

**48/48 targeted local tests passed** (40 prior + eight new, including the 192-case matrix). Two repeat runs emitted byte-identical metric summaries. Additional checks cover recovery after independent evidence arrives, acquisition-time expiration, completion/revocation/regrant at assessment, rejecting a lineage claim for a buffered unaccepted receipt, conflicting/duplicated attestations, preserved cooldown and priority-1 behavior, bounds, malformed input, read-only state and synthetic private-field exclusion.

## Limitations and integration boundary

- The experiment furnishes idealized authoritative lineage labels. Distinct root labels are not proof of statistical independence, truthful conclusions, independent sensors or semantic correctness. Forged, misassigned, reused or correlated-but-differently-labeled roots are not solved. Actual provenance issuance, authentication, trust calibration, partial correlations and multi-source semantics require separate work.
- The candidate abstains or lowers scores when attestation is missing or ambiguous; it can miss useful real information when metadata is unavailable. Origin freshness is inherited from the one-hour policy; a single high-priority root can still trigger an approval-only proposal. The experiment neither calibrates confidence nor treats repeated outcome receipts with different IDs; prior outcome counters and memory are unchanged. Aliases may still evict useful observations from the bounded memory before this gate sees them.
- Trusted fresh checkpoint, permission snapshot, origin bindings and monotonic decision clock are assumed. The table is ephemeral, not joined to durable checkpoint state; no cryptographic authenticity, race handling, authorization enforcement at execution or storage/erasure policy is implemented. No raw data or personal information was accessed. Any future caller must withhold proposals on validation failure, recheck permissions, and preserve human approval.
- The matrix was designed for this known failure mode. It does not establish speech quality, real-world reasoning accuracy, general intelligence or consciousness. Full repository suite, physical iPhone, production integration, actual permissions and latency remain untested. No main-branch merge/deployment.

## Next experiment

Test **contradictory observations with uncertainty-aware abstention**: extend a research-only decision layer to distinguish independent support from independent disagreement on a defined synthetic claim, compare against a simple majority/positive-evidence baseline, and measure selective accuracy and coverage (including false abstentions). Maintain provenance, authorization, and explicit human approval. Avoid treating an uncalibrated score as a probability.
