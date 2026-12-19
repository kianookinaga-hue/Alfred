# Experiment 4 — Evidence-aware source monitoring

**Date:** December 19, 2026  
**Status:** isolated offline prototype; no runtime integration or deployment.

## Repository inspection

At the start of the experiment, the newest research branch was
`research/auditory-core` (`cfdd6784c13bb988a3dd7e94d370e3faefb19718`).
The auditory stream controller is a separate direction of work. That branch
and `research/event-driven-cognition` (`6c5cadb6d5cabe8f31f1a00a41a6ed797c1b0393`)
do not contain the earlier independent-learning notebook.

For continuity, this branch is based on the previous daily research head
`research/change-sensitive-metacognition-v2`
(`693d8bec81115bd170ba0457689121894c728ad9`), which retains the bounded
learning notebook, prior metacognition experiments and their tests. No
divergent branches were merged, and no existing source file was modified.

## Research and implementation

The [protocol](EVIDENCE-AUDIT-PROTOCOL.md) documents source-monitoring
research (Johnson et al., 1993), FEVER's evidence labels (Thorne et al.,
2018), and the uncertainty of consciousness assessments (Butlin et al.,
2026). All references are linked there.

A standalone module, `evidence-audit.mjs`, audits one narrow technical
proposition against explicit sentences about the Fetch Response.ok property.
It distinguishes:
- two recognized supports from distinct, supplied origin groups and
  nonidentical recognized sentences;
- two recognized refutations;
- an unresolved conflict whenever recognized support and refutation coexist;
- insufficient evidence.

Claim support is **not** verification of truth. The prototype assumes the
harness provided actual sentence boundaries and origin lineage, cannot
independently establish those, and always marks human review as required.
It does not fetch websites, read or write user records, act on findings,
call a model, change prompts, or affect the existing notebook or its budget.

The baseline executes the unchanged `investigateStudy` with fixture-only
HTML responses and maps successful retrieval to a hypothetical supported
label. That is an intentionally naive evidence-promotion proxy: the real
notebook explicitly says its excerpts are not proof. The comparison does
not show that deployed Alfred asserted misinformation.

## Frozen synthetic evaluation

Node.js 24.24.0. **22/22 selected tests passed**, comprising 11 existing
notebook tests and 11 new audit/evaluation tests. Two independent runs of
the fixed evaluation produced byte-identical JSON. Every synthetic
statement was invented for this experiment; handles and origin labels
refer to fixture sources, not actual authors or documentation.

| Measure | Retrieval-only promotion proxy | New claim audit |
|---|---:|---:|
| Correct four-label classifications | 15/45 (33.3%) | 39/45 (86.7%) |
| Unsupported promotions on 35 non-supported cases | 20/35 | 0/35 |
| Supported cases recovered | 9/10 | 7/10 |
| Refuted cases recognized | 0/8 | 6/8 |
| Conflicts identified | 0/7 | 6/7 |
| Insufficient cases identified | 6/20 | 20/20 |

All three provisional primary gates passed. Six missed cases were all
abstentions: three supporting paraphrases, two refuting paraphrases, and
one paraphrased conflict. Requiring explicit statement form and supplied
lineage traded recall for conservatism. These are same-author hand-built
fixtures, not an independently collected or blinded benchmark of natural
web documents. The baseline cannot produce refuted/conflict labels by
design, and the candidate is given sentence boundaries and lineage labels,
so the aggregate score is illustrative rather than a fair measure of
general retrieval/verification quality. The exact results (including all
individual cases and confusion matrices) are in
[evidence-audit-results.json](evidence-audit-results.json).

## Important failed stress case: context outside the sentence

After scoring the frozen 45 cases, I ran a separate challenge
(`evidence-audit-stress.mjs`) where both documents explicitly framed their
next sentences as hypothetical or incorrect examples. The audit still
classified them as supported because it cannot resolve cross-sentence
context. Expected: insufficient. Actual: supported.

The primary data were not edited or tuned after this finding. The failure
shows that zero unsupported promotions **within the primary test set** is
not a general guarantee. Exact duplicates are only a weak signal of
syndication; paraphrased copies or forged source lineage remain possible.
Contradictory evidence also does not determine which source is true.
**Do not incorporate the classifier as a live verified-knowledge gate.**

## Reproduce

From the repository root:

```sh
node --test tests/evidence-audit.test.mjs tests/curiosity-core.test.mjs
node research/sapience/evidence-audit-experiment.mjs
node research/sapience/evidence-audit-experiment.mjs --json
node research/sapience/evidence-audit-stress.mjs
```

## Next research

Design a context-aware evidence test with cross-sentence quotation,
negation, attribution, temporal scope, conflicting sources and paraphrase
cases, using externally annotated holdout material. Require verified source
lineage and human review before any knowledge promotion. Compare to the
frozen sentence-only parser and retrieval proxy on precision, recall and
abstention. A separate full release suite and explicit owner approval would
be required before any integration.

This research evaluates restricted functional source monitoring, not
sapience, general understanding or subjective consciousness.
