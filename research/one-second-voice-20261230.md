# One-second voice target and continuous playback — 2026-12-30 HST

Base: `research/alfred-reserved-adviser-20261230`, commit
`b8a05b70820e6dc15b19ac0fbf53fef8db968e28`.

## Goal and scope

Aim for the first **meaningful** spoken reply within 1,000 ms of the detected
last speech frame, with no unintended audio scheduling gaps. This is an SLO,
not a forced one-second pause, a promise of identical latency, or a claim of
human-like consciousness. The acoustic output and perceived latency require a
real iPhone test. The existing local original voice, approved recording,
voice conditioning, speaker verification, echo guard, microphone permissions,
tool permissions, and deployment boundary are unchanged.

## Findings and changes

- The previous stable player required more than 60 ms remaining on the audio
  clock even when the next valid PCM chunk had arrived. A late-but-on-time
  chunk could trigger phrase buffering and introduce a needless gap. Append
  ready PCM at the previous scheduled end while that end is still in the
  future. Likewise, start a new phrase at the preceding scheduled end if it
  is still in the future, rather than inserting the 15 ms startup lead.
  Retain the adaptive reserve and phrase buffering after genuine starvation.
  See MDN's documentation for audio-clock scheduling:
  https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode/start
- Prefetch up to two complete sentences from the streamed reply, rather
  than waiting for the entire response before starting the second. The guard
  against abbreviations, sources headings and inconsistent final text remains.
  Do not emit artificial filler or execute work before applicable verification.
- A locally recognized, complete, non-actionable simple exchange can finish
  after 320 ms instead of 380 ms of quiet, with the existing clean-silence and
  no-recent-pause guards. Other utterances keep their prior thresholds; the
  verified mode still verifies before recognizing.
- Keep a session-local numerical timing breakdown in voice settings. The
  speech detector records the last loud capture frame on its monotonic clock,
  and the accepted duplex turn passes that time to the voice pipeline.
  The metric covers hearing/verification, first reply text, and predicted
  first scheduled audio. It records scheduling gaps between prepared buffers
  (including across sentences). It does not record actual acoustic output,
  content, transcripts, or voice recordings, and is not sent to a server.
  An unknown speech-end timestamp remains unknown rather than being reported
  as zero. No new paid provider or voice model is introduced.

## Reproducible experiment

`node --test tests/one-second-voice.test.mjs`

The mock Web Audio clock uses synthetic non-silent PCM (not Alfred's
recording, not real user data). For the starvation regression, supply 300 ms
at t=50 ms, 300 ms at t=100 ms, 250 ms at t=690 ms,
250 ms at t=825 ms; finish the phrase at t=900 ms. The initial lead is 15 ms.
Using the base player produces ranges [115,715], [915,1415] ms; the updated
player produces [115,715], [715,965], [965,1215] ms. Both first schedule at
115 ms from **synthetic player start**, not end-to-end conversational latency.

| Metric | Base | Updated |
| --- | ---: | ---: |
| Synthetic playback gaps | 1 | 0 |
| Synthetic scheduled silence from underrun | 200 ms | 0 ms |
| Second complete sentence enqueued (synthetic stream) | 1050 ms | 350 ms |
| Early-simple endpoint configuration | 380 ms | 320 ms |

For the sentence experiment, stream "Your report is ready. " at t=200,
"The review passed. " at t=350, final response including "Shall I open it?"
at t=1050. Both versions preserve order; the new version begins preparing the
second sentence 700 ms sooner. Actual audio latency depends on model speed.
The mock timing test also checks a 930 ms scheduled turn, late/unknown
timing, genuine underruns, interruption cancellation, and owner-verification
gating. The 930 ms is an arranged test fixture, not a device benchmark.

Regression run: 50 tests passed, 0 failed, across release, app network,
personality, reserved-adviser, duplex engine and the new voice tests. All six
inline scripts parsed; the Worker bundled using esbuild. The checkout was a
targeted pinned source subset; no complete repository suite, iOS engine,
microphone, speaker, network or deployment test was performed.

## Next acceptance gate (on real devices, only after authorized preview)

Run 50 warm ordinary turns on each iPhone, plus cold starts, interruptions
and a slow-generation scenario. Report p50/p95 speech-end-to-first actual
audible speech from an external instrumented recording or loopback, and
p50/p95 in-app scheduled timing separately. Count audible dropout occurrences
and inter-buffer scheduling gaps; check content, voice identity, echo,
speaker verification, and appropriate pauses. Target p50 at or below
1,000 ms and no unintended gaps in the test sample. A slow model, cold boot,
OS suspension, network latency or output-route interruption can still miss
this target. Do not silently switch voice provider or speak empty filler to
meet a benchmark. Keep the research branch isolated until the owner approves
a live release.
