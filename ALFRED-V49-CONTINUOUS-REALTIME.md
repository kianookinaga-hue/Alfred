# V49 Continuous Real-Time Intelligence

Baseline: V48 75ffec646027638725e960091868135f11efc587. Test Worker only.

- Authorized Apple continuous recognition recovers during reasoning/playback instead of waiting for a whole response. A normal end during a reply schedules rearm after 80 ms; audioend without end has a bounded 180 ms drain. Retry limits, opt-in, visibility, speaker checks and echo filtering remain.
- Immediate post-answer follow-ups no longer encounter a blanket 350 ms quiet window. Stale recognition slots and unconfirmed partial commands remain rejected. Existing high-confidence, explicitly ended read-only/acknowledgment fast paths remain; no speculative remote requests or side effects.
- Streaming text splits later clauses at natural boundaries, and exact existing original-voice signature PCM can bypass a cancelled neural generation drain without overlapping the next phrase. Voice reference, model, UI, memory, initiative and workspace permissions are unchanged.
- Reproduce synthetic wall-clock recognizer-rearm benchmark with `node scripts/benchmark-v49.mjs /path/to/v48/native-hearing.js`. This measures actual adapter timers using synthetic browser events, not microphone hardware or first audible audio. Safari may suspend capture, stop recognition during playback, require user permission, or deliver delayed recognition events. 300–500 ms audible response is a goal, not a device-verified guarantee; no extra paid API or production writes.
