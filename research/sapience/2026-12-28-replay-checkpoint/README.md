# Alfred Sapience Initiative — bounded replay-safe memory checkpoint
**2026-12-28 (HST)** | Research-only prototype; no production integration or deployment

## Question and research motivation

Can Alfred preserve the distinction between a new outcome and a repeated receipt after an interruption, delayed delivery, or eviction of its recent-event memory?

Fazio, Brashier, Payne & Marsh (2015), *Knowledge does not protect against illusory truth*, Journal of Experimental Psychology: General 144(5), 993–1002, https://doi.org/10.1037/xge0000098 ; https://pubmed.ncbi.nlm.nih.gov/26301795/, showed that repetition can increase perceived truth even when relevant knowledge is available. Jacoby, Kelley, Brown & Jasechko (1989), *Becoming famous overnight: Limits on the ability to avoid unconscious influences of the past*, Journal of Personality and Social Psychology 56(3), 326–338, https://doi.org/10.1037/0022-3514.56.3.326, experimentally distinguished familiarity from source recollection. The analogy here is deliberately narrow: retransmitting one observed outcome is not independent supporting evidence. This is a software memory-control experiment, not a simulation of human cognitive biases.

Butlin et al. (2023), *Consciousness in Artificial Intelligence: Insights from the Science of Consciousness*, https://arxiv.org/abs/2308.08708, proposes computational indicators based on consciousness theories. This work measures a functional memory/reasoning mechanism and not consciousness, subjective experience, or sapience. No established definitive test exists.

## Baseline and hypothesis

Checked all 38 listed research heads on 2026-12-28. The latest was `research/alfred-authorization-generation-20261227` at `0a6d39e935835b306767ce975a36011fcfe5cfb9`. Exact source and test blobs were fetched and hash-verified; the 33 targeted tests passed before changes. The baseline is its actual `advanceGenerationAware` controller, which delegates to `advanceWithRevalidation` and `advanceCognition`.

The baseline retains the most recent 256 unique event IDs and 128 outcome records. An outcome with identical timestamp whose ID has fallen outside the recent window can increase prediction counters a second time. New receipts arriving in a different timestamp order may instead throw, so unretried receipts are missed.

**Hypothesis:** maintain a contiguous committed sequence watermark and bounded reorder buffer as a single serializable checkpoint. Old sequence positions never update cognition again, even when their IDs are evicted. Hold ahead-of-gap receipts without learning from them until their predecessors arrive. Refuse receipts farther than the fixed acceptance window rather than invent missing events.

The candidate wraps the prior generation-aware controller. This experiment uses one authenticated-by-assumption immutable source stream with contiguous sequence numbers starting at one and nondecreasing source event timestamps. The fixed window is 16 positions beyond the watermark, with a maximum of 15 pending positions after draining. Received records contain only bounded event identifiers, goal/generation, time, type and outcome status; extra event fields are discarded. Original times are preserved. A generation-rejected position is tombstoned (only its sequence remains) to avoid blocking later trusted receipts; a pending receipt is also tombstoned if its generation becomes inactive before release. Nonmatching source, malformed envelopes, conflicting pending payloads and invalid clocks throw without publishing a changed checkpoint. Existing eligible evidence is reassessed against the current goal snapshot and decision time even on old receipts or gaps, using yesterday's no-goal rejected path (no observation, outcome or seen ID is added). Buffered receipts do not become evidence, but already accepted fresh evidence can still support approval-only proposals.

No permissions, storage access, network I/O, monitoring, self-modification or action execution are introduced. A sequence is not a credential; trusted receipt origin and generation binding are assumed, not implemented.

## Reproduction

Node v24.24.0, no additional packages. Run from the repository root:

```sh
node --test tests/continuous-cognition.test.mjs tests/japan-cognitive-core.test.mjs research/sapience/2026-12-26-goal-revalidation/experiment.test.mjs research/sapience/2026-12-27-authorization-generation/experiment.test.mjs research/sapience/2026-12-28-replay-checkpoint/experiment.test.mjs
```

A deterministic paired trace experiment compares the previous controller and the new wrapper under the same delivered synthetic outcomes. Odd sequence numbers are successes, even failures; the independently specified reference is one pseudocount in each class plus each distinct sequence's outcome exactly once. There are 62 traces:
- 32 long replay traces: four history lengths (257, 300, 384, 512), four replay positions (first, last evicted, first retained, last), and either no restart or JSON restore after every delivery. Two repeated deliveries of the chosen position. Timestamp is held equal to isolate finite ID-cache behavior from timestamp ordering.
- 24 reorder traces: three lengths (16, 32, 47), four reversed block widths (1, 2, 5, 16), and two restore modes. Event timestamps increase by sequence. Every genuine receipt is delivered, with no recovery retry besides buffer release.
- 6 oversized-gap/retry traces: sequence 17, 20 or 32 arrives first, then the full ordered stream, then the high sequence again; both restore modes.

The baseline is not given a reorder/retry mechanism it does not implement. When it throws, the harness retains its last state and moves on; its missing updates therefore mean drops in this delivery policy, not inevitable data loss if an external caller were to retry correctly. The candidate is explicitly allowed a 16-position buffer and a watermark; this is a bounded engineering comparison, not a matched-resource general intelligence evaluation.

## Actual measured results

| Metric | Prior prototype | Checkpoint candidate |
|---|---:|---:|
| Correct final counters (62 traces) | 22/62 (35.5%) | 62/62 (100%) |
| Long replay traces with correct counters | 16/32 | 32/32 |
| In-window reorder traces with correct counters | 6/24 | 24/24 |
| Oversized gap and retry traces with correct counters | 0/6 | 6/6 |
| Excess outcome updates | 16 | 0 |
| Missing outcome updates | 552 | 0 |
| Thrown exceptions in paired matrix | 552 | 0 |

The candidate explicitly signaled six oversized gaps, then recovered each through valid ordered delivery. Peak pending count was 15, as intended. Excess/missing counts are aggregated occurrences across synthetic traces; they are not real-world error rates. Error totals and trace counts overlap.

**40/40 targeted local test functions passed** (33 prior tests + seven new, including the 62-trace matrix). Two successive matrix runs yielded byte-identical metric output. Candidate assertions check exact counters, watermark, eventual empty buffer, number of accepted effects, bounded recent history, and peak pending size. Additional tests simulate checkpoint discard before commit and replay after commit, unresolved gaps, pending-generation revocation and regrant, permission reconciliation on old packets, metadata minimization, source mismatch, malformed checkpoint, invalid clocks, conflicting buffered payloads and corruption of source timestamp ordering. JSON roundtrip simulates restart only; there was no real crash, storage driver or concurrency test.

## Limitations and human-oversight boundary

- The matrix targets known failure modes and is not representative of real-world speech, general cognition or deployed latency. The complete repository, iPhone, production authorization and Cloudflare runtime were not tested.
- Requires an immutable, verified stream identity and nonreused stream sequence, trusted receipt IDs, bound generations, clock and authoritative snapshot. No authentication, source registry, cryptographic integrity or real durable checkpoint exists. State and watermark must be committed atomically together (e.g., by a future transactional layer), with a single writer or concurrency control. A lost, stale, rolled-back or corrupted checkpoint is not cryptographically detected. No automatic restart from a missing checkpoint; starting at sequence 1 is only valid for a fresh verified stream.
- Single source only. A permanent gap stalls that source until missing data arrives or a separately authorized recovery protocol is designed; no automatic skip. A far-ahead receipt must be retried after the gap. A conflicting pending event throws; a tombstoned or old consumed position does not retain payload for conflict comparison. Terminal rejection of a position assumes an authenticated immutable receipt and must not be applied to untrusted source claims.
- Existing 128/256-entry history buffers, prediction-counter sizes, and one-hour observation TTL remain. The watermark does not establish independent semantic evidence: two distinct sequences may still report the same underlying event. No production claim of exactly-once execution, security guarantees or consciousness.
- Generation changes and expiry invalidate active evidence; historical outcome summaries are not erased. Pending metadata is bounded by count and string fields, not a total serialized checkpoint budget (goal state may vary). The candidate opts for conservative buffering and rejection at the cost of temporary delay during gaps. Unrelated receipt order and fresh valid input are separate concerns.
- Every existing selected initiative remains a suggestion requiring human approval. A future execution boundary must independently recheck current authorization and safety. No live integration, main-branch merge or deployment.

## Next experiment

Evaluate independent-evidence accounting across distinct receipt IDs: two receipts may describe the same underlying observation (e.g., two UI surfaces report the same completed reminder). Prototype explicit source-lineage grouping or a trusted evidence identity so correlated reports cannot artificially raise confidence, while preserving legitimate independent evidence. Compare false confidence and ability to recover valid evidence in synthetic traces. Maintain consent/permissions and research-only isolation.
