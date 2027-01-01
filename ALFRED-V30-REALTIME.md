# Alfred V30 — Real-time processing
Baseline: V29, commit `3e8f4e608303f815612874e515e362ff2de93bc6`. Target: existing isolated owner-authenticated `alfred-2-test` Worker only.

## Critical path
- Keep Apple recognition and final-only substantive turns unchanged. High-confidence, explicitly ended, exact local acknowledgments retain the existing safe fast path. During speech, warm only the original local neural voice resources when necessary. No interim transcript goes to a remote model, no speculative action occurs.
- Preserve original local voice reference, model and sampling settings; overlap independent decoder and autoregressive work only on the already proven fast path. Decoder state remains serialized; interruption drains outstanding decoder work before reuse.
- Remove redundant standalone persona wording, retaining shared persona and explicit speech ambiguity, correction, safety and factual-source rules. Keep substantive context, history, memory, routing, model selection, token limits and delivery safeguards.
- Native diagnostics now separate context preparation, provider response headers, first visible provider text observed by the server, prompt bytes and existing client stages through scheduled audio. No extra billable inference; existing persistence policy remains.
- Browser asset cache revision advances to 59.

## Reproduce
`npm run check`, `npm test`, `npm run test:smoke`.
Build V29 separately with Wrangler dry-run, then build V30 and run:
```
node scripts/benchmark-v30.mjs /path/to/v29/.release/worker.js
node scripts/benchmark-v30-voice.mjs /path/to/v29/inference-worker.js
```

## Measured local results
15 warmed requests per scenario per version, using actual local Worker runtime with synthetic outbound responses. 30 provider requests for both builds; outbound request payloads 457,980 -> 388,260 bytes (-15.2%). Social first text median 6.467 -> 5.139 ms; reasoning 7.438 -> 6.248 ms. These small local timings vary with runtime load and do not predict remote model or iPhone latency.

Seven paired trials of actual JS neural scheduling with simulated asynchronous model sessions: median total scheduling 141.97 -> 92.85 ms; first PCM 14.89 -> 15.17 ms (no first-PCM improvement in this fixture); exact frame order preserved. Deterministic endpoint test: stable high-confidence greeting 150 ms after speech end; substantive final 400 ms after speech end with a final event injected at 400 ms. This does not measure Apple service latency.

Actual live Apple speech, model provider and original neural synthesis timings require the owner's device and authenticated conversation; use the existing native diagnostic panel's fields during real turns. No target of one-second end-to-end response is claimed. Real model output quality and audio waveform equivalence were not measured; regression tests and unchanged model/voice settings provide structural protection, not a listening test.
