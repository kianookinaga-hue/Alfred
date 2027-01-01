# V31.1 — Immediate listening

Baseline V31: d4b252b55f2609e08c0f5bc3ac6d80bde1c6b3f9.

The native Apple route could report listening at SpeechRecognition.onstart, before actual audio capture, and retire continuous recognition until the end of an initiative if Safari ended capture during speech. V31.1 starts the recognizer within the gesture before warming output, gates unsolicited speech on audio capture evidence and a quiet window, and cancels greeting immediately if capture ends. A bounded 180 ms drain on audioend preserves a possible final result; onend or timeout rearms if no user turn intervenes. A clear signature greeting can interrupt initiative without waiting for longer speech; echo rejection, final-only substantive input, and V31 fast endpoint thresholds remain. Owner activity cancels pending greeting, including before the initiative is registered.

Existing Apple opt-in and quiet microphone preference are preserved. Continuous listening during speech requires quiet microphone mode (default on). The opt-out still prevents continuous recognition during playback. No additional provider or paid API; no voice/model change. Browser event fixtures verify behavior, not actual Safari/iPhone hardware. Device testing remains necessary.
