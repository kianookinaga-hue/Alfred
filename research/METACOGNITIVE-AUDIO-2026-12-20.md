# Alfred functional-cognition research — selective acoustic responding

**Date:** 2026-12-20 (HST). **Scope:** isolated research only; no production activation.

## Question and research basis

Can a small, original neural dialogue model estimate its own uncertainty well enough to refrain from an incorrect response while still responding to familiar requests? This is a narrow operational analogue of metacognitive monitoring, not subjective awareness. Koriat (1997) distinguishes judgments of learning based on cues from actual recall performance; confidence and performance can diverge. Guo et al. (2017) show that temperature scaling can improve neural classifier calibration. Ovadia et al. (2019) demonstrate that post-hoc calibration can fail under distribution shift. Butlin et al. (2026) discuss theory-derived indicators of consciousness and the uncertainty of assessing AI systems. None of these papers establishes that confidence gating or this experiment demonstrates consciousness.

Sources:
- Koriat, A. (1997). *Monitoring one's own knowledge during study: A cue-utilization approach to judgments of learning.* Journal of Experimental Psychology: General 126(4), 349–370. DOI: 10.1037/0096-3445.126.4.349.
- Guo, C., Pleiss, G., Sun, Y., & Weinberger, K. Q. (2017). *On Calibration of Modern Neural Networks.* ICML, PMLR 70, 1321–1330. https://proceedings.mlr.press/v70/guo17a.html
- Ovadia, Y. et al. (2019). *Can You Trust Your Model's Uncertainty? Evaluating Predictive Uncertainty Under Dataset Shift.* NeurIPS. https://arxiv.org/abs/1906.02530
- Butlin, P. et al. (2026). *Identifying indicators of consciousness in AI systems.* Trends in Cognitive Sciences 30(6), 488–501. https://doi.org/10.1016/j.tics.2025.10.011

## Method

Base: `research/alfred-original-audio-model-20261220`, commit `45121c252796dd4f88a46a07b110909ef43931d0`. The original 4,084-parameter recurrent classifier operates on the frozen original synthetic codec weights. It predicts silence or one of three reply-tone classes, not words, a real voice, or natural language. No training weights were changed.

1. Generate 600 calibration sequences (seeds 9101/9102/9103 for schedules, waveform bank and sampling), each 48 frames of 20 ms; use an independent 600-sequence test set (9201/9202/9203). Neither was used to train the neural weights. The data-generating protocol is otherwise the same as training; generalization is limited to that task.
2. Record closed-loop argmax logits. Choose temperature from a fixed grid by minimum calibration negative log-likelihood (NLL). Compare NLL, multiclass Brier score, and 10-bin expected calibration error (ECE) on the *same held-out argmax trajectory*. Lower is better; calibration does not change the argmax.
3. Compare three policies: original argmax (verified identical to existing implementation), raw-confidence threshold (temperature 1), and calibrated-confidence threshold. Select each threshold on calibration episodes only, with the predeclared objective of minimizing wrong non-silence outputs subject to retaining at least 97% of baseline correct response frames. Ties favor more correct responses then a lower threshold. At test time, suppress only proposed non-silence below the threshold; feed back the emitted silence to the recurrent state. No retuning on held-out or unknown input. Selected raw threshold 0.70; calibrated temperature 0.80, threshold 0.80.
4. Challenge both gates using 300 sequences of unfamiliar frequencies (seed 9301) and 300 of simultaneous known-tone pairs (9401). By construction these do not correspond to valid requests. Measure unsolicited output, including any non-silence in a sequence. These are deliberately narrow synthetic OOD examples, not human speech/noise benchmarks.

## Results

Held-out: 28,800 frames, 5,581 target reply frames, 1,020 interruption frames.

| Metric | Original argmax | Raw confidence gate | Calibrated gate |
|---|---:|---:|---:|
| Incorrect emitted frames (wrong tone or target silence) | 140 | 87 | 86 |
| Wrong fraction among emitted frames | 2.47% | 1.58% | 1.58% |
| Correct reply coverage (correct / target reply frames) | 98.87% | 97.24% | 96.17% |
| False speech during target silence (frames) | 90 | 66 | 68 |
| Yield on interruption | 97.35% | 98.92% | 99.31% |
| Exact response onset | 98.93% | 96.21% | 95.03% |
| Overall frame accuracy | 99.47% | 99.24% | 99.02% |

Held-out confidence on unchanged argmax trajectory:

| Metric | Raw | Temperature-scaled |
|---|---:|---:|
| NLL | 0.037970 | 0.035705 |
| Multiclass Brier | 0.009988 | 0.009027 |
| ECE (10 equal-width bins) | 0.011142 | 0.004249 |

Unknown inputs (number of sequences with unsolicited output, out of 300 per challenge):

| Challenge | Original | Raw gate | Calibrated gate |
|---|---:|---:|---:|
| Novel tones | 300 | 299 | 298 |
| Overlapping tones | 299 | 298 | 296 |

Calibrated gate reduces wrong emitted frames by 38.6% but also loses 151 correct frames, versus baseline. Its correct-frame retention relative to baseline is 97.26%; the raw gate preserves 98.35%. The calibrated gate yields slightly more often during simulated interruption, but its improvement over the raw gate in wrong emissions is only one frame, with worse coverage and onset. Calibration improved calibration scores, not necessarily decision quality. Most of the error reduction is attributable to selective withholding. Both gates fail badly as unknown-input rejection mechanisms. There is no basis to adopt either in production. A sequence's frames are correlated, so these descriptive counts are not independent significance tests.

## Reproduce

From repository root using Python 3.12, NumPy 2.3.5 and Node 22:

```sh
python -m pip install -r research/original-audio-model/requirements.txt
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python research/original-audio-model/metacognition.py /tmp/alfred-meta.json /tmp/alfred-meta-parity.json
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s research/original-audio-model -p '*_test.py'
node --test tests/*.test.mjs
```

Committed results include all candidate scores, input seeds, and SHA-256 of both frozen weights. The Python tests rerun the experiment and compare the recorded held-out outcomes. A calibration-only recurrent trace checks JS logits, confidence, abstention, actual emitted PCM silence and feedback parity. Float values have comparison tolerances because BLAS platforms can differ. The new research wrapper is opt-in; original argmax behavior remains unchanged.

## Limits, safeguards, next experiment

No microphone access, personal recordings, transcript, memory, surveillance, external action, API call, capability escalation, or model self-modification occurs. No production import, interface, assets, deployment or permission changes. There was no latency or iPhone voice-quality measurement. The artificial task is not speech recognition, understanding, natural voice cloning or sapience. Confidence is not a permit to take action.

Next: pre-register a separate novelty-detection test using held-out codec features, independent synthetic background/mixture families and explicit unknown rejection with sequence-level metrics. Compare to both confidence gates and measure recovery when a recognizable valid signal follows an unfamiliar one. Confirm acceptable reply coverage, latency and interruption before considering later human-approved, consented audio evaluations. Do not evaluate using private recordings in this public repository.

This is functional metacognitive monitoring; there is no established definitive consciousness/sapience test. A better abstention or calibration metric neither demonstrates nor rules out subjective experience.
