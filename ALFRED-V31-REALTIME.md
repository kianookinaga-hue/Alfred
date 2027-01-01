# V31 — Ultra-low latency (private test)

Baseline: V30 `2d1347964e74a58df7a969f5cce80b5707e44844`. Target: ElevenLabs Agents-like response timing while retaining Apple recognition, existing model, original Pocket Voice, memory, personality and UI. No added paid service or speculative provider request.

## Changes

- Only a high-confidence, stable, exact acknowledgment can commit 100 ms after explicit Apple speech-end; longer requests still require confirmed final recognition. Stable, high-confidence non-echo interruption can stop playback after 80 ms; final recognition and exact interruption controls still stop immediately.
- Pre-encode bounded history/facts during listening, retaining the V30 JSON payload and trimming order exactly, and invalidate upon memory changes. No network or action before confirmed input.
- Begin a safely independent clause earlier; preserve the full response text and synthesis engine. Reuse warm audio/model sessions, and start a single adequately sized synthesized PCM batch only with proven fast delivery; slower/short batches retain the adaptive buffer.
- Already-confirmed local and tool replies stream before the existing single history write completes; the write is kept alive on cancellation. No speculative action, duplicate inference, or new filler.
- Report request route and payload preparation timing alongside the existing client/server timings.

## Measured local benchmarks

V30 vs V31, 15 warmed requests per scenario each, actual isolated Worker wall clock with mocked outbound provider. Median first text: social 5.421 → 5.235 ms, reasoning 4.977 → 5.315 ms, clock 2.712 → 3.341 ms. Context and mocked provider timings unchanged at the reported millisecond resolution; both builds used exactly 30 inference requests and 388,260 provider input bytes. These tiny local differences do not establish a remote inference improvement.

Actual JavaScript payload construction CPU on a fixed large-memory fixture: 0.3402 → 0.0058 ms with precomputed context. Actual receipt streaming wall clock with an imposed 80 ms storage delay: 80.857 → 0.8691 ms to first text, full receipt 80.8791 → 81.6541 ms. Storage still completes.

## Controlled timing simulations

V30 → V31: acknowledgment recognition-end wait 150 → 100 ms; fixture first independent clause 220 → 60 ms; projected first scheduled PCM 95 → 55 ms (no underruns in this fixture). These are event-clock/PCM simulations, not microphone, hardware synthesis, or audible output measurements. They must not be summed into a claimed live latency.

## Verification

566 JavaScript regression tests passed; 41 isolated Worker smoke checks passed. Release validation and Wrangler dry-run passed. Reproduce with `npm run check && npm test && npm run test:smoke`; run `node scripts/benchmark-v31.mjs /path/to/v30/worker-bundle.js` and `node scripts/benchmark-v31-voice.mjs /path/to/v30/source`. Real Apple endpointing, network inference and original voice synthesis on the user's iPhone require authenticated device testing; no paid live benchmark calls were made. No guaranteed one-second or ElevenLabs-equivalent live latency claim.
