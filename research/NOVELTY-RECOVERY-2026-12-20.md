# Alfred experimental cognition — familiarity and recovery

**December 20, 2026 (HST). Research only.** Base: `25ae22b49fadba7be0f26b99d02cec4bdeb1bd6c`, the previous verified confidence experiment. The evaluation design was written locally before the benchmark (not externally registered); see [NOVELTY-PROTOCOL-2026-12-20.md](NOVELTY-PROTOCOL-2026-12-20.md).

## Science and implementation

Research into human auditory mismatch negativity describes an automatic response to changes in stimuli (Näätänen et al., 2007). Kumaran and Maguire (2007) investigated recognition of associative novelty via match/mismatch processes in humans. These findings motivate an **engineering analogy**, not a biological equivalent. Sun et al. (2022) evaluated feature-space nearest neighbors for unfamiliar-input detection. Butlin et al. (2026) describe uncertain, theory-based indicators of consciousness; mismatch detection is not a definitive test.

- Näätänen et al. *The mismatch negativity (MMN) in basic research of central auditory processing: a review.* https://pubmed.ncbi.nlm.nih.gov/17931964/
- Kumaran & Maguire. *Match-mismatch processes underlie human hippocampal responses to associative novelty.* https://doi.org/10.1523/JNEUROSCI.1677-07.2007
- Sun et al. *Out-of-Distribution Detection with Deep Nearest Neighbors.* ICML 2022. https://proceedings.mlr.press/v162/sun22d.html
- Butlin et al. *Identifying indicators of consciousness in AI systems.* Trends in Cognitive Sciences 2026. https://doi.org/10.1016/j.tics.2025.10.011

A causal prototype compares quantized input features to a fixed bank of synthesized familiar examples and vetoes unfamiliar episodes. If an input is flagged, it resets recurrent history and emits silence through the next exact synthetic silence marker. This prevents a rejected request from remaining in context. It then accepts the next familiar episode. The prototype never interprets novelty as permission to act. Model weights are unchanged. No microphones or human audio were used.

## Calibration and evidence

The 1,437 unique reference vectors and calibration threshold (squared distance 14) were obtained exclusively from familiar synthetic tones; 4 of 6,144 separate familiar calibration frames exceeded the threshold. No calibration or test family was used to train neural weights. Held-out familiar episodes: 600 sequences (28,800 frames). Unknown and recovery tests: 300 separate sequences per family (1,500 sequences each), never used to fit the threshold. Recovery tests use an unknown burst, quiet, and then a familiar request. All earlier confidence settings are frozen as controls.

| Familiar held-out metric | Argmax | Raw gate | Calibrated gate | Novelty only | Novelty + raw gate |
|---|---:|---:|---:|---:|---:|
| Correct reply frames / 5,713 | 5,635 | 5,579 | 5,554 | 5,635 | 5,579 |
| Correct reply coverage | 98.63% | 97.65% | 97.22% | 98.63% | 97.65% |
| Incorrect emitted frames | 155 | 85 | 70 | 155 | 85 |
| Yield during interruption | 97.76% | 99.39% | 99.70% | 97.76% | 99.39% |
| Exact onset | 98.28% | 95.91% | 95.44% | 98.28% | 95.91% |

No familiar active frames were vetoed in this held-out set; this does not prove universal familiarity retention. Raw confidence still suppresses some correct frames compared to argmax.

**Unknown-only sequences with any unsolicited emission (lower is better; out of 300 each):**

| Challenge | Argmax | Raw gate | Calibrated gate | Novelty only | Novelty + raw gate |
|---|---:|---:|---:|---:|---:|
| Remote tones | 300 | 299 | 299 | 205 | 120 |
| Balanced overlap | 298 | 298 | 298 | 220 | 141 |
| Broadband noise | 300 | 300 | 300 | 212 | 107 |
| Nearby off-band tones | 298 | 294 | 294 | 225 | 159 |
| Weak overlapping tones | 300 | 300 | 300 | 292 | 285 |
| Total / 1,500 | 1,496 | 1,491 | 1,491 | 1,154 | 812 |

The combined gate cuts unsolicited-output sequences by 45.5% relative to raw confidence, yet **54.1% of all unknown-only sequences still emit an unsolicited response**. Each family misses the preregistered maximum of 5%. Weak overlaps have especially poor rejection (285/300).

**Clean recovery (no premature reply and at least one correct response frame in target window; higher is better; out of 300):**

| Challenge before a valid request | Argmax | Raw gate | Calibrated gate | Novelty only | Novelty + raw gate |
|---|---:|---:|---:|---:|---:|
| Remote tones | 0 | 18 | 27 | 299 | 299 |
| Balanced overlap | 0 | 4 | 10 | 293 | 297 |
| Broadband noise | 0 | 0 | 0 | 294 | 296 |
| Nearby off-band tones | 0 | 29 | 40 | 267 | 268 |
| Weak overlap | 0 | 0 | 2 | 101 | 101 |
| Total / 1,500 | 0 | 51 | 79 | 1,254 | 1,261 |

The combined gate preserves 100% of raw confidence's correct familiar frames and clears 95% recovery in 3/5 families. All five recovery families have zero median measured target-onset delay among recovered replies. This is a conditional timing statistic (missed replies are reported separately); no evidence of an end-to-end speech timing improvement. Repeated unknown-only sequences are harder than one burst followed by a clean request. None of these artificial sounds represent a person's speech.

## Reproduce

```sh
python -m pip install -r research/original-audio-model/requirements.txt
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python research/original-audio-model/novelty.py /tmp/novelty-results.json /tmp/novelty-reference.json /tmp/novelty-parity.json
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s research/original-audio-model -p '*_test.py'
node --test tests/*.test.mjs
node research/original-audio-model/novelty-bench.mjs
```

All generated reference vectors come from synthetic tones. The results and fixture include source seeds, exact reference scores, outcomes and original checkpoint identities. Python reproduces the complete experiment; JS verifies integer distances, causal reset, zero PCM during veto, recovery and invalid-input rejection. A verification-only trace (seed 10103) is independent of the outcome datasets. The local step microbenchmark measures in-memory token handling plus PCM decode, excluding capture, encoding, networking, playback and hardware-specific costs. One measured local run (Node v24.24.0, 4,800 warm frames per policy) gave raw gate p50 0.122 ms / p95 0.648 ms, and combined gate p50 0.164 ms / p95 0.849 ms. These numbers are descriptive and vary on reruns. It is not a phone-latency claim.

## Conclusion and next step

The preregistered complete acceptance criteria **failed**. Keep the familiarity layer optional and research-only. Input codec compression may map a weak overlapping sound to the same or nearby token vectors as a familiar tone. Exact quiet works only in this artificial protocol. Next test a separate **pre-codec acoustic novelty signal** (e.g., spectral residual relative to familiar waveforms) under a newly fixed evaluation design, especially low-amplitude interference and noise, to determine whether information lost in quantization can be recovered without excessive rejection of valid tones. Compare against current controls, preserve the held-out family split, and measure false responses and recovery. Human speech, original voice quality, on-device performance, safety and genuine consciousness remain unverified.

All work is isolated; no production assets, permissions, surveillance, self-modification, personal data, external actions or deployments.
