# Alfred Sapience Initiative — dependence-aware evidence closeout
**2026-12-30 (HST)** | Research-only, opt-in, no deployment

## Question

If several apparently distinct reports depend on one underlying source, can Alfred avoid mistaking them for independent confirmation? A synthetic reminder state is used as a binary claim; no real reminders, apps, recordings or personal data are accessed.

The preceding experiment showed that a two-root margin can fail under common-mode errors. It explicitly did not prove root independence. Lorenz et al. (2011), *How social influence can undermine the wisdom of crowd effect*, PNAS, doi:10.1073/pnas.1008636108 (https://pubmed.ncbi.nlm.nih.gov/21576485/), found that social influence can shrink judgment diversity and inflate confidence without improving collective accuracy. Koriat (2012), *The self-consistency model of subjective confidence*, Psychological Review, doi:10.1037/a0025648 (https://pubmed.ncbi.nlm.nih.gov/22022833/), motivates distinguishing internal consistency from actual correctness. Butlin et al. (2023), *Consciousness in Artificial Intelligence* (https://arxiv.org/abs/2308.08708), reviews theory-derived functional indicators; a narrow evidence gate is not a consciousness test.

## Method and scope

Pinned baseline: research/alfred-contested-claim-20261230 at 7628d8537ec65756034e5616ebaca28526efb103. This directory adds an alternative gate and tests, leaving the preceding implementation intact. Same prior replay-safe checkpoint, authorized goal generation, freshness, claim and root-lineage validation. Each admitted root must have a stable, nonempty, bounded dependency-group label on all matching aliases. Each coherent group votes once; contradictory roots/aliases veto their group. Missing/conflicting membership on an admitted root forces full abstention, instead of assuming that unknown dependencies are independent. Two-vote margin unchanged. No confidence probability is returned. Output requires human approval; action is always none. All inputs are bounded by the preceding gate; no I/O, monitoring, memory writes, permission grants, self-modification, or external actions.

Baseline is the actual previous assessContestedClaim gate on identical inputs (it ignores dependency labels). Six fixed-seed regimes, 600 trials each; symmetric truth, ordinary latent domain correctness 0.80. Independent: one root per domain; clustered: 1–4 records per domain; dominant wrong: one eight-root domain always wrong, others 1–4 roots each; incomplete: 12% root-label removal; erroneous splits: 30% randomly split labels per root; hidden common mode: all domains systematically wrong in 25% of trials. Each trial has 2–6 latent domains and 1–2 receipts per root. All seeds and assumptions are specified in the test file. No model fitting or threshold selection on these cases. The tests separately check safe abstention, group/alias contradictions, permissions, freshness, immutability, duplicates and the hidden-common-mode counterexample.

## Results

Node v24.24.0, 3,600 trials. Selective accuracy = correct / answered, coverage = answered / trials. Both must be considered.

| Regime | Baseline accuracy / coverage | Candidate accuracy / coverage | Baseline wrong → candidate wrong |
| --- | --- | --- | --- |
| Independent | 98.21% / 74.67% | 98.21% / 74.67% | 8 → 8 |
| Clustered | 91.97% / 87.17% | 97.56% / 75.17% | 42 → 11 |
| Dominant wrong cluster | 15.38% / 82.33% | 71.92% / 43.33% | 418 → 73 |
| Incomplete labels | 92.15% / 89.17% | 97.81% / 22.83% | 42 → 3 |
| Erroneous split labels | 93.16% / 90.17% | 94.53% / 85.33% | 37 → 28 |
| Hidden common mode | 65.44% / 90.67% | 66.80% / 80.33% | 188 → 160 |
| Overall | 76.18% / 85.69% | 87.64% / 63.61% | 735 → 283 |

Overall correct: 2350 → 2007; abstained: 515 → 1310. Paired transitions: 484 baseline-correct conclusions lost, 141 new correct conclusions recovered; 458 baseline errors prevented, six new wrong answers introduced. Net 452 fewer wrong conclusions (61.5% reduction), offset by 343 fewer correct conclusions. The intentionally harsh dominant-wrong regime is not a measured real-world event frequency. Results are not a general improvement guarantee.

Run from repository root:

    node --test tests/continuous-cognition.test.mjs tests/japan-cognitive-core.test.mjs research/sapience/*/experiment.test.mjs

Two runs: 63/63 tests passed each (including eight new tests). All emitted ALFRED_ metric lines were byte-identical between the two runs; combined metric lines SHA-256 6efabb03b001d566f1a3e516fe9d63db6b98a03620dd1c1d6ad58bb709330452. Only the research and two targeted core suites were executed, not the full production app/iPhone/audio/deployment suite.

## Limits and next decision

Dependency labels must originate in a trusted, read-only provenance boundary, not raw model output; this experiment does not implement or authenticate such an issuer. Labels cannot reveal hidden shared failure causes, and incorrect splitting may still amplify a vote. No calibrated confidence, generalized reasoning, device performance or consciousness is demonstrated. The gate is not integrated into production. An actual integration would need a permission-reviewed source catalog, independently curated labels, conflict monitoring, held-out real-world validation and human approval. Next research step, if continued, is selective confirmation against a genuinely separate permitted source (synthetic first). No merge or deployment is authorized by this closeout.
