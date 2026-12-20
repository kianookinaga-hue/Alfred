# Alfred hybrid voice startup — 2026-12-19 HST

Base: deployed `c6d5eba5ffc6d543b5b4e4ab6ed5b4d19f9f3244`. No separate cloud speech server is necessary when the local Pocket engine is selected. Reasoning, authorized tools, and speech transcription remain the existing Cloudflare-backed paths. Speech synthesis and voice conditioning remain on-device. The MOSS server option stays disabled unless its specific profile is explicitly previewed and selected; no provider switch, new costs, or voice/reference replacement.

## Bounded experiment
The previous startup overlapped bundle metadata and ONNX Runtime setup, but then fetched the first model, three other models, tokenizer, and optional BOS conditioning data serially. ONNX Runtime recommends initializing sessions once and caching models (https://onnxruntime.ai/docs/tutorials/web/build-web-app.html, https://onnxruntime.ai/docs/tutorials/web/large-models.html). MDN warns cloned response streams may buffer when consumers differ (https://developer.mozilla.org/en-US/docs/Web/API/Response/clone); avoid parallel large model allocations on memory-limited iPhones.

For the initial custom voice load only, begin first-model retrieval with metadata/runtime startup. Once metadata is validated, start tokenizer and optional BOS fetches while loading ONNX sessions. Keep all four session creations sequential, issue each request once, keep the exact original quantized assets, existing cache/conditioning keys, inference configuration, and continuous PCM player. Early errors are captured and propagated; no unhandled rejection, no false ready or preset fallback. Foreground return requests a local warm-up if appropriate, reusing current warm state or restarting an engine that has already reset, not polling in the background. An OS-discarded or silently stalled worker may still need recovery and cannot be promised instant.

## Reproduction and evidence
`node --test tests/hybrid-startup.test.mjs tests/startup-core.test.mjs tests/pocket-voice-restore.test.mjs tests/continuous-voice-turn.test.mjs tests/moss-bridge.test.mjs` — 52/52 passed locally.
The test executes actual `loadBundle` in a VM with deterministic virtual-clock fetch and ONNX creation stubs. The baseline is the prior sequential dependency chain with identical artificial durations. It includes a cold trace, cached network trace, failure paths, reload/no-BOS and foreground selection gates.

| Synthetic startup | baseline | hybrid | saving |
| --- | ---: | ---: | ---: |
| Cold fetch | 6050 ms | 4900 ms | 1150 ms (19.0%) |
| Cached fetch | 1825 ms | 1780 ms | 45 ms (2.5%) |

Peak simultaneous session creation: one on both traces. No reference, model weights, engine math, or cloud reasoning changes. These are virtual-clock simulations, not measured device times, network contention, memory use or inference throughput. Browser fetch/cache and compilation behave differently on real iOS, and concurrent requests can compete for bandwidth. The first model response may occupy memory while runtime initializes. No guarantee of no stuttering on slow CPU. The warm path still needs session initialization if the OS discards the worker.

Next gate: run full repository release checks; after owner-authorized deployment, compare actual startup metrics, cold and warm, on iPhone 13 mini, 20 turns, first audible output, underruns and owner voice quality. If phone inference can't keep up, explore a lighter verified on-device model with exact reference preview and opt-in; retain current selection. No new server or account created, no merge/deployment without separate authorization.
