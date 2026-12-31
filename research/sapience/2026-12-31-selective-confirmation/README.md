# Alfred Sapience Initiative — selective reference confirmation
**December 31, 2026 (HST)** | Isolated, research only; no integration or deployment.

## Research question

Can a bounded metacognitive check reduce incorrect conclusions when several
seemingly independent sources share an error? The previous dependency-aware
experiment still failed under an unlabelled common cause. Today's experiment
uses an explicitly permitted, separately declared reference read, simulated
as a receipt about a synthetic binary reminder-state claim. No real reminder,
user transcript, device, personal data, or external service is consulted.

### Scientific motivation

- Desender, Boldt & Yeung (2018), *Subjective Confidence Predicts Information
  Seeking in Decision Making*, Psychological Science 29:761–778,
  https://doi.org/10.1177/0956797617744771 (https://pubmed.ncbi.nlm.nih.gov/29608411/).
  Human participants sampled more information when confidence was lower even
  in accuracy-matched perceptual conditions; a preregistered replication
  increased task difficulty and reproduced the result (N=20 and N=50).
  This motivates testing metacognitive information seeking independently of
  initial consensus. It does **not** justify assuming that a program feels
  confidence, that its margin measures subjective confidence, or that the
  specific fixed rule below follows from the human experiments.
- Butlin et al. (2026), *Identifying indicators of consciousness in AI systems*,
  Trends in Cognitive Sciences 30:488–501 (online November 2025),
  https://doi.org/10.1016/j.tics.2025.10.011
  (https://pubmed.ncbi.nlm.nih.gov/41219038/). This peer-reviewed review
  proposes theory-derived indicators under substantial scientific uncertainty,
  not a definitive behavioral test of consciousness. This work measures a
  narrowly defined functional safety/accuracy tradeoff only.

## Pinned baseline and policy

Cognition research line: research/alfred-dependency-aware-20261230,
a8d712e9c6cb9501aee3cde36437e7e2a1c25a25. This continues the latest
dependency-aware experiment, not the unrelated voice release or rebuild.
22 relevant source, documentation and targeted test blobs were fetched at
the pinned SHA and locally Git-hash verified. Prior 63/63 test functions
passed and the previous metric-line SHA-256 matched its README.

Three matched-trial policies are compared:
1. **Actual baseline:** assessDependencyAware, unchanged (two-group margin).
2. **Ablation:** require confirmation only for a two-vote margin; otherwise
   preserve the baseline verdict. This is **not** the proposed safety policy.
3. **Candidate:** every eligible non-abstaining baseline judgment in this
   high-consequence claim policy must be corroborated by a fresh, separately
   permitted reference; no other judgment is produced. A missing or
   contradictory reference never creates or flips a conclusion. A baseline
   abstention is terminal for this assessment, even with a reference present.

For the candidate, baseline authorization, generation, lineage, freshness,
and evidence contradictions are re-evaluated at decision time. The new gate
requires current authoritative explicit read-only permission for one source,
claim, goal generation, declared separate dependency group, and challenge
ID. A challenge must be issued at or after the current cognition assessment
and strictly less than 60 seconds before the decision; reference acquisition
must be at or after issuance, received by now, and within the same bounded
window. A known domain overlap with any supplied attestation vetoes the
reference even if a particular receipt was excluded by the base gate; a known
root overlap likewise vetoes. Wrong scope, source, challenge, time, stance,
missing permission, and revoked/completed goal all fail closed. The reference
cannot increase coverage or add evidence to memory. No network call originates
from this code. Outputs always require human approval and action is none.
Only the bounded, trusted source metadata given by the caller is used.

The policy/receipt issuer, permission snapshot, challenge uniqueness and
integrity, trusted clock and reference independence remain assumed;
this experiment does not authenticate them or implement a query mechanism,
nor is a distinct declared group proof of causal independence.

## Synthetic experiment (frozen policy and seeds)

Node v24.24.0, 600 trials in each of six regimes (3,600 total). Symmetric
unknown latent truth; 2–6 primary domains, each with 1–4 roots and 1–2 aliases.
Each ordinary latent domain is right with probability .80; all its roots
share its stance. All events run through the preceding replay-safe checkpoint.
Primary hidden-common failure occurs in 25% of trials in the two indicated
regimes, with every primary domain wrong. Reference accuracy .95 and
availability .95 by default; .35 availability in scarce regime; .55
accuracy in weak regime. In known-overlap/mismatch, .35 probability
of invalid reference conditions, split evenly between an authority domain
overlap and (if reference exists) wrong reference generation. In the joint
hidden-error regime, the reference is wrong whenever the latent primary
common-error event occurs, despite a plausible separate label. The random
draws, xorshift32 seeds, reversed receipt ordering and scoring are in the test.
No thresholds, source parameters or models fitted to evaluation data. These
are synthetic assumptions, not measured error rates or event frequencies.

A check counts a hypothetical permitted read, not a performed lookup.
Validated denotes a current structurally valid reference, whether or not it
agrees. Baseline uses no reference. Score identical underlying trials by
latent truth; selective accuracy is correct / answered; coverage is answered
/ all trials. Both matter. There is no claim of calibrated confidence.

## Actual results

| Policy | Correct | Incorrect | Abstained | Selective accuracy | Coverage | Hypothetical eligible checks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Actual previous gate | 2414 | 356 | 830 | 87.15% | 76.94% | 0 |
| Narrow margin only | 2135 | 292 | 1173 | 87.97% | 67.42% | 922 |
| All eligible conclusions | 1611 | 163 | 1826 | 90.81% | 49.28% | 2694 |

| Regime (600 each) | Baseline accuracy / coverage | Narrow accuracy / coverage | Candidate accuracy / coverage | Baseline → candidate wrong |
| --- | --- | --- | --- | --- |
| Independent reference | 97.31% / 74.33% | 98.81% / 70.17% | 99.24% / 65.83% | 12 → 3 |
| Hidden primary error, separate reference | 68.78% / 81.67% | 72.85% / 75.50% | 98.08% / 52.00% | 153 → 6 |
| Scarce reference | 98.24% / 75.83% | 99.71% / 56.50% | 99.29% / 23.33% | 8 → 1 |
| Weak reference | 97.99% / 74.67% | 98.14% / 62.67% | 97.96% / 40.83% | 9 → 5 |
| Known overlap/mismatch | 98.42% / 73.67% | 100.00% / 62.50% | 100.00% / 41.33% | 7 → 0 |
| Joint hidden error | 65.85% / 81.50% | 66.31% / 77.17% | 65.90% / 72.33% | 167 → 148 |

Net 193 incorrect conclusions prevented (54.2%), 803 correct conclusions
withheld. By construction the candidate cannot introduce a new incorrect
conclusion relative to the baseline, nor rescue a previously withheld correct
one. Among answered trials, conditional accuracy increases overall, from
87.15% to 90.81%, but coverage drops 27.66 percentage points. A truly separate
reference rescues the primary common-error regime's selective accuracy; a
reference subject to the same hidden error barely changes it. In the weak
regime, conditional accuracy actually decreases slightly. No real-world rate
or perfect correctness follows from these stress-test results.

## Reproduce

From repository root, no runtime downloads or packages required for the targeted suite:

    node --test tests/continuous-cognition.test.mjs tests/japan-cognitive-core.test.mjs research/sapience/*/experiment.test.mjs

Two complete targeted runs: **72/72 passed each**, including nine new test
functions and 3,600 trials. Combined emitted ALFRED_ metric lines were
byte-identical on both runs; SHA-256:
21fb96dbdad029912cb596756a2c7d8b52ce3232cabe9e7d01b3454b224cc159.
Safety tests cover missing authority, fresh challenge, revoked permission,
claim/generation mismatch, expiration, overlap, baseline abstention,
immutability, exact repeated receipts and explicit wrong joint-consensus
counterexample. Passing tests certify only the specified implementation
contract and synthetic measurements.

## Limits and next experiment

The proposed high-consequence policy is too conservative for every ordinary
conversation. It can discard many correct answers and require hundreds of
extra hypothetical checks. It does not learn source reliability, evaluate
natural language claims, guarantee statistical independence or determine
whether a real source reads the underlying state directly. It is not an
authenticated integration: an incorrect authority/issuer can still supply
false metadata; hidden shared failure remains evident. It does not query
anything, write memory, monitor users, self-modify, grant permissions, or
perform actions. No full production app, iPhone, latency or deployment tests
were run. No conclusion about consciousness or sapience follows; there is no
established definitive test.

Next: test a risk-scoped policy with a small owner-approved synthetic source
catalog whose authorization is tied to claim and generation, challenge
replay detection and reliability/dependence stress cases, plus a manual
confirmation path when a source is absent or untrustworthy. Quantify coverage,
incorrect conclusions, and hypothetical query burden by risk tier; never
allow unreviewed external actions. No production merge or deployment.
