# Alfred release-readiness pass — December 30, 2026 (HST)

Base: a14d4c2c332e2955a6b5f1217dacb86add193333 (isolated hearing-recovery branch).
This branch adds an opt-in acceptance test; it is not a production release.

## Gates and evidence

1. Hearing: retains Quick (Moonshine Tiny), and the preceding recovery branch's
   bounded independent local greeting check and fallback. The owner reported
   "Hey Alfred" becoming an unrelated eight-word utterance. No user audio was
   used in tests. The new lab scores actual recognized words using word-edit
   distance, without mistaking the language model response for transcription.
2. Voice and startup: preserve the approved original voice and existing duplex
   stream/queue, echo and owner verification. Record mic+recognizer readiness
   from session start (including enrollment if applicable), speech-end-to-first
   scheduled PCM p50/p95, hearing p50, missing recognition, scheduling gaps,
   completed playback, detected interruption, and explicitly owner-rated clarity.
   The diagnostic is fixed feedback speech; it excludes LLM/tool reasoning and
   does not measure acoustically audible output. One second is a target, not a
   verified result or guarantee. No clock measurement is fabricated.
3. Cognition: verify existing conversation continuity, grounded persistent runtime,
   approval-scoped initiative and nonduplicated outcomes; explicitly relabel the
   browser's completed-audio observation as voice delivery rather than correctness
   of conversation. Start initiative only after the microphone, recognizer and
   any required enrollment are ready. The independent Japanese cognition
   research branch is not merged. None of these functions establish sapience.
4. App network: paired Batcomputer branch
   research/app-network-20261230 (3e6ec4117f25462168947af083c0aa951ec77017).
   Existing catalog and shared organizer/library/journal/desktop status are
   verified in synthetic cross-repository tests; no expansion of permissions.
   BatComms is link-only; no active BatTracker Worker was verified. The hub and
   authenticated launch links do not imply every shared app function works live.
5. Physical acceptance: pending on both iPhones. Existing tests simulate
   interruption, buffering, worker faults, authorization and network/storage
   failure, not physical acoustics or real-world network endurance.

## Owner-only device procedure

After separately approved private candidate delivery, open Settings → Voice
acceptance test. Select iPhone 17 Pro or iPhone 13 mini, wait for mic and local
recognizer readiness, then tap Start test. Say the displayed phrase once.
If no result arrives, tap Nothing recognized. Rate completed playback clear
or cut out; during one reply say Stop to check interruption. Repeat six phrases.
Screenshot the summary before ending, because results/transcripts are in RAM
only and cleared when leaving Settings, stopping or hiding the app. Existing
speaker-verification behavior still applies; no test transcript enters the
reasoning engine or memory, and no test utterance invokes a real tool.
Startup is from voice-session activation, not icon tap, and excludes separately
measuring TTS readiness. Mark first-run vs warm-run and Wi-Fi vs mobile data
in the user report.

For final acceptance repeat at least 50 ordinary conversational turns per phone,
including greetings, short turns, corrections, tool requests (use synthetic items
and confirm writes), background noise, interruption and reconnect. Use the
ordinary Last turn meter: it includes LLM response lead time but scheduled audio
is still not acoustic measurement. Record p50/p95 and failures rather than best
case. Aim for p50 around 1000 ms, p95 below 2000 ms, no repeated false wakeups,
no unexplained audio dropouts in the test set, and reliable interruption.
Measure cold launch, warm launch, low-power mode and reconnection independently.
Verify app sign-in, live data freshness and explicitly authorized test actions
in the Batcomputer. Do not write to real personal data for synthetic tests.

## Verification

Pinned local source subset: 125/125 pre-change regression tests; 131/131
post-change tests (six added tests; existing literal routing assertion updated
to require the normal fallback). Batcomputer 8/8; actual Batcomputer Worker to
actual AlfredCore cross-repository integration passed with synthetic bindings.
Worker bundled via esbuild with cloudflare:workers external; inline scripts
parsed using Acorn. Full production asset build and GitHub Actions on this
candidate are not asserted by these targeted local checks. No physical iPhone
test or live deployment completed. No main merge.

Next: conduct the actual two-device acceptance tests and address measured
failure causes before a separate approved production rollout.

## First production-build attempt

Cloudflare build 4af84cb0-b18f-4adf-ab50-6d2f55027dc2 ran the complete
434-test repository suite. 430 passed; four failed, so deployment was
correctly blocked and the previous live version remained in service.
The failures were test-fixture compatibility with the new code: browser VM
without the acceptance lab script or monotonic clock; a mock worker missing
the actual postMessage interface for model fallback; and static assertions
requiring the former exact routing expression and unversioned import.
The fixtures now load the real lab, assert it is cleared on suspension,
verify fallback mode notices and retain explicit owner-verification and
normal routing assertions. No production code or permission gate was relaxed.
The 33 tests from the affected files passed locally after repair.
