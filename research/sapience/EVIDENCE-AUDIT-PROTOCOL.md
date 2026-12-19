# Experiment 4 — Claim-level source monitoring (protocol)

Date: 2026-12-19. All test passages are invented, including intentionally
incorrect claims; none is attributed to actual websites. Offline research only.

## Rationale

Alfred's independent knowledge notebook currently retrieves two short excerpts
with topic markers from curated documentation hosts, then records them as
source material. It expressly does not claim that these excerpts prove a
proposition or that hosts constitute independent corroboration.

Cognitive source monitoring studies examine how people attribute origins to
memories and beliefs, including mistakes (Johnson, Hashtroudi & Lindsay,
1993, https://doi.org/10.1037/0033-2909.114.1.3). FEVER's claim verification
benchmark separates support, refutation and insufficient evidence (Thorne et
al., 2018, https://aclanthology.org/N18-1074/). We borrow these functional
distinctions, not a model of human consciousness. Butlin et al. (2026,
https://doi.org/10.1016/j.tics.2025.10.011) describe the uncertainty associated
with theory-derived consciousness indicators. Retrieval, source attribution,
and evidence labels do not establish subjective experience.

## Scope and fixed design

One narrow claim: Fetch Response.ok is true for every HTTP status from 200
through 299 inclusive. The real external reference is MDN's Response.ok page
(https://developer.mozilla.org/en-US/docs/Web/API/Response/ok), consulted
2026-12-19. Our experiment is **not** checking which of the synthetic sources
is true or asserting that contrary test statements are accurate.

Candidate: a fully anchored, deterministic grammar recognizing explicitly
stated true/false values for status ranges and single values. A true range
covering the whole target supports; a false range intersecting the target
refutes. A partial positive range is insufficient. Assumed inclusive range
notations are hyphen, "to", "through", or explicitly inclusive "between".
Unknown wording, modality, quotes, extra clauses and directions abstain.
The input is a bounded array of complete synthetic sentence strings with
host-independent origin group labels supplied by the harness. At least
two different sources with different externally verified origin groups
and distinct normalized recognized sentences are required for a supported
or refuted audit. Any recognized support and refutation causes conflict.
Otherwise the audit is insufficient. This deliberately sacrifices coverage
for conservative evidence promotion. It cannot prove origin labels,
verify facts, infer plagiarized paraphrases, aggregate separate partial
ranges, handle general prose, or guarantee that a cited sentence is true.

Comparator: invoke the *unchanged* notebook's actual investigateStudy with
synthetic HTML/plain-text responses for the original catalog's two approved URLs.
No request is sent over the network. Map a recorded pair of keyword-matched
excerpts to a hypothetical "supported" label, otherwise "insufficient".
This is explicitly a naive promotion proxy, not an assertion that the
current notebook makes false truth claims. It measures the hazards of
using retrieval alone as a corroboration gate.

Evaluation: 45 fixed fixtures; all individual cases
are hand-authored before the first evaluation, with expected evidence
labels independently specified as input labels (but by the same experiment
author). Include explicit supports, refutations, clashes, natural paraphrases,
missing context, partial ranges, copies, modality, unrelated examples and
embedded directives. Use every fixture, no parameter tuning or exclusions.
The same synthetic statements are supplied to both methods; the candidate
gets complete sentence boundaries/lineage labels from the fixture, while
the legacy extractor gets the flattened page text. This is an intentional
prototype advantage, not an end-to-end like-for-like real-web benchmark.

Metrics: exact four-label match, number of "supported" promotions on
non-supported cases, support recall, conflicted-evidence detection
and per-label confusion. Provisional gate: reduce unsupported promotions
versus proxy, retain at least half of truly supported fixtures, correctly
identify at least half of actual conflict fixtures. Report losses and misses
without tuning on the same evaluation set. No medical, legal or private
evidence; no production imports, writes, changes, or deployment.
