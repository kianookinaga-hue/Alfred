# Alfred voice model bake-off — 2026-12-19

Goal: reduce perceived voice latency, playback stalls, mispronunciation and flat delivery without replacing the running assistant until a listening test passes.

- Baseline: current Pocket-based browser player (deployed commit 7ac6fc0c4d64606b90f6feb6855427d01f0d6660). Upstream Pocket TTS is a lightweight CPU model; vendor speed on an M4 is not an iPhone browser result.
- First alternative: MOSS-TTS-Nano, 100M, ONNX CPU inference and streaming (https://github.com/OpenMOSS/MOSS-TTS-Nano). The CPU backend and GPU vLLM-Omni backend must be benchmarked separately.
- Higher-quality candidate: Qwen3-TTS 12Hz 0.6B and 1.7B Base (https://github.com/QwenLM/Qwen3-TTS). Base clones from an authorized reference WAV and transcript. The model's instruction-control variants are separate; the Base model is not assumed to guarantee arbitrary prosody control. A suitable GPU/server is the preferred path, not a claim of direct iPhone performance.
- Native baseline option: https://github.com/FluidInference/FluidAudio/blob/main/Documentation/TTS/PocketTTS.md documents a Swift/Core ML implementation with persistent streaming sessions.

## Reproducible local experiment

The script targets a locally installed vLLM-Omni server on literal loopback only, never a public service. Reference audio stays on the machine and is not committed. API shape: https://docs.vllm.ai/projects/vllm-omni/en/latest/user_guide/examples/online_serving/text_to_speech/ and https://docs.vllm.ai/projects/vllm-omni/en/latest/serving/speech_api/ . Bind the server to loopback and use an authorized voice reference; do not expose the unprotected local server publicly. Install the upstream compatible runtime/model revision separately on suitable hardware; record versions, hardware, cold/warm runs and configuration. No paid inference API or deployment is required.

Example after a model server is running on port 8091:
```sh
python research/voice-model-bakeoff/benchmark.py --model moss --reference authorized.wav --output-dir ./local-listening-samples
python research/voice-model-bakeoff/benchmark.py --model qwen-0.6 --reference authorized.wav --transcript 'Exact authorized reference transcript' --output-dir ./local-listening-samples
```

The script measures time to first 20ms of PCM (not HTTP headers), generation RTF, and a synthetic 120ms-prebuffer playback simulation. It writes optional local listening WAVs. It does not measure actual speaker output latency or detect lexical stutters, emotion, voice identity or perceptual quality. These need blind listening on the phone and an independent transcription check. Keep identical prompts and reference permission, record baseline device metrics, prefer median first PCM under 500ms on the target deployment, RTF below 0.7, no simulated buffer starvation, and a human preference for natural expression/pronunciation across phrases. These are goals, not measured claims.

Run self-tests: `python -m unittest discover -s research/voice-model-bakeoff -p 'test_*.py'`.

No actual model inference run: the task environment has no PyTorch, ONNX Runtime, candidate weights or NVIDIA GPU. Six synthetic tests validate the timing arithmetic, not voice quality. Keep the current deployed app unchanged.
