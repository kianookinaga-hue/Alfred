# Alfred voice-speed preview

This isolated Worker hosts a lightweight microphone and conversation test of the research branch's original Pocket Voice engine. It has its own short-lived browser session, independent access code digest, and Workers AI binding; it does not bind production memory, journals, speaker profiles, notification systems, or secrets.

Source files: `worker.mjs`, `public/index.html`, `public/preview-app.mjs`. Copy the branch's actual speech and hearing sources into the static asset root: `inference-worker.js`, `pocket-voice-core.js`, `voice-capture.js`, `fast-hearing-worker.mjs`, `fast-hearing-core.mjs`, `whisper-trial-worker.js`, `whisper-local.js`, `AlfredMicWorklet.js`, `main-thread-worker-shim.js`, `spoken-text.js`, and the original bundled `alfred-voice.mp3.mp3`. Upload the exact bytes of `sentencepiece.js` as two consecutive binary parts named `sentencepiece-part-0.bin` and `sentencepiece-part-1.bin`; the Worker joins them on authenticated requests. Configure static assets to run the Worker first, with bindings ASSETS, AI, and PREVIEW_DIGEST (SHA-256 of an independent 24-character random URL-safe code). Never store the raw access code in Git or reuse production credentials.

The preview evaluates focus on voice speed, not live memory or tool integration. On-device recognition completes at phrase endpoints rather than true word streaming. The first audio metric begins after original-voice warmup, so it excludes model downloads, conditioning, and chat-model latency. Model-generated audio is measured from scheduling; human evaluation on the actual phone remains required.

Run `node --test worker.test.mjs` for access-control and isolated service tests, and the repo's normal test suite for speech regressions.
