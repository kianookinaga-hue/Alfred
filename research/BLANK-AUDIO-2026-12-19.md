# Blank audio intake regression (2026-12-19 HST)

The owner reported "Heard: [BLANK_AUDIO]". Reproduction uses synthetic
recognizer outputs, not private recordings. In the previous live version
(45308b3ea9284d3bf10980b4c9737770912eaf2a), the local recognizer trimmed
but accepted this non-empty string; the duplex engine accepted any
non-empty string, so an engaged conversation could route the marker as a
real turn and cancel an active reply.

Recognize known non-speech metadata at the adapter and duplex boundaries,
with the same bounded filter for alternate auditory/recording intake.
Marker-only audio never routes, interrupts playback, generates a reply, or
enters conversation history; mixed transcripts retain spoken words.
When idle, the app indicates no clear speech and resumes listening.
Existing speaker verification, audio model, VAD thresholds and output
voice remain unchanged. No new network service or inference pass.

Reproduce with `node --test tests/blank-audio.test.mjs`. Targeted suite:
66 passing, 0 failing. Ten silence/marker fixtures ignored; all eight
real sentence, short-word, numeric and technical fixtures unchanged.
Verify ongoing playback survives a blank result and the next valid
utterance is processed. Full repository CI validates release packaging.
No device audio recording or device recognition measurement was performed:
this fixes the erroneous placeholder turn, not all reasons actual speech
might fail recognition. If meaningful speech still yields empty results,
next measure local microphone levels, permissions and recognizer quality
on explicitly supplied test speech without relaxing owner verification.
