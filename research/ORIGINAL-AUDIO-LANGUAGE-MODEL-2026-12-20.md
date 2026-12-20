# Alfred original audio-language model — foundation research, 2026-12-20 HST

## Owner decision and scope

Kiano chose original trained weights (rather than adopting a third-party foundation model) and preserving the existing Alfred voice even if development takes longer. An independent audio-language model, not a text response passed to a standalone TTS service, is the target. No paid inference API or dedicated server. This branch does **not** load or replace Alfred's production voice, add microphone access, transmit recordings, alter the owner gate, authorize tools, or deploy. Only synthetic procedural tones/waveforms were used; no personal recordings, speaker embeddings, or real transcripts are included. Before personal recording use, obtain documented permission for the speaker and specific use; store authorized reference data privately, never in the public repository. A separate original GPL-/copyright-compliant implementation of public research principles is not a copy of ElevenLabs's proprietary code, weights, voice library, or trained models.

## Research: what ElevenLabs-like performance actually requires

- [Eleven Realtime](https://elevenlabs.io/docs/overview/capabilities/eleven-realtime), [model selection](https://elevenlabs.io/docs/eleven-agents/customization/realtime-models), [latency methodology](https://elevenlabs.io/docs/eleven-api/concepts/latency-methodology): ElevenLabs tunes recognition, conversational timing, reasoning, and speech jointly at the system level. Its reported ~100 ms warm synthesis latency for Flash v2.5/v4 Turbo is server-side median, not a microphone-to-audible benchmark. Recreating its exact models is not possible from public docs; the design objective is comparable observed naturalness, responsiveness, interruption and assistant competence.
- [SoundStream, 2021](https://arxiv.org/abs/2107.03312): streaming causal convolutional encoder/decoder, residual vector quantization, reconstruction and adversarial training; reports quality at low bitrates on its own real-speech test set. Audio codebooks are a learned representation suitable for subsequent audio language modeling. Our scalar-quantized prototype is far simpler and does not reproduce SoundStream's quality.
- [Moshi, 2024](https://kyutai.org/assets/pdfs/Moshi.pdf): neural Mimi codec and causal dual user/agent audio streams with an aligned text/semantic stream, temporal and depth transformers; the paper reports roughly 200 ms practical latency on its system. Its 7B language backbone was trained on ~2.1T text tokens; the authors report 7 million hours of audio pretraining, later separate-channel dual-stream training, and H100 training. These are examples of scale, not minimum requirements for all small models.
- [PersonaPlex, 2026](https://arxiv.org/abs/2602.06053) and [NVIDIA research page](https://research.nvidia.com/labs/adlr/personaplex/): a voice-reference and role prompt condition a full-duplex model to learn natural turns, pauses, overlaps and voice. Published system uses extensive synthetic conversations plus 1,217 hours of real two-speaker conversations, starting with a trained foundation. [Moshi LoRA recipe](https://github.com/kyutai-labs/moshi-finetune/blob/main/README.md) reports ~39.6 GB allocated on one H100 in their specific training configuration; this is a scale example even for fine-tuning, not a required minimum. The [Swift PersonaPlex port](https://github.com/soniqo/speech-swift/blob/main/docs/models/personaplex.md) documents ~6.4 GB total for 4-bit on Macs with 16+ GB RAM; custom-reference, real-time iPhone 17 Pro performance has not been verified.
- [Full-Duplex-Bench](https://arxiv.org/abs/2503.04721) evaluates pause handling, backchannels, turn-taking and interruption separately. A single synthesis-latency number is inadequate.
- [LiquidAI LFM3-Omni-2B](https://huggingface.co/LiquidAI/LFM3-Omni-2B) and its [published browser demo](https://huggingface.co/spaces/LiquidAI/LFM3-Omni-2B-WebGPU) establish a useful future *reference* for compact speech-to-speech inference without a paid API. We inspected the published runtime and pinned hashes in scratch, but did not use it in this new model. The model's published interface does not document arbitrary reference voice cloning, and the owner chose original weights instead.

## Architecture to build, in order

1. A causal 24 kHz codec: frame encoder -> semantic and residual acoustic codebooks -> streaming decoder. Start with the small scalar-quantized network here. Next implement richer causal convolution/overlap synthesis and multi-resolution spectral + perceptual losses; train at multiple bitrates and compare held-out speech against ordinary codecs. Add speaker, pitch, duration and noise-preservation metrics. A high-quality codec must retain the reference's timbre, not merely reconstruct vowels.
2. An original acoustic/semantic language backbone: causal temporal transformer maintains user audio, assistant audio and internal semantic state on a frame clock; a depth module predicts acoustic tokens for the next output frame. Learn from audio/semantic pairs and then distinct aligned speaker channels. Start from separate train/validation/test speaker/session splits. First validate a tiny sequence network on synthetic data, then scale with explicitly available compute. No use of chat completion followed by TTS. Any aligned text tokens are training/semantic supervision, not a separate external speech service.
3. Voice/role conditioning: encode only an authorized reference audio sample as a reusable prompt; train diverse dialogue and timbre data so identity persists through different content, accents, speaking rates and emotions. Separate identity, content and timing objectives; verify target identity with blind listening and held-out phrases. The original voice recording is never overwritten. Do not train on someone else's voice without appropriate permission.
4. Full-duplex: train simultaneous separate-input/output streams and interruption/overlap/backchannel objectives. Add independent echo cancellation and a safety cancel gate that stops playback and tool actions on interruption. The user enables the mic in the foreground, can stop listening, and external actions require authenticated, explicitly scoped approvals. No surveillance, unrestricted agents or self-modification.
5. Grounded Alfred intelligence: retrieval from permissioned Batcomputer tools and memory, bounded execution with evidence, tool result verification and user approval; train/tool-evaluate a model on synthetic permissioned scenarios. Keep the production safeguards unchanged until separate acceptance.
6. Deploy only quantized verified weights and optimized operator kernels, benchmark on target iPhone 17 Pro before replacing the production stack. Use Core ML/MLX or WebGPU, warm audio/model state only with consent. A phone can plausibly infer a compact model; full-scale training is not realistically established on this hardware. No ongoing cost or throughput is guaranteed by a free GPU notebook; training resource/data choices need separate owner agreement.

Potential licensed general-language corpus **only if owner agrees**: [LibriTTS-R](https://openslr.org/141), 585 hours of 24 kHz read multi-speaker speech, CC BY 4.0, useful for general acoustic learning (not a substitute for natural dialogue, or permission to impersonate any speaker). [AMI corpus](https://groups.inf.ed.ac.uk/ami/corpus/) has 100 hours of meetings with synchronized close microphones; check terms for intended use and separate channels before any training. No corpus downloaded or used in this experiment.

## What was actually implemented and trained

Files in `research/original-audio-model/`:
- `codec.py`: 95,920 randomly initialized parameters; NumPy neural autoencoder, 20 ms 24 kHz causal frames, 16 four-bit audio token levels per frame, straight-through quantization and manually implemented Adam updates. Eight-byte packets, 3,200 bits/s. Exact zero-bias architecture selected after the first training run produced synthetic silence hiss. No lookahead.
- `train.py`: seeded procedural harmonic/formant-shaped signals, noise and digital silence. 6,000 training frames (120 s total independent frames), 1,200 held-out frames (24 s) from independently generated pseudo-speaker profiles. Strong same-bit-budget DCT baseline, random initialization and learned-biased ablation. `synthetic-weights.json` holds original weights, not imported model weights.
- `dialogue.py`: 4,084 randomly initialized parameters in a causal recurrent neural sequence model. Learns a deliberately artificial three-tone conversation protocol directly from the learned audio codec tokens plus previous assistant audio tokens. Outputs an acoustic symbol decoded to procedural PCM; no words, text pipeline, API or pretrained model. Two loss arms compare usual training with a 10x loss penalty on missing an interruption. 2,800 synthetic sequences for training and 700 separately seeded test sequences, 48 frames per sequence. This is a controlled learning test, **not a natural-language model**, not voice cloning and not a functional digital butler.
- Browser-compatible `codec-runtime.mjs` and `dialogue-runtime.mjs` load validated original JSON checkpoints and perform local frame inference. Exact code-token and near-float parity verified via Python-generated fixtures, model state reset and invalid-input rejection. All research files are excluded from production assets. No live feature was changed.

### Results and limitations

Full numeric outputs in `results.json` and `dialogue-results.json`; reported values are local CPU/synthetic results.

| Codec metric | Random | Fixed DCT (equal bitrate) | Learned with biases | Learned zero-bias |
|---|---:|---:|---:|---:|
| Held-out waveform MSE (lower) | 0.02837911 | 0.01416792 | 0.01421902 | 0.01418095 |
| SNR, dB (higher) | -0.734 | 2.283 | 2.268 | 2.279 |
| Approximate band-energy error, dB (lower) | 12.474 | 43.833 | 13.968 | 16.063 |
| Digital-silence RMS (lower) | 0 | 0 | 0.012296 | 0 |

The learned codec roughly halves waveform MSE versus random initialization and removes the learned-bias silence artifact. It does **not** beat the equal-bitrate DCT baseline on waveform MSE or SNR; the log band metric favors the learned codec relative to DCT, not perceptual quality. Very low SNR and independent frame effects make this unsuitable for a real cloned voice. CPU encode/decode timings exclude frame accumulation and output hardware: p50 0.0323 ms, p95 0.4052 ms on this host; no iPhone claim.

| Synthetic dialogue metric | Untrained | 1-frame naive rule | Ordinary learned loss | Interruption-weighted learned loss |
|---|---:|---:|---:|---:|
| Frame accuracy | 14.42% | 66.37% | 98.95% | 99.55% |
| Correct response class | 31.84% | 54.09% | 98.68% | 98.77% |
| False speech on target silence | 89.91% | 30.58% | 0.98% | 0.26% |
| Yield on 1,182 interruption frames | 0% | 100% | 85.53% | 97.97% |
| Correct exact response onset | 31.61% | 100% | 98.14% | 98.39% |

The naive rule is perfect on this artificial yield/onset metric but responds during many brief pauses; the learned network improves overall timing and response identity. The weighted model still fails some interruption frames, and the teacher rules are intentionally artificial and known. A perfect rule matching that teacher would equal the targets; this is not evidence of superiority to a real dialogue system. No evidence of human speech understanding or sapience.

Local reproduction:
```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
python -m pip install -r research/original-audio-model/requirements.txt
python research/original-audio-model/train.py /tmp/alfred-codec
python research/original-audio-model/dialogue.py /tmp/alfred-dialogue /tmp/alfred-codec/synthetic-weights.json
python -m unittest discover -s research/original-audio-model -p '*_test.py'
node --test tests/*.test.mjs
```
Exact checkpoint bytes can vary across BLAS implementations; validate held-out metrics and Python/JS parity, not byte-identical retraining on another machine. The independent research workflow is restricted to public-repo standard CPU CI and has no deploy or secrets.

## Acceptance criteria for the *future* trained Alfred

- Held-out actual words and natural conversation, factual/permissioned actions, and zero unexpected external writes; evaluate across separate speakers, phrases, noise and distances. Owner-only voice reference used with consent.
- Measure end-of-speech to first *audible* sample across 50 warm turns, 10 cold starts, p50/p95; separately record capture, codec, model and output scheduling. Design goals, not achieved results: p50 below 500 ms and p95 below 900 ms; under 150 ms p95 interrupt-to-silence after confirmed interruption, no stale output. Compare actual current Alfred on the same phone and controlled conditions. No real-time promise.
- Blind 5-point naturalness, pronunciation, speaker similarity and emotional consistency against the authorized prior voice; reject any downgrade. Track output gaps, loudness drift, thermal throttling, memory, battery and model download/startup. A trained model must beat a conventional reference and pass listening gates, not just lower MSE.
- Next bounded experiment: multi-frame causal convolution + residual codebooks + multi-resolution spectral loss, compare held-out speech reconstruction against conventional codec at equal bitrate. Use only synthetic data while training data permission is unresolved, and do not transfer voice recordings to cloud compute without explicit approval. After improving the acoustic representation, train temporal/depth language components on licensed/owner-approved language data. Do not claim consciousness or sapience from behavioral tests.
