# Alfred V32 — Real-Time Conversation

Baseline: V31.1 `bd3e1e2910c2624346a6639acc37abd3d31782a0`. Private test only.

## Actual observed baseline

The private runtime mirror reported last completed turn duration **20,262 ms** from an existing app receipt (42 completed turns). That includes the reply's playback, starts after acceptance, and was not tagged with a build SHA. It is NOT speech-end-to-first-audible latency. No live paid test request was dispatched. We cannot access the owner's Apple microphone or actual iPhone synthesis timing from the build environment.

## Changes

- Strict clock/date queries can use the 100 ms endpoint only at 99% confidence, at least 350 ms stable before an explicit speech-end event; arbitrary questions, arithmetic, actions and lower confidence input retain final-only behavior. Existing acknowledgment and interruption policy preserved.
- Exact live greetings and thanks keep facts, recent history, personality, time and usual turn persistence but omit operational context not requested. All questions, including "how are you", retain their previous full context and model. Prompt byte instrumentation overlaps the single existing provider request.
- Gemini SSE adapter performs one streaming transform instead of three, preserving fragmented Unicode, thought exclusion, errors and event order. No provider change or added inference call.
- Meaningful short first answers may start at a confirmed sentence boundary; no filler speech. Unexpected overlapping voice requests are rejected without a spoken placeholder.
- Recover earlier from slow first PCM startup when two measured fast intervals and >=320 ms buffered PCM demonstrate throughput; slow or irregular generation retains original full-phrase safeguards. Original neural voice, timbre, model, rates and gain unchanged. Direct local history exchanges use one atomic localStorage write.
- On successful voice turns, the existing private runtime receipt includes allowlisted numeric timings: recognition endpoint, first text, provider open/first text, prompt bytes, voice readiness, first PCM, first scheduled audio, estimated PCM voiced onset and browser-reported output latency where available. No extra request; no timing data in model prompt. Scheduled and PCM onset estimates are not microphone measurements.

## Actual local measurements
15 warmed requests per scenario per build, actual Worker wall time with mocked outbound provider:
- First social text: 4.569 → 3.563 ms; prompt bytes 12,575 → 11,786 (6.3% less).
- First reasoning text: 4.263 → 4.284 ms; prompt bytes unchanged at 13,052.
- First clock text: 2.440 → 2.110 ms.
- Both used exactly 30 mock provider calls; total provider input bytes 388,260 → 376,425.
30 warmed 100-delta streams per version, actual JS adapter wall-clock:
- First forwarded delta: 0.0398 → 0.0216 ms; all deltas 0.8150 → 0.5197 ms.

Controlled-clock simulations, not real hardware:
- First scheduled PCM after simulated slow decoder startup: 635 → 595 ms; zero fixture underruns.
- Meaningful short first answer: 240 → 80 ms.
- Stable exact read-only clock query accepts 100 ms after the explicit speech-end event; unconfirmed broader queries do not.

Tests: 581 JS regression tests, 3 speaker-profile tests, release checks and 42 isolated Worker smoke checks passed. Reproduce using `npm run check && npm test && npm run test:smoke`, `node scripts/benchmark-v32.mjs /path/to/v31.1/worker-bundle.js`, `node scripts/benchmark-v32-voice.mjs /path/to/v31.1/source`.

## Remaining acceptance gate

The existing Apple system final event timing, remote inference and original Pocket Voice synthesis on the actual iPhone remain unmeasured. The first voiced estimate can be read from the private runtime mirror after a completed V32 turn, but actual audible timing needs device testing. Under-one-second speech-to-speech is a target, not demonstrated. No new paid API, speculative provider call, unconfirmed tool action or fake filler was added.
