# Conversational delivery experiment — 2026-12-19 (HST)

## Scope and baseline

Owner feedback: Alfred speaks awkwardly or uses strange wording. Start from
the previously verified live hybrid voice commit
`a6770c3aa8697c6ba3d897c7a45aed4d92266680`.
This is a bounded wording and text-preparation change, not voice training,
a provider switch, a consciousness experiment, or an audio-model change.

The primary conversational route already asked for British manners, but
had overlapping persona instructions and no examples of natural answers.
The local original-voice playback path passed raw response segments into
the voice model. The server already had a citation filter for server-side
speech, so local and server speech preparation were inconsistent.

## Intervention

- Add a shared delivery instruction to the primary and alternate reasoning
  routes: concise conversational responses, natural contractions,
  understated humour, less repeated role language, and examples of
  corrections, encouragement and truthful action status. Preserve detail
  when requested. No extra inference call; keep existing sampling and
  routing, permissions, memory, and tool verification.
- Share a speech-only formatter between local playback and server speech.
  Strip headings, emphasis, bullet markers, and display-only references
  while retaining their content. Preserve strings containing code
  delimiters rather than risk altering technical syntax. Stored/displayed
  answers and source references are unchanged.
- Keep early plain-sentence streaming. Defer early playback when the
  initial fragment visibly contains rich formatting to avoid speaking
  incomplete markup; this can delay those uncommon replies.

## Reproduce

From the repository root on this branch:
```sh
node --test tests/delivery-style.test.mjs tests/spoken-answer.test.mjs \
  tests/continuous-voice-turn.test.mjs tests/early-speech.test.mjs \
  tests/early-speech-latency.test.mjs tests/moss-bridge.test.mjs \
  tests/pocket-voice-restore.test.mjs
npm test
npm run check
npm run build
```

Local targeted result: 57 tests passed, 0 failed. The synthetic fixtures
compare six raw rich-text local speech inputs against six expected
cleaned outputs: 6/6 match, with 6/6 plain, factual, and code-containing
examples unchanged. The early-streaming and actual browser speech path
are covered. Added a mocked real Worker route regression to verify
guidance reaches the reasoning request; full repository CI is required
for the route test and release build.

## Limitations and next step

These tests validate text formatting and instruction integration, not
whether a real model follows the coaching on every exchange. Naturalness
is subjective. No live model evaluation, device listening test, voice
cloning or fine-tuning was performed. The normalizer intentionally
preserves code-containing text wholesale; unusual formats may still be
spoken literally. Prompt length increases somewhat; no actual network
latency benchmark is claimed. Next: compare a blinded set of ordinary
and corrective spoken turns against the current live behavior with human
ratings of clarity, naturalness, factual faithfulness and latency; obtain
explicit deployment approval separately.
