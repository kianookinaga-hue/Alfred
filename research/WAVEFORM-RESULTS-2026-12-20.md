# Alfred auditory research — waveform information before quantization

December 20, 2026 (HST). Base commit a571182ad490811a79289c67a054f3a397709a09. Isolated research only. Fixed local design: [WAVEFORM-PROTOCOL-2026-12-20.md](WAVEFORM-PROTOCOL-2026-12-20.md).

## Rationale and implementation

Auditory-object research describes multiple cues used to group sound sources, including frequency and harmonicity; the present single-tone toy experiment is not equivalent to that human process. VanderPlas (2018) explains sinusoidal least-squares periodicity fitting. The small original neural codec discards some waveform information, so a pre-codec residual can detect interfering tones that look familiar after quantization. Butlin et al. (2026) emphasizes theory-derived, uncertain indicators for AI consciousness; the current work is a narrow functional perception experiment only.

- Bizley & Cohen (2013), *The what, where and how of auditory-object perception*, https://pmc.ncbi.nlm.nih.gov/articles/PMC4082027/
- VanderPlas (2018), *Understanding the Lomb–Scargle Periodogram*, https://doi.org/10.3847/1538-4365/aab766
- Butlin et al. (2026), *Identifying indicators of consciousness in AI systems*, https://doi.org/10.1016/j.tics.2025.10.011

239 allowed single-tone subspaces (each sine/cosine pair orthonormalized) score a 20 ms normalized PCM frame by residual energy fraction. Fixed familiar-only calibration (6,144 examples) sets the threshold at 0.0002250553; 6 calibration examples exceed it. Exact zero waveform is the lab's quiet boundary. Veto unfamiliar input, erase recurrent state, emit silence through the quiet boundary; then restore eligibility. Existing neural weights and raw-confidence policy remain frozen. This is a deterministic signal-processing addition, not a newly trained speech model.

## Held-out results

600 sequences per familiar condition; same inputs for each policy, independent seeds from calibration and preceding experiments. Correct reply frames:

| Valid input | Raw gate | Previous token gate | New waveform gate |
|---|---:|---:|---:|
| Clean | 5,509 / 5,680 | 5,509 / 5,680 | 5,482 / 5,680 |
| Noise SD .015 | 5,522 / 5,700 | 5,522 / 5,700 | 0 / 5,700 |
| Noise SD .030 | 5,580 / 5,740 | 5,535 / 5,740 | 0 / 5,740 |

New clean coverage 96.51%, vs 96.99% raw/previous token; retention 99.51% of baseline correct reply frames. The gate catastrophically rejects noisier valid requests (zero correct reply frames in both stress tests); the complete acceptance test fails.

Unknown-only scenarios: number of sequences with any unsolicited output, out of 300 per family (lower is better):

| Family | Raw | Token gate | Waveform gate |
|---|---:|---:|---:|
| Remote tones | 300 | 108 | 107 |
| Balanced overlap | 298 | 124 | 107 |
| Broadband noise | 300 | 114 | 111 |
| Nearby off-band | 297 | 159 | 106 |
| Weak overlap | 300 | 289 | 103 |
| Near-noise-floor overlap | 299 | 299 | 169 |
| Total / 1,800 | 1,794 | 1,093 | 703 |

Waveform gate reduces unsolicited-output sequences by 35.7% versus token gate, but still emits in 39.1% of unknown-only sequences across families; none satisfy the <=5% per-family requirement. Weak overlap emission decreases from 289 to 103 (64.4% fewer).

Recovery episodes: unknown burst, quiet, then clean familiar input. Clean recovery = at least one correct frame within target reply window and no premature output (out of 300):

| Family | Raw | Token gate | Waveform gate |
|---|---:|---:|---:|
| Remote tones | 15 | 297 | 294 |
| Balanced overlap | 4 | 296 | 294 |
| Broadband noise | 0 | 299 | 299 |
| Nearby off-band | 27 | 266 | 295 |
| Weak overlap | 4 | 95 | 299 |
| Near-noise-floor overlap | 1 | 1 | 269 |
| Total / 1,800 | 51 | 1,254 | 1,750 |

Waveform gate achieves 97.22% clean recovery vs 69.67% token gate. Five of six families meet >=95% recovery; near-floor overlap misses. Median conditional target-window onset delay among recovered replies is zero for all families. This is not end-to-end latency.

**Critical additional observation:** in a diagnostic 48-frame exact all-zero PCM-equivalent sequence, the frozen raw confidence RNN emits class 3 at frames 10–14, 20–24, 30–34, 40–44 (zero-based). This is a reproducible idle false-response defect in the synthetic sequence model, even without input. It can explain at least some remaining unsolicited outputs after novelty reset; it does not establish that all failures share this cause. The fixed experiment intentionally does not retune after observing the defect. Next experiment: a causal, bounded response-eligibility guard requiring fresh familiar evidence, plus a separately calibrated robustness study for valid noisy inputs, evaluated on fresh held-out seeds. Do not activate production.

## Reproduce and try the offline lab

```sh
python -m pip install -r research/original-audio-model/requirements.txt
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python research/original-audio-model/waveform.py /tmp/wave-results.json /tmp/wave-config.json /tmp/wave-parity.json
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s research/original-audio-model -p '*_test.py'
node --test tests/*.test.mjs
python research/original-audio-model/build-waveform-lab.py Alfred_Auditory_Test_Lab.html
```

The generated standalone HTML includes the actual JS codec, dialogue, confidence, token novelty and waveform modules and synthetic checkpoints. No fetched dependencies, microphone, private recordings or network calls; the content security policy disallows connections. Eight interactive synthetic scenarios include silence-only, clean tone, weak overlap, near-floor overlap, off-band tone, broadband noise, noisy familiar input and recovery. Play input or generated tone output on demand. The parity test verifies exact synthetic decisions and PCM silence on veto; the lab smoke test checks all scenarios and playback-control wiring using a minimal mocked DOM/Audio API. A real browser binary was unavailable in the local environment, so actual browser rendering and iPhone playback remain unverified. Local file previews may block JavaScript; open in a full browser supporting local HTML, or generate an isolated preview only with separate approval.

No human speech understanding, voice cloning, on-device performance, consciousness, or production readiness is demonstrated. No surveillance, external actions, altered permissions, or neural self-modification. The live version remains unchanged.
