# Local hearing recovery and short-utterance confidence

Based on production-tested commit b038585bb4983b06102838eddd826ff69017e763.
Reported problem on iPhone 17 Pro: a short assistant-directed greeting was
recognized as a much longer unrelated sentence. The owner elected to retain
the fastest local model rather than increase model size for every turn.

Moonshine Tiny remains the Quick default. Its published research reports
efficient short-utterance transcription compared with Whisper Tiny English:
https://arxiv.org/abs/2410.15608 . This does not establish word error rate for
this specific iPhone, microphone, quantized runtime, or owner voice.

## Changes

- For up to 1,400 ms of detected voiced span, flag outputs of at least five
  words that imply more than six words per second. This is a conservative
  trigger for a second acoustic decode, not an assumed ground-truth transcript.
- If the existing independent local Whisper decoder recognizes an exact,
  non-actionable greeting, permit that greeting after a short/implausible
  first result. If the decoders disagree on an arbitrary instruction, reject
  it; never replace a stranger's words, numbers, or instructions with guesses.
  The same safe greeting rule covers an empty fast transcript. Consistent
  ordinary short responses still use Quick without a second pass.
- Recover terminated or unavailable recognizer workers with bounded local
  model fallback, preserve the selected fast path when it succeeds, report
  actual active model quality and recovery state, and make explicit close
  terminal. No audio or partial transcript is forwarded to an API.
- Distinguish no recognizable words from owner mismatch, without exposing
  rejected speech or bypassing verification. The owner gate and echo
  filtering remain unchanged.

## Tests

`node --test tests/hearing-recovery.test.mjs` (8/8 synthetic tests).
A 600 ms voiced-span fixture with padding and a supplied implausible
eight-word decoder output triggers the independent check; a normal two-word
greeting or a three-second span does not. If the second decoder independently
returns the exact greeting it is accepted; unrelated instructions and
disagreement are rejected. Tests also cover startup fallback, crash recovery,
explicit close, blank speech, owner verification and accurate model status.
The fixture mocks recognition output; it is not a neural transcription
benchmark, and no user recording was stored, processed or uploaded.

The 110 tests available in the pinned local source subset passed; complete
production suite and real-device validation remain necessary. A second decode
may add latency on uncertain short utterances. There is no claim of flawless
word recognition or guaranteed one-second acoustic response.
