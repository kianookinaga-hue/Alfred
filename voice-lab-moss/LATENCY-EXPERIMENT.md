# Alfred continuous voice turn — 2026-12-19

## Research basis
- ElevenLabs, [understanding audio streaming](https://elevenlabs.io/docs/eleven-api/concepts/audio-streaming): overlap reply generation and speech streaming rather than wait for the full reply.
- ElevenLabs, [latency methodology](https://elevenlabs.io/docs/eleven-api/concepts/latency-methodology): service first-audio figures are not user-perceived end-to-end latency; benchmark warm voice and playback separately.
- [Kyutai Pocket TTS](https://github.com/kyutai-labs/pocket-tts): streaming CPU synthesis with reusable voice state; vendor benchmark is not an iPhone benchmark.
- [MDN AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet): separate real-time audio processing; the current change uses native AudioBufferSource scheduling on a shared AudioContext and does not introduce an unvalidated AudioWorklet.

## Hypothesis
The existing first-sentence early-speech route separately called speakOriginal for each segment. Each queued item drained the entire player, then warmed/resumed, allocated a new player and buffered the next sentence. Generating the remaining approved reply while previous PCM plays on a shared timeline removes that artificial boundary. Retain native-rate audio, reference conditioning, moderation/authorization paths, local-only speech, and cancellation.

The adaptive startup player waits for 0.48 s of PCM and uses 0.18 s of scheduling lead only if observed nonzero arrival cadence is at most 60% of the previous chunk duration; otherwise maintain the existing 0.72 s startup/refill and 0.35 s lead. This is heuristic, not a guarantee; a later stall may still cause a gap. No pitch or tempo modification. Existing early-speech text boundary and reply normalization policy are unchanged. A finalized shorter first sentence can flush even if the text producer is still preparing the remainder. No raw conversation audio, voice reference, or text is sent to a new service.

## Reproduction
Run `node --test tests/continuous-voice-turn.test.mjs`, `npm test`, and `python -m unittest discover -s voice-lab-moss -p 'test_*.py'`. Use the fake AudioContext and deterministic 24 kHz PCM arrival schedules. Times are simulated relative to request start and include player scheduling lead, not actual device/audio hardware.

| Trace | Existing start (ms) | Adaptive start (ms) | Existing gaps | Adaptive gaps |
|---|---:|---:|---:|---:|
| fast | 790 | 500 | 0 | 0 |
| uneven | 1520 | 1520 | 0 | 0 |
| sustained slow | 1700 | 1700 | 2 | 2 |

All samples preserved. The synthetic integration invokes the actual app speech function with two finalized segments, a fake warmed model and native-rate chunks; both segments use one player, begin generating the second before the first has finished playing, and schedule every chunk contiguously. Cancellation, queue order, sealing and stale data rejection are also covered. Simulated and unit-level evidence does not prove audible quality or live iPhone latency.

## Next gate
On the GitHub research PR, build the independent authenticated MOSS CPU service and measure actual audio from synthetic text; retain current model until measured first 20 ms and real-time factor pass. No automatic private hosting or production deploy in this workflow. Next: compare Pocket with MOSS using identical authorized reference and device/server, measure from end-of-user-speech to first audible output and from text to PCM, p50/p95, underruns, real-time factor, cold/warm starts, and owner-listening ratings across 20 scripted turns. No claim of exact ElevenLabs parity. Faster-than-real-time generation is essential; persistent slow generation cannot be solved by shrinking a buffer.
