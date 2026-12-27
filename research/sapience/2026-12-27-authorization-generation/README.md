# Alfred Sapience Initiative — generation-scoped context and memory
**2026-12-27 (HST)** | Research only; no production integration or deployment

## Research question

Can Alfred distinguish a currently authorized intention from evidence collected under a previous authorization, even if the assistant never observed the intermediate revocation? Example: a user cancels and later reauthorizes a reminder; delayed receipts from the old authorization must not become evidence for the new reminder.

### Scientific motivation

- Johnson, Hashtroudi & Lindsay (1993), *Source monitoring*, Psychological Bulletin 114(1), 3–28. https://doi.org/10.1037/0033-2909.114.1.3 ; https://pubmed.ncbi.nlm.nih.gov/8346328/. Their framework emphasizes attributing the origins and context of remembered information. Our explicit generation metadata is an engineering analogy, not a model of phenomenal recall.
- Radvansky & Zacks (2017), *Event Boundaries in Memory and Cognition*, Current Opinion in Behavioral Sciences 17, 133–140. https://doi.org/10.1016/j.cobeha.2017.08.006 ; https://pmc.ncbi.nlm.nih.gov/articles/PMC5734104/. This review discusses event segmentation and updating mental event models, including the difference between current and past event representations. We use a discrete permission-context boundary to separate current evidence from prior evidence, not to reproduce human event cognition.
- Butlin et al. (2023), *Consciousness in Artificial Intelligence: Insights from the Science of Consciousness*, https://arxiv.org/abs/2308.08708. The report proposes theory-derived computational indicators; our experiment tests a narrow functional control mechanism, not these indicators as a complete framework or a test of consciousness. No established definitive test for consciousness or sapience exists.

## Starting point and method

The latest research head among all 37 listed research branches, checked on 2026-12-27, was `research/alfred-goal-revalidation-20261226` at `54e0904259713a8a7897a38ac47baeb575a08b19`. Source, tests and documentation were retrieved at that SHA; local file hashes matched GitHub. The 25 existing targeted tests passed before any changes.

Yesterday's actual `advanceWithRevalidation` function is the baseline. It separates event processing from goal revalidation, but the identity of a currently authorized goal is only its ID. A goal can be revoked and regranted under the same ID without an intermediate observation, causing previous observations and prediction counters to remain active. Further, a delayed receipt can be admitted despite belonging to an earlier authorization.

**Hypothesis:** an explicit per-goal authorization generation can keep active evidence and learning scoped to the current context, without losing evidence for unrelated goals or suppressing valid new-generation observations.

The candidate wraps the prior controller, preserving the underlying score, TTL (one hour), bounded memory/replay buffers and approval-only proposal behavior. The test fixture supplies a trusted snapshot and generation attached to each goal-scoped observation or outcome. When the active generation changes, the candidate discards that goal's active observations and prediction counters (including old unversioned state); it rejects missing, foreign, obsolete or inactive-generation receipts without adding them to observation history, reflection history or replay IDs, or advancing the accepted-event clock. It still reassesses current valid evidence after rejection. A fresh matching receipt is handled by the original transition; replay remains idempotent within the retained replay window. Generic historical outcome summaries already in memory are preserved.

**A generation is a revision label, not a credential.** The experiment assumes an authoritative source issues fresh nonreused generations and binds each receipt to the correct goal and generation at acquisition. A trusted current snapshot and decision clock are supplied by the caller. No external permission system, receipt signature, authentication, data store or action execution is implemented. No new permissions, surveillance, self-modification or external actions are added.

## Reproduce the experiment

Node v24.24.0 was used locally. From the repository root:

```sh
node --test tests/continuous-cognition.test.mjs tests/japan-cognitive-core.test.mjs research/sapience/2026-12-26-goal-revalidation/experiment.test.mjs research/sapience/2026-12-27-authorization-generation/experiment.test.mjs
```

The paired matrix seeds two goals with two observations and one outcome each, then crosses seven independently labeled authoritative snapshots with 21 deliveries apiece (one tick plus two target goals × two event types × five delivery variants). Delivery variants are current, old, another goal's, missing, and a replay of an original receipt. A receipt marked old still belongs to the current generation if the generation has not changed. All times are deterministic and observations are initially fresh. The oracle independently specifies retained grants, valid new inputs, selected goal or abstention, expected observation IDs, counts and history. No fitted thresholds or external model. No user data, recordings, network, dependencies or credentials.

### Actual local results

| Metric (147 paired scenarios) | Yesterday's candidate | Generation-aware candidate |
|---|---:|---:|
| Exact match to expected memory, predictions, history and selected goal | 52/147 (35.4%) | 147/147 (100%) |
| Incorrect selected goal or abstention | 42 | 0 |
| Unexpected observation sets | 71 | 0 |
| Incorrect prediction counters | 71 | 0 |
| Cases recording an invalid new receipt in memory or history | 64 | 0 |
| Incorrect reflection history | 40 | 0 |

Categories overlap; do not add them. These are scenario-level metrics under an intentionally selected failure-mode matrix, not estimates of real conversation performance or actual unauthorized actions. All selected proposals require approval.

**33/33 local test functions passed** (25 prior tests, 8 new tests including the 147-case paired matrix). Two repeated executions emitted byte-identical new metric summaries. Additional checks cover unnoticed and noticed revoke/regrant, two current observations restoring a valid proposal, delayed outcomes, current outcome replay, JSON serialization/restart of in-memory state, conservative migration of legacy state, rejected IDs not poisoning valid receipt admission, invalid or ambiguous snapshots, clock regression, out-of-order events, reserved goal IDs, and TTL expiry.

## Limitations and safeguards

- The matrix directly encodes the contract being tested; it is not a held-out real-world distribution, general intelligence benchmark, latency measurement, consciousness test, or proof of production security.
- The candidate assumes trustworthy current snapshots and receipt provenance, including nonreused generation labels, uniquely identified immutable events and an atomic state checkpoint. Version-label equality is not authentication. A forged/mislabeled "current" receipt, a stale authority snapshot, lost state, concurrent writes/cross-context delivery, or a time-of-check-to-use permission change can defeat the assumption. Permissions must be checked again at any future execution boundary.
- The 256-ID and 128-entry replay/history limits remain. Long-delayed receipts after eviction and valid out-of-order delivery need further work. A rejected event does not consume an ID; accepting a later correctly attributed delivery with that ID assumes a trusted source, not client assertion.
- The conservative reset policy can lose useful old-generation observations, statistics and all unversioned active memory at migration. Historical generic outcome summaries already in memory are retained; this is not a privacy erasure API. The persisted current generation map scales with the supplied active goal set, whose bound must be enforced at a future integration boundary.
- This is an opt-in research wrapper using a different result interface (state plus receipt disposition); no runtime caller is changed. The actual mobile speech pipeline, live permissions, full repository suite and Cloudflare runtime are untested. No merge into main or deployment.

## Next experiment

Test a bounded replay-safe checkpoint under crash/restart and delayed delivery beyond the current 256-event identity window. Measure whether a versioned, monotonically increasing per-source receipt sequence with a bounded gap window prevents double learning while accepting valid reordered receipts. Require explicit failure/abstention for gaps beyond the documented window. Maintain generation isolation, privacy, and proposal-only permissions.
