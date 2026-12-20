# Calmer original voice (2026-12-19 HST)

Owner report: emotional delivery sounds strange. Baseline: the deployed
blank-audio fix at ef7d651be9483bb975c2d000ff580f0a963c7ff4. The local
Pocket speech generator sampled every initial latent at temperature 0.70.
The actual local engine already plays native PCM without tempo alteration.

The upstream Pocket TTS generation guide describes temperature as a
generation parameter and higher values for greater expressiveness:
https://github.com/kyutai-labs/pocket-tts/blob/main/docs/CLI%20Commands/generate.md
Its current examples are not an acoustic evaluation of our pinned April
model. We choose a moderate 0.50 for custom voice sampling; non-custom
voices remain 0.70. The Gaussian sampler, dimensions, decode steps,
buffering, playback rate, cached model and original voice PCM/conditioning
are unchanged. There is no new network inference step. This does not
retrain or replace any model. Speech-only preparation removes explicit
performance directions and reduces repeated punctuation, preserving
questions, factual content, code-protected strings and the original
displayed answer. The delivery prompt asks for steady, warm language
instead of exaggerated emotion; safety/permissions remain unchanged.

Reproduce: `node --test tests/calm-voice.test.mjs` plus existing voice
regression tests. The seeded comparison uses exactly the same 16,384
uniform draws for 8,192 latent values. Observed mean-square: legacy
0.68788850095, custom 0.49134892912 (ratio 0.71428571410). This verifies
the intended variance change, not a 28.6% change in perceived emotion.
67 targeted tests passed, including continued streaming, original voice
identity and blank-audio intake. Release CI must pass before rollout.

Limitations: actual naturalness, intelligibility, perceived emotion,
timbre and device latency require listening to generated audio on the
owner's device. Lower temperature can also reduce desirable variation.
The model weights are unchanged and no subjective or acoustic benefit
has been measured. Next: compare a short set of calm, supportive,
questioning and urgent sentences with the previous live version on the
same device; keep or adjust temperature only after listener feedback.
