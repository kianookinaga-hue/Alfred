# Alfred

Published web app at [Alfred](https://alfred.kianookinaga.workers.dev).

Alfred is a Cloudflare Worker with a browser voice interface, authenticated APIs, KV memory, and Durable Objects. Gemini and ElevenLabs features require their configured provider credentials and available quota.

Required deployed secret names are `DIAGNOSTIC_KEY`, `GEMINI_API_KEY`, and `ELEVENLABS_API_KEY`. The existing deployment already has these names configured. Presence does not establish that a key is valid or has remaining quota. `TAVILY_API_KEY` is optional for the research integration that uses it.

The root `.assetsignore` explicitly lists browser files. The build copies those files into `.public`. Add new browser assets to that list. Do not include Worker source, tests, dependencies or secret files. Legacy voice studio and inference files remain available.

## Validate a release

Use Node.js 24 and the committed npm lockfile.

```sh
npm ci
npm run build
```

The build checks JavaScript syntax, inline scripts, local imports, referenced browser assets and manifests, runs the tests, and packages the Worker without deploying. GitHub Actions runs the same command for pull requests and main.

## Publish

The existing Cloudflare Workers Builds integration watches `main` and runs `npx wrangler deploy`. A merge to main starts production deployment. Wrangler now runs the release checks through `build.command` before uploading. Dependencies are pinned in `package-lock.json`.

For a deployment from an authenticated local checkout, run

```sh
npm ci
npm run deploy
```

Use the existing Cloudflare account and Worker name. Login through Wrangler if your local machine is not connected. Manage credentials using Cloudflare's secret settings or Wrangler's interactive secret commands. Never commit values or put them in browser code.

A local dry run cannot verify provider quota, live audio, phone permissions, or authenticated production requests. After publishing, confirm the Cloudflare build succeeded, open the app, and test the features you need. Do not interpret a passed build as confirmation that a provider subscription is unlimited.

## Recovery

Cloudflare's Worker deployment history can restore the last known working version. Also revert the faulty Git commit so the next main deployment keeps the correction. Code rollback does not restore KV or Durable Object data.

## Local development

```sh
npm ci
npm run dev
```

Private local values belong in ignored `.dev.vars` files. The release tests use synthetic credentials and in-memory fixtures. They do not transmit production passcodes or call paid AI or speech providers.

## Release verification

The prepared release passed source and asset checks, 17 Node tests, and a Wrangler dry run. The production binding names were inspected without reading secret values. Physical iPhone audio, Bluetooth, and authenticated production flows still require device testing.

This repository publishes a web app. It does not include an Apple App Store or Google Play package.

## Original browser voice code

Legacy voice tooling uses the Kyutai pocket-tts model and KevinAHM pocket-tts-onnx exports. Original pocket-voice browser code is credited to Hemanth.HM, MIT.

## Response and voice fixes

Ordinary conversation bypasses personal tool selection. Personal commands are routed once and return confirmed execution receipts without an unused second generation. Speech keeps the configured Alfred voice ID and uses Eleven Flash v2.5. The next sentence is prepared during playback, with ordered audio and cancellation of pending requests.

Tests cover interrupted speech, provider errors, truncated stream framing, and microphone stop/restart in a browser with synthetic audio. Provider response time and physical iPhone playback were not measured.

## Alfred-owned executive core (development branch)

The authenticated chat endpoints recognize these exact commands without Gemini or Workers AI:

- Prioritize my tasks
- Plan my day / Give me my daily briefing
- Remember fact project: Alfred
- Correct fact project: Batcomputer
- Recall fact project
- Search my saved facts for Alfred
- Forget fact project
- Check your brain

Planning reads existing organizer deadlines in Honolulu time and flags appointments with identical start times (not duration-based conflicts). It does not reschedule or execute tasks. Explicit facts are stored separately in KV under labeled keys. Search covers at most 50 entries and reports truncation; exact label lookup is not limited to those entries. Corrections replace a labeled entry, not model weights. Removing an explicit fact does not erase earlier chat history. KV is eventually consistent.

### Offline desktop text console

Requires Node.js 22+ and, for general conversation, a local Ollama installation with a downloaded model. Choose a model that fits the computer's RAM and verify the model's license. Disable Ollama cloud features (OLLAMA_NO_CLOUD=1) in the Ollama server environment before starting the server. Set ALFRED_LOCAL_MODEL to the name of an installed local model in the console environment.

Run from this repository:

```sh
node scripts/alfred-local.mjs
```

Optionally import a user-provided organizer JSON array:

```sh
node scripts/alfred-local.mjs --import-organizer organizer.json
```

The console is text-only, uses loopback HTTP exclusively for language inference, and never falls back to cloud models. Its decision commands work without a model. It stores explicit facts and the imported organizer separately in ~/.alfred-local/memory.json (local file permissions where supported, not encrypted). Model conversation history is in RAM for the session. Run one instance at a time. No automatic cloud sync, mobile offline mode, speech, model download, or server deployment is included. For private data, verify the local Ollama server is configured with cloud functionality disabled before use. The live hosted application remains unchanged until a reviewed release.

### Dedicated inference for the hosted Alfred application

On a computer you control, install Ollama, disable its cloud features, and download an appropriate local model. Set ALFRED_LOCAL_MODEL to that installed model and ALFRED_INFERENCE_TOKEN to a randomly generated secret of at least 32 characters. Start the gateway:

```sh
node scripts/alfred-inference-server.mjs
```

It binds only to 127.0.0.1:8788, authenticates every request, accepts only the configured model, and processes one inference request at a time. Place an authenticated TLS reverse proxy or tunnel in front of this gateway, not the raw Ollama port. Verify the gateway is not publicly accessible without authentication. Keep the token private; do not commit it. Configure the Worker with these server-side values:

- ALFRED_INFERENCE_MODE=dedicated
- ALFRED_INFERENCE_URL=https://YOUR-OWN-HOST/api/chat
- ALFRED_INFERENCE_MODEL (same as ALFRED_LOCAL_MODEL)
- ALFRED_INFERENCE_TOKEN (Worker secret, same as gateway)

The default provider configuration remains unchanged until dedicated mode is explicitly selected. Dedicated mode uses the configured server for ordinary conversation and scheduled model reflection, without automatically switching to another provider if it fails. It sends conversation context to your configured server over HTTPS. Replies use the existing stream format but are delivered after full inference, not token-by-token. The gateway caps output through the local console adapter. Existing public web research, Gemini Live, transcription, voice, and certain tool-selection routes retain their own provider requirements. This is not a global offline or privacy mode. Do not enable dedicated mode until the local model, TLS endpoint and authentication have been tested. Keep the current provider mode for rollback.

The dedicated endpoint, gateway and configuration are implemented, but provisioning the host, downloading model weights, configuring secrets and performing live inference are separate owner-controlled steps. No model has been trained or installed by this release.

## Planned natural voice and noisy-room upgrade

Status: first transcript-level barge-in upgrade implemented on the development branch; full workflow and real-device verification outstanding. The existing microphone echo cancellation and noise suppression stay enabled. During playback or its immediate echo tail, use a directed interruption such as `Alfred, read my notes`, `Wait, make a note: charge the Batphone`, or `Actually, tell me the time`. Bare acknowledgements and unrelated speech are ignored during that interval; matching spoken text is screened as likely echo. `Hold on Alfred` pauses and `Continue Alfred` resumes queued text. New directed requests replace held speech. The policy is a text heuristic, not speaker verification, and cannot identify the owner or reliably distinguish overlapping voices. It waits for a finalized transcript, so sub-250 ms barge-in is not established. No raw audio or biometric templates are added by this change.

Preserve Alfred's existing personality, voice, UI, memory, provider configuration, authorization, and Batcomputer tools.

- Implement natural barge-in during playback, cancelling superseded generation and queued audio while preserving conversation context. Distinguish echo and brief acknowledgements from genuine interruptions.
- Retain echo cancellation and noise suppression; evaluate target-speaker separation and stronger background filtering.
- Add opt-in owner voice enrollment and speaker verification with protected biometric templates, deletion and re-enrollment. Avoid storing raw enrollment audio by default. Never enroll bystanders. Do not treat voice verification as sufficient authorization for sensitive actions.
- In noisy rooms, prioritize verified owner speech; ask for repetition when confidence is low. Do not promise perfect isolation.
- Measure end-of-turn to first audible reply and interruption-to-silence latency, false accepts, missed owner speech and echo-triggered interrupts on both phones and the Batcomputer, including Bluetooth and overlapping speech. Target 1–2 seconds to first audio and under 250 ms from reliable interruption detection to silence; these are targets, not measured results.
- Keep changes on a review branch until automated and physical-device tests are complete; do not silently change providers or deploy.

### Optional voice focus mode

During an active voice session, say `Alfred, focus mode` to require Alfred's name at the start of each request, or `Alfred, normal conversation` to restore ordinary listening. The mode resets when the session stops. The client screens likely playback echoes and ignores unaddressed final transcripts before sending a chat or tool request. This is an opt-in command gate, not biometric speaker verification, acoustic separation, or a security boundary. Other speakers can still say the name. The microphone continues transmitting audio to the configured live transcription service while the session is active; stop the microphone for privacy. No new biometric data, raw audio retention, provider, or interface is added. Real crowded-room and iPhone tests remain outstanding.

### Natural voice responsiveness validation

The voice responsiveness review preserves the existing ElevenLabs voice, PCM format, generation settings, buffer thresholds and owner verification. A canceled conversation request can be replaced immediately without saving its stale response to the local history. Verified speech carries its capture-time playback context through the verification queue to screen delayed echoes.

During a voice session, say **"Alfred, voice diagnostics"** to hear device-local median timings. The read-only browser function `window.alfredVoiceDiagnostics()` also reports a p95 and sample count. These measurements are in-memory only (last 30 sampled replies per page) and contain no transcripts or audio. They measure transcript acceptance to first scheduled PCM buffer, and where available, detected end of speech to accepted verified transcript. They do not measure actual audible sound, microphone endpoint detection delay or Bluetooth output latency.

Before production promotion, compare the existing and review builds using the same network, volume and device settings. On each of the iPhone 13 mini and iPhone 17 Pro, try at least 20 ordinary turns, 10 interruptions/corrections, a pause/resume, a short follow-up and noisy-room owner verification. Compare median/p95 first-audio timing, wrong responses, missed interruptions, audible glitches, and whether the owner prefers the conversation flow. Target first audible responses within 1–2 seconds and prompt silence after a reliably recognized interruption; verify these on real devices, not from the local scheduled-buffer timing alone. A better result than another voice assistant requires a fair side-by-side test. Never disable owner recognition to improve benchmark speed.
