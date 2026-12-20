# Alfred: interactive voice, iPhone 17 Pro — 2026-12-20 HST

## Question and decision

The user wants a real conversational voice system comparable to ElevenLabs, not a standalone speech reader. Preserve the authorized original voice, existing owner verification and tool permissions, and the zero additional monthly cost/no dedicated server constraint. The current web app already connects microphone recognition, owner/session verification, streamed assistant reasoning, an incremental speech-input queue, and cancellable continuous PCM playback. It is still a cascaded voice system, not a direct neural speech-to-speech model. The following is an isolated experiment, not a claim of a native app or a conscious system.

### Primary-source comparison (retrieved 2026-12-20)

- [ElevenAgents architecture](https://elevenlabs.io/docs/eleven-agents/overview/): supports separate ASR, LLM, TTS and turn-taking as well as a realtime audio model. [Conversation flow](https://elevenlabs.io/docs/eleven-agents/customization/conversation-flow) describes starting synthesis on an adequately long comma-delimited phrase and configurable turn-taking. [Expressive mode](https://elevenlabs.io/docs/eleven-agents/customization/voice/expressive-mode) reports median ~100 ms for the proprietary streaming voice unit, not end-to-end on our iPhone.
- [LiquidAI LFM3-Audio-2B](https://huggingface.co/LiquidAI/LFM3-Audio-2B): true voice chat and tool calling are documented upstream; no documented authorized arbitrary voice-clone interface found. [FluidAudio Apple port](https://github.com/FluidInference/FluidAudio/blob/main/Documentation/ASR/LFM3Audio.md) documents ASR, 0.96 s live-ASR blocks and male/female synthesis, one context at a time, not full-duplex chat or custom voice cloning in that port.
- [NVIDIA PersonaPlex](https://github.com/NVIDIA/personaplex) is full-duplex speech-to-speech with audio-conditioned voice/persona. Its documented runtime is GPU-oriented; [community MLX port](https://github.com/Acelogic/personaplex-mlx) documents Mac use, not verified iPhone 17 Pro performance or arbitrary reference-clone fidelity.
- [Kyutai Moshi](https://github.com/kyutai-labs/moshi) is a full-duplex model family and documents MLX support; [FAQ](https://github.com/kyutai-labs/moshi/blob/main/FAQ.md) says changing its original voice requires fine-tuning. No verified device/live-clone benchmark found.
- [PocketTTS](https://github.com/kyutai-labs/pocket-tts) supports small streaming voice cloning (~200 ms first PCM and ~6x real time are upstream M4 MacBook Air CPU results, not iPhone measurements). [FluidAudio's native PocketTTS port](https://github.com/FluidInference/FluidAudio/blob/main/Documentation/TTS/PocketTTS.md) has the same April 2026 English model family as Alfred's current ONNX engine, audio-reference conditioning, persistent session voice prefill and Mimi decoder state across enqueued segments. A promising native clone component, not a full speech-to-speech model. Historical clone artifacts were reported ([issue 612](https://github.com/FluidInference/FluidAudio/issues/612), closed); actual fidelity remains a listening gate, not guaranteed.

Native Core ML/MLX inference cannot be compiled or profiled in this Linux workspace or installed on the user's phone via a Worker deployment. Do not replace the existing clone with a preset or commit uncompiled native application code. A future native conversation test should integrate approved reference conditioning, streaming ASR/turn-taking, the verified assistant brain and continuous cancellable 24 kHz PCM. Direct speech-to-speech is an alternate experiment, not a silent voice replacement. No new cloud vendor, billing, audio retention, microphone access, or permission bypass is introduced.

## Experiment: first-clause handoff plus cadence-aware startup reserve

1. The existing early speech producer waited for a sentence boundary. Prefer that when already available; otherwise accept a 45–120 character opening plain-text clause, at least eight words, a plausible sentence subject, a comma and a confirmed coordinating conjunction with subsequent text. Do not send short greetings, numbers, rich markup, headings, or obvious incomplete endings via this path. Preserve exact text, order, and existing cancellation. This heuristic is not a syntactic parser. A separate inference call at clause boundaries can still reset prosody; device listening must establish whether the tradeoff is acceptable.
2. A single rapid PCM arrival interval can falsely signal a sustained fast decoder. Require two consecutive rapid intervals before shortening startup reserve. Leave conservative buffer/refill thresholds, voice conditioning, temperature, rate and gain unchanged. This may delay initial playback on slow or bursty devices but can avoid mid-speech gaps. It cannot make an intrinsically slower-than-realtime model realtime.

## Reproduction and results

`node --test --test-reporter=spec tests/*.test.mjs` — 391/391 local Node tests passed. The first-clause experiment uses 50 deterministic synthetic token arrivals for the same content and verifies exact words/order; the baseline dispatches at the first full sentence. The playback experiment executes the actual new player and a VM copy with the previous one-interval condition, with the same synthetic PCM arrivals.

| Synthetic metric | Baseline | Candidate |
|---|---:|---:|
| First text-to-voice dispatch, p50 | 842 ms | 268 ms |
| First text-to-voice dispatch, p95 | 1058 ms | 353 ms |
| Sustained fast PCM trace, first scheduled audio | 500 ms | 620 ms |
| Burst/stall PCM trace, first scheduled audio | 380 ms | 1300 ms |
| Burst/stall PCM trace, gaps | 1 | 0 |
| Burst/stall PCM trace, extra silence after onset | 640 ms | 0 ms |
| Burst/stall PCM trace, total scheduled samples | 57600 | 57600 |

The guarded buffer trades 920 ms of onset delay in the deliberately severe burst/stall trace for no mid-speech gap. This is a synthetic scheduling experiment, not microphone-to-audible latency, real waveform quality, or memory profiling. The Linux scratch snapshot omits unchanged binary assets and the Wrangler binary, preventing local full packaging; the repository's regression/release CI should run from the complete checkout.

## Next gate (no deployment or merge)

On the same iPhone 17 Pro, after separate approval to test the web build, collect 50 warm/synthetic turns and 10 cold starts; report p50/p95 capture-to-scheduled audio, onset-to-audible and interrupt-to-silence, gaps, and clone fidelity/prosody blind comparisons with the prior build. Require no old-turn PCM after interruption and no increase in unauthorized capture/transmissions. If the added startup delay or comma-boundary pronunciation regresses naturalness, roll back that isolated change. Then test a native prototype with an Apple build/signing environment and owner-authorized reference, without uploading the recording. Do not infer sapience or consciousness from a voice experience.
