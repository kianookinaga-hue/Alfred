# V50.1 Batcomputer integration recovery

Baseline V50: f5ac3c76ca65c358a97077838d5c6c7b2eca80df.

- The reported exchange contained the Apple transcript “The back computer”. That fell through to conversational inference, which confused a missing isolated desktop heartbeat with limited live access. Exact standalone Batcomputer name/recognition variants and natural access/denial questions now use the authenticated deterministic capability route. They never grant access or execute a mutation.
- The voice-only “Batcomputer status” shortcut now uses the same server conversation route instead of reporting solely the test desktop's local heartbeat. Live service reachability, local desktop launch eligibility, authorization rejection and unsynchronized data remain distinct.
- Existing seven read-only contracts are verified once per deployed test version by the existing security-gated test cron; only contract results/version/time are retained in test KV. No content, credentials, new API, model calls, production writes, or new cron. The production service's access checks are not bypassed.
- Existing local test actions, confirmed inferred writes, privacy, speech/voice/Apple recognition, conversation memory, and V50 latency optimizations remain unchanged. Live desktop launch and production writes remain disabled from test; companion private data without a connector remains unavailable.
