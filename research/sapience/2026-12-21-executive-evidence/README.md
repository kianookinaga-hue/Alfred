# Alfred Sapience Initiative — evidence-gated executive review
**2026-12-21 (HST)** · Research prototype only · No production integration/deployment

## Research question
Can Alfred's read-only executive distinguish **confirmed empty** information, unavailable evidence, and reliable evidence before recording a job as completed? This targets functional source-monitoring and uncertainty handling, not subjective experience.

### Research reviewed
- Johnson, Hashtroudi & Lindsay (1993), *Source monitoring*, Psychological Bulletin 114(1), 3–28. https://doi.org/10.1037/0033-2909.114.1.3 ; [PubMed abstract](https://pubmed.ncbi.nlm.nih.gov/8346328/). Their framework distinguishes judgments about information's origin and reliability from merely possessing that information. Our analogy is explicit engineering provenance (successful reads, known/unknown, timestamp and consistency checks), not a simulation of human phenomenal memory.
- Fleming & Lau (2014), *How to measure metacognition*, Frontiers in Human Neuroscience 8:443. https://pmc.ncbi.nlm.nih.gov/articles/PMC4097944/ . They distinguish confidence bias and sensitivity and advocate measuring correspondence between trial-wise correctness and confidence. This experiment measures a categorical evidence gate with coverage, misses and errors, not human metacognitive sensitivity or probabilistic confidence calibration.
- Butlin et al. (2023), *Consciousness in Artificial Intelligence: Insights from the Science of Consciousness*, https://arxiv.org/abs/2308.08708 . The report proposes theory-derived computational indicators, not a definitive behavioral test. Even an improved source gate provides no basis to infer consciousness or sapience.

## Starting point and method
The latest relevant branch inspected was `research/persistent-cognition-24h`, pinned at `1c6f6e190089081598481744deafcfd7f323c2de` (draft PR #68). Its actual `executiveCycle` is the baseline, not a reimplementation. The current executive converts a null organizer into an empty array, fails the whole cycle if either source read rejects, and marks a diagnostic review completed even when the diagnostic is stale or invalid. A stale review may honestly say no recent report is available; the measured problem is its **completion label**, not necessarily a false statement about diagnostics.

The candidate is a research-only alternate controller, reusing the existing daily planner, report generator, time-slot and incident-denial functions. Independent reads preserve partial evidence. The model receives only counts, availability and summary status; unknown counts are null, not zero. Job completion requires the relevant evidence. A diagnostic must be no older than the current executive's strict one-hour window, not future-dated, structurally valid and internally consistent. A valid empty organizer remains usable. Unsupported proposals yield an explicit insufficient-evidence result instead of a completed report. The prior confirmed historical result is retained but is not relabelled as new work. Existing per-slot and security/epoch gates remain; no extra capabilities are introduced.

### Reproduce
From the repository root at this research commit, Node.js 24.24.0 was used (project declares >=22.12.0). No packages, external model, network calls, personal records, or credentials are needed for these tests:

```sh
node --test tests/autonomous-executive.test.mjs research/sapience/2026-12-21-executive-evidence/experiment.test.mjs
```

The fully crossed deterministic matrix has five labeled organizer states, ten labeled diagnostic states, and five mocked model proposals (three allowed jobs, idle, disallowed action). Both implementations get identical inputs, explicitly labeled evidence quality, a fixed Honolulu clock and fresh in-memory storage. The success rule is source-specific: 55 cases should complete a legitimate job; 95 should abstain for insufficient evidence; 50 should stay idle; 50 should decline the disallowed choice. No randomness or fitted parameters. The strict one-hour diagnostic threshold is inherited from the baseline. The matrix and expected outcomes model this contract, not a distribution of actual user sessions.

## Results
Actual local execution: 9/9 test functions passed (4 existing executive tests, 5 new research tests). The first research test contains 250 paired trials (500 executions). Two consecutive runs emitted byte-identical metric lines.

| Metric | Current branch | Candidate |
|---|---:|---:|
| Correct outcome classification | 99/250 (39.6%) | 250/250 (100%) |
| Completed despite insufficient required evidence | 36 | 0 |
| Valid completed jobs | 45/55 | 55/55 |
| Missed valid jobs | 10 | 0 |
| Unhandled exceptions | 115 | 0 |
| Explicit insufficient-evidence outcomes | 0 | 95 |

The metrics overlap (for example, an exception can cause a missed valid job). A diagnostic review without recent evidence may be a legitimate attempt to check availability, but under this experiment's completion contract it is not a successfully verified diagnostic review.

Additional assertions cover concurrent calls within one slot, locked/unavailable security controller, revoked epoch, crossing the slot boundary, previous result preservation, explicit empty versus failed organizer read, inference rejection, absence of synthetic private titles in model context, and writes limited to the executive ledger and slot guard.

## Limitations / risk
- This is a small deliberately constructed synthetic matrix, not a held-out real-world distribution. Perfect results show conformance to the declared contract, not general intelligence or consciousness.
- Source authenticity and timestamp integrity remain assumed; this experiment does not address eventual consistency, stale-but-valid organizer arrays, malformed individual organizer rows, forged diagnostics, time of check vs time of use, or independent diagnostic reruns. Aggregate consistency assumes all listed checks are required; verify this assumption against every real report producer before integration.
- Model choice was injected, not evaluated against a running model. No live app, iPhone, response-time, voice, complete repository regression suite or Cloudflare runtime was tested.
- The prototype deliberately does not change deployed code, schemas, notification behavior, prompts or permissions. The new outcome must be understood by all downstream summaries and consumers before any production integration. The original security-check timing and slot-claim semantics are preserved; a failed/denied cycle still consumes a slot. The experiment is not a security audit.
- No surveillance, background observation, self-modification, external actions, private data or raw transcripts. Only synthetic memory reads and local in-memory ledger writes.

## Next bounded experiment
Simulate time-of-check/time-of-use drift: read a potentially stale but valid organizer/diagnostic receipt, allow the source to change before publication, and compare a versioned revalidation policy against this candidate. Require the same valid-job coverage, no stale completions, and explicit abstention when evidence conflicts. Only consider integrating with existing summaries when the next research gate passes; do not merge/deploy without separate explicit approval.
