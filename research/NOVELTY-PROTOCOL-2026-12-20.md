# Preregistered synthetic novelty and recovery experiment

Base commit 25ae22b49fadba7be0f26b99d02cec4bdeb1bd6c. No neural retraining or personal audio. This is a functional mismatch-detection experiment on an artificial 3-tone protocol, not language comprehension.

Hypothesis: a frozen-codec nearest-neighbor novelty score, followed by an episode-level veto and causal reset, can reject unfamiliar inputs missed by classifier confidence alone while preserving valid reply coverage. The score compares integer 16-token vectors to a fixed synthetic reference bank. Compare squared Euclidean nearest-neighbor distance to the 99.9th percentile (higher empirical rank) of independently generated familiar active-frame calibration data. No unknown samples may influence the reference or threshold. Exact all-seven tokens are the laboratory's silence marker. A novel non-silent frame resets the recurrent and output state and latches the veto through the next exact silent frame, resuming only after that boundary. No new external capability or activation.

Fixed seeds:
- reference bank 10101 (512 frames per familiar tone); calibration bank 10102 (2,048 per tone).
- familiar held-out sequences 10201/10202/10203 (600 sequences).
- independent unknown challenge families (300 each): remote frequencies 10301; balanced overlapping tones 10401; broadband noise 10501; nearby off-band frequencies 10601; dominant familiar tone with weaker interfering tone 10701. All are invalid requests by protocol definition. Each challenge uses a new seed for waveform and selection. No challenge adaptation.
- recovery: same families, separate seeds 11301–11701. Each has unknown input then quiet then a normal recognizable request; 300 sequences per family. New valid-bank seed offsets.
- compare original argmax, previous raw-confidence gate (T=1, threshold .7), prior calibrated gate (T=.8, threshold .8), novelty alone, novelty + raw confidence. Fixed policies, no test retuning.

Primary criteria: novelty+raw gate must retain at least 97% of raw gate's familiar correct reply frames; at most 5% of unknown-only sequences in **each** family may emit anything; at least 95% of recovery sequences per family must have no premature emissions and a correct reply frame within the defined target reply window; the median onset delay on successful recovered replies must not increase by over one 20ms frame relative to raw confidence (coverage/missed replies reported separately). Report exact counts even if criteria fail. Measure familiar response coverage, false speech, interruption yield, onset and recovery. These thresholds are engineering choices, not a proof of safety. The experiment cannot justify use in live speech or demonstrate consciousness.
