# Noise-aware synthetic auditory eligibility — experimental results

December 20, 2026 (HST). See the [fixed protocol](NOISE-AWARE-ELIGIBILITY-PROTOCOL-2026-12-20.md). This study is functionally motivated by auditory masking and signal detection, not by a proposed biological consciousness mechanism.

**Implementation:** a per-frame normalized statistical score now separates broadband residual energy from coherent unexpected components. Model weights, response eligibility, learned recurrent predictions and decoded audio are frozen. Fit/calibrate on 9,216 independent familiar frames; then evaluate 9,600 held-out 48-frame synthetic sequences plus exact silence. Old waveform guard and raw-context guard receive exactly the same inputs. Calibrated limits: minimum primary signal/noise 45.42648, maximum residual power ratio 1.51553, maximum coherent residual ratio 135.84274.

| Familiar input | Target frames | Raw context | Previous waveform + context | New noise-aware + context |
|---|---:|---:|---:|---:|
| Clean (SD .003) | 5,813 | 5,687 | 5,596 | 5,602 |
| White noise SD .015 | 5,766 | 5,606 | 0 | 5,606 |
| White noise SD .030 | 5,707 | 5,511 | 0 | 5,483 |
| Colored noise SD .015 | 5,654 | 5,473 | 0 | 0 |

New coverage is 96.37%, 97.23%, 96.07% and 0%, respectively. Wrong emissions for the two white-noise stress sets were 29 and 45, so this is not perfect recognition. The new method retains 98.51%, 100%, and 99.49% of raw-context correct responses in the three white-noise conditions, but 0% in colored noise. Exact silence: zero emitted frames on a 512-frame test for all three context guards.

**Unknown-only (each 300 sequences):** five of six families had zero unsolicited output at all three noise levels under the new guard. Near-floor interference with no *added* noise improved from 104/300 unsolicited sequences to 0/300. But near-floor interference with SD .015 and .030 added noise regressed from 0/300 each to 300/300 and 299/300. The old detector stayed silent on valid white-noise inputs too, so simple rejection is not sufficient. New recovery: 1,735/1,800 clean recoveries; 282/300 on remote tones falls short of the 285/300 per-family criterion. Most unknown types pass, two near-floor-plus-noise conditions fail, colored familiar noise fails, and one recovery family fails.

**Decision: not ready for integration.** The variance estimator assumes spectrally white noise. Colored and continuous ambient noise, overlap below detectability, quiet input at low SNR, phone latency, and natural speech are not solved; synthetic tones are not words or evidence of sentience. No live Alfred or private lab publication with the new detector. No personal audio or data. No trained weights changed. Next experiment: fit a frequency-dependent noise model and independently validate multi-frame evidence aggregation, specifically testing false accept rates under faint overlap against familiar speech-like/noisy signals, latency tradeoffs, and confidence-based abstention.

Reproduce with:
```sh
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python research/original-audio-model/noise_aware.py /tmp/noise-aware-results.json
cmp /tmp/noise-aware-results.json research/original-audio-model/noise-aware-results.json
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s research/original-audio-model -p '*_test.py'
```
Raw results include calibration, fixed seeds, frozen checkpoints' SHA256, all family-level metrics, and pass/fail criteria. The Python prototype is not an iOS/browser speech system.
