# Alfred functional cognition — response inhibition and fresh-input eligibility

December 20, 2026 (HST). Base: e006844e1889d29bf3d7b97c2a487b5835ee82cc. User's clean-tone lab trial: **5/5 intended frames, 13 false emitted frames, 0 vetoed frames**. The frozen RNN could also generate unsolicited class-3 output during uninterrupted quiet. This is a functional inhibition experiment, motivated by studies of human response inhibition (Aron, Robbins & Poldrack, 2014, https://doi.org/10.1016/j.tics.2013.12.003); the mechanism is deterministic, protocol-specific engineering, not a model of a biological brain. Assessing consciousness with theory-derived indicators remains uncertain (Butlin et al., 2026, https://doi.org/10.1016/j.tics.2025.10.011).

## Intervention and evaluation

The [fixed local design](RESPONSE-ELIGIBILITY-PROTOCOL-2026-12-20.md) requires a fresh accepted event, prohibits output on incoming active frames, ends eligibility after the artificial reply window, and feeds back the *actual* emitted token. Unknown inputs cancel permission and erase recurrent history until quiet. No forced classification or prescribed reply, no changes to learned weights. The four-to-eight-quiet-frame window is known from this toy teacher and is not a human speech rule. The first variant resets the state during ordinary idle, then a [separately specified exploratory follow-up](RESPONSE-ELIGIBILITY-FOLLOWUP-2026-12-20.md) preserves state during safe idle while still inhibiting output. New test seeds for follow-up prevent reusing the first test outcomes. All input data are synthetic.

### Primary (reset-idle) evaluation

- 32 x 48-frame silence-only sequences: raw/token/waveform controls each emitted 640 unsolicited frames; all guarded variants emitted zero. In a separate 512-frame quiet run, 252 versus zero.
- Clean familiar correct frames: previous waveform 5,418, guarded 4,955 (91.45% retention). Fails >=97% acceptance.
- Unknown-only: waveform guard zero unsolicited-output sequences in five families; near-floor overlap 85/300 still emitted. Noise SD .015/.030: waveform and waveform guard had zero correct frames.
- Clean recovery: waveform guard passed 5/6 families. Full criteria failed.

### Exploratory follow-up (context-preserving guard) — fresh held-out seeds

| Clean familiar metrics | Previous waveform | Reset-idle guard | Context guard |
|---|---:|---:|---:|
| Correct reply frames / 5,613 | 5,417 | 4,918 | 5,420 |
| Incorrect emitted frames | 94 | 53 | 22 |
| Correct reply coverage | 96.51% | 87.62% | 96.56% |

Context guard retains 100.06% of prior clean correct frames and reduces incorrect emitted frames by 76.6%, relative to the prior waveform control. This is not a proof of statistical significance.

| Unknown family (300 each) | Previous waveform sequences with output | Context guard sequences with output |
|---|---:|---:|
| Remote tones | 110 | 0 |
| Balanced overlap | 104 | 0 |
| Broadband noise | 91 | 0 |
| Nearby offband | 110 | 0 |
| Weak overlap | 102 | 0 |
| Near-noise-floor overlap | 181 | 111 |
| Total / 1,800 | 698 | 111 |

Context guard passes unknown rejection in five of six families. Near-floor input still fails (37% unsolicited sequences). The clean-recovery aggregate is 1,788/1,800, and all six families pass the preregistered 95% criterion. In the independent noise stress sets, waveform guard still rejects all valid replies (0 correct); the token+context-guard preserves 99.78% and 99.11% of raw control's correct noisy frames, but fails several unknown families. Do not integrate these controls into production.

## User's exact scenario and demo

The offline/hosted lab source retains previous waveform behavior as a comparison row and adds the context-preserving response guard. Replaying the user's fixed clean-tone scenario inside the JavaScript harness reproduces 13 false emitted frames for previous waveform, **5/5 intended response frames and 0 incorrect emitted frames with the new guard**. The silence-only scenario passes, and 512 consecutive quiet frames produce exact silent PCM (both reset and context variants). Actual emitted outputs are fed back to the RNN. The user can retest the same selectors and see previous versus new counts, playing actual synthetic tone output on demand. No human audio or live Alfred changes.

## Reproduce

```sh
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python research/original-audio-model/response_eligibility.py /tmp/response-primary.json /tmp/response-parity.json /tmp/response-followup.json
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s research/original-audio-model -p '*_test.py'
node --test tests/*.test.mjs
python research/original-audio-model/build-waveform-lab.py /tmp/Alfred_Auditory_Test_Lab.html
```

Both guards have Python/JS parity, finite input validation inherited from the waveform score, invalid event cancellation and exact silence tests. The offline lab smoke test now checks eight scenarios and the exact user's 13-to-zero correction. Next experiment: independently calibrated noise-robust familiarity scoring using signal/noise hypotheses, with separate low-amplitude overlap and noisy familiar validation/test sets. No surveillance, self-modification, private data, deployment to live Alfred, or new tool access. No claim of natural speech, consciousness, or general-purpose metacognitive capacity.
