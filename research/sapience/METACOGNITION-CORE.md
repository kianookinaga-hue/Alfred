# Alfred metacognitive core — integration experiment

**Status:** review branch. No production deployment, live diagnostic evaluation or
LLM weight training. Builds on the earlier isolated `research/sapience-phase-1`
workspace and its evaluation principles; based on current main to retain the
latest Alfred integration rather than transplanting older Worker code.

## What is implemented

The existing notification Durable Object receives the scheduled 15-minute
review. A new independent, read-only review runs after the existing notification,
executive and awareness reviews, with the same incident-control epoch and
containment checks before reading inputs and before persisting the report.
It does not send notifications, call a model, access a microphone or camera,
browse, modify tools or model weights, or execute a user task. It writes only
its own internal state and a small KV summary. The existing voice provider,
buffering and client behavior are unchanged.

- **Feedback reflection.** Inspect up to 40 existing conversation entries for
  explicit user corrections immediately following an assistant response.
  Classify only five fixed categories: speech/meaning, continuity, action
  confirmation, repetition, and answer correction. Corrections are signals,
  not independently proven facts. The original conversation is never copied
  to the new state. Deduplicate by a hash of the adjacent pair (at most 256
  fingerprints retained internally; repeated identical pairs may be conservatively
  undercounted). Recent correction records are limited to 64 and age out of the
  priorities after seven days.
- **Bounded adaptation.** Rank the correction categories and provide at most
  three fixed developer-authored conversation-quality reminders when fresh.
  Dynamic transcript text, hashes, tool instructions and generated goals
  never enter the new prompt context. No user facts are overwritten. Current
  main's ordinary conversation, streaming chat and Gemini Live setup read the
  compact summary in parallel with existing context; the effect on actual
  speech latency remains to be measured.
- **Independent evaluation.** Learn a smoothed binary estimate of the next
  `memory-read` engineering check, using the last 64 independently recorded
  observations and at least three samples before predicting. A new report
  must be fresh, unambiguous, later than the prediction, and within 45 minutes
  to score. Missing, malformed or late evidence is unknown, not a failure.
  Report rolling Brier error over at most 64 scored predictions and compare
  against a fixed neutral 0.25 reference. The estimate does not change any
  actual system or security policy. Expired unscored predictions are counted.
- **Voice report.** Ask “Alfred, what have you learned from your mistakes?”
  or “Show me your learning report.” The report distinguishes correction
  signals, stored diagnostic evidence, predictions and missing/stale records.
  No consciousness percentage or simulated feelings are reported.

The Durable Object owns the private state; its KV mirror includes aggregate
counts and timings only, never correction hashes, transcript text, pending
probabilities or per-observation records. Reads fail closed; inaccessible or
stale feedback does not add prompt guidance. Security revocation suppresses
the mirror. Do not enable the research branch without release review.

## How to reproduce

```sh
node --test tests/metacognitive-core.test.mjs
node research/sapience/metacognition-experiment.mjs
```

14 new tests cover feedback classification, dedupe, bounded storage,
prompt injection prevention, stale/invalid evidence, future leakage,
prediction scoring, expiration, containment, missing inputs, and integration.
115 selected tests (including existing speech, awareness, notifications and
executive tests) passed locally. The full release suite and physical-device
tests remain separate gates.

### Chronological synthetic comparison

Fixed illustrative sequences are built into the runner. Every scored
prediction precedes the target report. The fixed neutral reference assigns
0.5 to every outcome; the persistence comparator assigns 0.75 after success
and 0.25 after failure. Lower Brier error is better.

| Synthetic sequence | Scored | Adaptive | Neutral | Persistence |
|---|---:|---:|---:|---:|
| Stable healthy | 33 | 0.006 | 0.250 | 0.063 |
| Intermittent errors | 33 | 0.146 | 0.250 | 0.214 |
| Abrupt change | 33 | 0.274 | 0.250 | 0.078 |
| Alternating | 33 | 0.268 | 0.250 | 0.563 |
| Missing checks | 27 | 0.186 | 0.250 | 0.285 |

The adaptive estimate is worse than both baselines on abrupt change
and worse than the neutral reference on alternating checks. These are
small hand-designed development fixtures, not an independently randomized
holdout, and the result is not evidence of general intelligence, sapience
or consciousness. Future work should freeze the current implementation,
preregister independent test cases and acceptance thresholds, compare
with a recency-weighted or change-sensitive baseline, and empirically measure
whether correction reminders improve conversation on new requests without
increasing errors or latency. No increase in general conversation quality
has yet been measured.

## Release gate

Review the code and run the complete repository's release suite; verify
the scheduled cycle on a staging environment using synthetic records, then
compare actual voice response latency and false corrections on both devices.
Do not merge or deploy without the owner's explicit release authorization.
