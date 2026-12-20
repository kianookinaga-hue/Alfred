# Faster capture and safe barge-in — 2026-12-19 HST

Owner reports the calmer voice sounds better, but hearing and interruption
are too slow. Baseline is the live calmer-voice commit
c73c5db2db841b00328130130b0fbd16b25bae83. Do not change the voice model,
sampling, original reference, speech rate, or hearing model.
 
The microphone detector previously waited 0.70 s for shorter speech or
0.85 s for longer speech before recognizing. Use 0.56/0.65 s for normal
turns and 0.34/0.55 s if a turn starts while a reply is processing or
speaking. Keep the same minimum voiced time, level threshold, audio frames,
pre-roll and retained trailing audio. Short pauses can now split an
utterance earlier; longer utterances still receive a longer silence window.

When sustained acoustic activity (at least 0.16 s) is detected during
playback, temporarily reduce the current player's existing master gain
from 1.18 to 0.16 with a smooth 25 ms target time constant. This is not
an interruption or identity determination. Restore the original gain
when recognition finishes or after 3 seconds, whichever comes first.
A stale result cannot touch a newer player; stop/session reset clears
the candidate. Disable this aid in focus/aside mode or when the browser
explicitly reports echo cancellation off. Actual cancellation still
requires the existing transcript-level acceptance, speaker verification
when configured, attention/echo checks and permission rules.
No extra recording, transcription, network request, or provider change.

Reproduce with `node --test tests/fast-barge-in.test.mjs`.
16 kHz, 1024 sample synthetic frames, same speech/quiet trace:
 
| Input | Previous end silence | Updated |
|---|---:|---:|
| Short regular | 704 ms | 576 ms |
| Short interrupt | 704 ms | 384 ms |
| Long regular | 896 ms | 704 ms |
| Long interrupt | 896 ms | 576 ms |

All synthetic voiced frames preserved. Tests cover rejection of one
brief noise pulse, ordinary within-sentence pause, actual capture/dip
wiring, volume restoration, stale-player isolation and non-cancellation
on acoustic evidence alone. Initial release CI caught an existing 550 ms mid-sentence pause regression with the shorter normal endpoint. Increased the normal short endpoint to 0.56 s, keeping the successful quick barge endpoint and preserving that test. Updated targeted suite 96 tests passed.
 
Limitations: these are endpoint timings, not the total time to produce
a transcript or a reply. An ambient sound can cause an incidental
temporary volume dip; the old audio continues at reduced level, not
paused losslessly. On-device ASR and owner verification still take time,
and the iPhone's echo cancellation and native audio router need live
testing. The shorter endpoint may split a hesitant utterance; next
experiment should compare real opt-in quiet and noisy-room interruption
traces without retaining raw audio or changing owner verification.
