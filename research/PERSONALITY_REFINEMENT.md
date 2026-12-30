# Alfred personality refinement — 2026-12-30 HST

This research/integration branch builds on Alfred's staged app-network branch (64c9172c5b9ade38889ea62c3714672374be8e8c); it preserves the paired Batcomputer app-network integration and does not merge or deploy. The user wants a consistent, natural British-voiced personal assistant: mature, composed, practical, mentor-like, capable of original dry humour, and respectful rather than simply agreeable.

## Design

- Shared `personality.js` core replaces overlapping text and voice persona definitions. Existing functional self-model instructions, tool authorization, privacy, non-confrontation, honest tool receipts, speech-transcript caution, and user autonomy remain. The direct voice, legacy chat, streamed chat and Batcomputer shared AlfredCore all use this policy. Native live-audio setup and public research prompt reuse compatible style guidance (public research receives no private personality context). No speech model, speaker profile, recordings, microphone logic, or provider configuration changed.
- Bounded, advisory delivery decision based on the latest user utterance and up to 12 already available dialogue turns. Eight cases: neutral, closure, repair, support, achievement, operations, explanation and banter. No new inference request, mood storage, automated user monitoring, diagnosis, external calls, or authorization inference. It uses explicit linguistic cues only; the model should interpret the actual user message and prioritize correctness/safety. Non-English, indirect or ambiguous cues may remain neutral or be misclassified. It is not an empirically validated emotional classifier.
- Avoid repeating greetings, excessive "sir", or formulaic lead-ins. Honour a direct request to avoid "sir" while that preference is present in recent history; no persistent preference is invented. The local quick voice signature selector preserves exact approved cached text when fresh and offers original alternate wording after repetition. A new phrase may require existing synthesis, rather than playback of a mismatched cached clip. Startup greetings no longer assume the day went badly; app-network receipts retain their factual meaning while using fewer repeated honorifics.
- Optional conversational follow-up suppresses prompting after clear closure, correction/distress cues or an already-asked question. Existing real reminder, notification and app permissions remain unchanged. A follow-up decision does not imply awareness, desires, or feelings.

## Verification

From the repository root, after installing the pinned dependencies:

    node --test tests/release.test.mjs tests/app-network.test.mjs tests/personality.test.mjs

31/31 passed on two runs; eight new test groups exercise 27 explicit/adversarial tone examples, static-output privacy, recent preference, repeated honorifics, no follow-up inference in closed/correction/distress cases, exact clip identity, actual four Worker conversation endpoints with mocked providers (one inference per request), and the live-token setup with synthetic credentials (same speech voice and transcription settings).
Worker entrypoint bundled with lockfile esbuild; six changed-page inline scripts parsed. Paired cross-repository integration check passed from Batcomputer staging checkout:

    node scripts/test-app-network-e2e.mjs /path/to/Alfred

For an example spoken support request the old replica persona string (with shared and reflective sections expanded, excluding dynamic context) was 9,928 characters; the new expanded persona plus example turn-specific guide is 6,988 characters. This is a prompt-size comparison, not measured phone speed or inference latency.

No real model generation, full asset build, phone listening test or production API call was performed. The tests verify policy selection, wiring and safeguards, not that a model always follows instructions, naturalness, audio quality, or consciousness. Evaluate the personality in the real approved build with multiple varied utterances and measure latency separately. No changes to production or app permissions are authorized by this note.
