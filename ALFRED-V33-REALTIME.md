# Alfred V33 — real-time conversation

Base: V32 `93bb95763ba1b609ec05d91cd8e0f2ff1ad76314`. Deploy to alfred-2-test only.

## Real device receipt before changes
The test runtime mirror (44 finished turns; timestamp 1798768065319) recorded a V32-format timing for the most recent completed voice exchange:
- 1,660 ms between last transcript change and accepted turn (no explicit speechend recorded; not physical speech-end).
- Request starts 1 ms after acceptance; first text 631 ms; first phrase 994 ms.
- Server context 79 ms, provider first text 440 ms, prompt 17,464 bytes.
- First PCM 1,206 ms after acceptance; first audio scheduled 1,444 ms after acceptance / 3,104 ms after last transcript change.
- First voiced PCM onset estimate 3,594 ms after last transcript change (490 ms after first scheduled audio); browser output latency estimate 10 ms. Full accepted-to-completed playback 19,920 ms.
- A fivefold reduction would target about 719 ms from last transcript change to estimated voiced onset. The existing provider/transport alone used 631 ms before first text; a general fivefold reduction is not demonstrated and requires real-device evidence. No additional paid test call made.

## Changes
- Strict fallback for Apple soundend when speechend is absent, only for exact clock/date or existing local nonactionable acknowledgments at 99% confidence, stable for 350 ms + 200 ms after soundend. New sound, revised draft or lower confidence blocks the fallback; all substantive or actionable turns remain final-only. No second microphone or provider.
- Only initial near-silence is trimmed from the unchanged original PCM, with peak and RMS checks, 80 ms protection for the onset and a 600 ms cap. Streaming preserves at least 240 ms of surviving reserve for a trimmed onset. Ordinary active audio is not delayed. Slow producer, cancellation, voice-reference and echo gates retained. No model, weights, prosody, rate, UI or personality change. Existing quiet-pause processing retained.
- Exact greetings/thanks skip five irrelevant operational-context KV reads without changing saved facts, recent history, persistence, model or substantive prompts. Context/time and personality still included.
- Existing private receipt records soundend source and actual amount of initial near-silent PCM removed. No extra requests or prompt exposure.

## Benchmarks
Actual local Worker, 15 warmed requests per scenario, fake provider: greeting first text 6.387 -> 4.750 ms; substantive reasoning 7.957 -> 6.580 ms (no substantive prompt changes; local wall-clock variance), clock 4.193 -> 3.574 ms. Greeting prompt 11,786 -> 11,727 bytes; reasoning unchanged 13,052 bytes. Exactly 30 mock provider calls each, 376,425 -> 375,540 aggregate bytes. Not live inference. 
Controlled voice fixture: 755 -> 415 ms estimated first voiced PCM (45.0% reduction, 1.82x faster), 420 ms silence removed, zero underruns in both. First scheduling 255 -> 335 ms because the onset probe waits for voice; the audible estimate improves. See scripts/benchmark-v33-voice.mjs; not real hardware. Soundend fallback tests use controlled time. 
586 JS regression tests, 42 isolated Worker smoke checks, 3 speaker-profile tests, release checks and dry-run passed.

## Acceptance
Actual post-deployment Apple recognition, inference and voice timings require an owner-authenticated iPhone exchange. Do not represent scheduled PCM as measured listener audio. No fivefold improvement claim until a comparable real-device latency receipt supports one.
