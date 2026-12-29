# Alfred

Published web app at [Alfred](https://alfred.kianookinaga.workers.dev).

Alfred is a Cloudflare Worker with a browser voice interface, authenticated APIs, KV memory, and Durable Objects. Gemini features require configured credentials and available quota. The original Pocket Voice engine produces spoken replies on-device.

Required deployed secret names for authenticated chat are `DIAGNOSTIC_KEY` and `GEMINI_API_KEY`. The unused legacy voice API has an optional `ELEVENLABS_API_KEY`; the Alfred app no longer calls that API. Optional biometric speaker verification requires `ALFRED_SPEAKER_URL` (an HTTPS URL for the owner-controlled speaker service) and `ALFRED_SPEAKER_TOKEN` (at least 32 characters). `TAVILY_API_KEY` is optional for the research integration that uses it.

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

The current engineering status matrix records validation evidence and open release gates. The latest check used Node.js 24.24.0: `npm ci`, 327 passing Node tests, and a Wrangler dry run with source/asset checks. Physical iPhone audio, Bluetooth, performance, and authenticated production flows still require device testing.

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

During an active voice session, say `Alfred, focus mode` to require Alfred's name at the start of each request, or `Alfred, normal conversation` to restore ordinary listening. The mode resets when the session stops. The client screens likely playback echoes and ignores unaddressed recognized speech before sending a chat or tool request. This is an opt-in command gate, not biometric speaker verification, acoustic separation, or a security boundary. Other speakers can still say the name.

Quick mode uses Moonshine Tiny English on device. It warms up on local silence before signalling readiness. Existing model choices are preserved. Quick mode starts loading Whisper Tiny English after twelve seconds without decoding or immediately on demand to recheck selected ambiguous phrases, controls and action requests on the original local samples. This adds a model download and requires extra memory. Disagreements outside narrowly defined cases prompt repetition. This heuristic does not replace authorization or guarantee transcription accuracy. If Moonshine cannot load or run, the worker retries locally with Whisper Tiny English. Audio is never sent to ElevenLabs for transcription. When biometric verification is configured, an enrolled owner voice is required and utterance audio is sent to the owner-controlled speaker service before local transcription. Rejected or unavailable verification fails closed; this ordering adds the speaker-service round trip to recognition latency. When no speaker service is configured and no prior enrollment is recorded, authenticated microphone access uses local transcription without biometric identity guarantees. Speaker matching is not liveness detection and does not guarantee resistance to replay or voice-clone attacks. The first model load requires downloading the inference runtime and model; offline availability depends on the browser's cache. Pocket Voice is the sole spoken-reply provider in the Alfred app. Crowded-room isolation, latency and iPhone behavior still require physical-device testing.

### Metacognitive core research (review branch)

See [the integration experiment](research/sapience/METACOGNITION-CORE.md)
for the bounded correction-feedback loop, independent diagnostic predictions,
evaluation results and release gates. After a reviewed release and recorded
scheduled cycle, ask Alfred, “What have you learned from your mistakes?”
for a grounded learning report. This changes no voice provider and adds no
model calls or external actions.

## Original Pocket Voice restoration (default local speech)

The original Build 52 Pocket Voice studio and the same existing
English 2026-04 Pocket TTS ONNX model gateway are retained. No new foundation
model, weights, or unrelated speaker preset is introduced. The original
`pocket-voice-db` IndexedDB store is read-only during recovery. On the **same
iPhone, same Alfred website origin and same Safari/Home Screen storage context**
where the original voice was saved, Alfred will select the original local model
automatically. A previously selected saved profile or one unambiguous saved
Alfred profile is preferred. If it is absent, the existing bundled original
recording is used and identified as that source. Open Alfred **Settings →
Restore and listen to original voice** to verify the result. Other
saved voices are not selected automatically. Only use authorized recordings.

The test speaks a new sentence using the local model. After the entire test
plays, **Confirm this original voice** binds approval to the reference's SHA-256
fingerprint on this device. Approval does not change other devices, and an
inference error, missing approved profile, or changed fingerprint never triggers
a fallback voice. The local engine is the sole spoken-reply provider, including before
listening confirmation. **Reset voice confirmation** clears only the
confirmation fingerprint; it does not erase voice profiles or re-enable
ElevenLabs. An unconfirmed recording must not be described as a verified match. Clearing browser storage may remove
the saved profile and approval. No recording or biometric voice embedding is
modified, copied to a server, or committed by this feature.

Speed improvements: a custom-only model load skips the unrelated built-in voice
bank; the selected conditioning state is kept warm; the first PCM chunk is
scheduled immediately, and subsequent decode batches adapt to estimated audio
buffering. The worker runs off the UI thread when supported. The existing iOS
main-thread runtime can be retried once if native worker startup fails, using
the same original voice, not an alternative speaker or cloud service. The
cancellation handshake waits until generation actually stops before another
reply starts, while scheduled playback is silenced immediately. Original voice
queue text participates in the existing echo screening and hold/resume logic.

The first model download still requires a network connection and local storage;
warm speech inference runs on device. This only replaces the spoken-reply
provider, not chat intelligence, local transcription,
authentication, or other Alfred functions. The browser's memory and CPU
capacity are important, particularly on the iPhone 13 mini. Actual time to first
audible speech, similarity, natural delivery, playback underruns, Bluetooth and
memory stability must be measured on the owner's iPhone. The listening-test UI
reports first **scheduled** audio after warm model start, not microphone-to-
speaker latency; passing software tests do not establish real neural inference
or voice fidelity. Physical-device voice confirmation is still required.

Targeted tests: `node --test tests/pocket-voice-restore.test.mjs`. They exercise
legacy selection, fingerprint binding, fail-closed behavior, custom-only
initialization, runtime retry, incremental PCM scheduling, adaptive model
batching, cancellation, and local-only default routing using synthetic protocol fixtures.

## License

The original Alfred source code in this repository is licensed under the [Apache License, Version 2.0](LICENSE) (SPDX identifier `Apache-2.0`).

Third-party code, dependencies and model weights retain their respective licenses and notices. This license grant does not cover voice recordings, voice profiles, embedded audio samples, other media or personal data. It grants no rights to anyone’s voice or likeness.

### Parakeet in everyday voice mode

Quick is the default on devices without a saved model choice. To change an existing preference, select Parakeet under Settings → On-device transcription and reopen Alfred.
Use Wi-Fi. The first download is about 662 MB plus runtime files and the existing
second recogniser for ambiguous commands. Cache storage is best effort. The browser
can evict weights, and devices with limited memory may terminate the tab. Select
Quick and reopen to use the smaller model. No microphone sample is included
in model downloads. Existing owner verification and reply handling remain in place.

The browser uses ONNX Runtime Web 1.22.0 (MIT) and the pinned, quantised
[csukuangfj export](https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/tree/c71fb9dd741f3f98f5149db796c59affd29341f3)
of [NVIDIA Parakeet TDT 0.6B v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Weights are verified before use and are not part of this repository.
This port uses greedy TDT decoding with local mel features. The Python lab's
weighted vocabulary, alternate drafts and narrowband filters are separate.
Its accuracy and speed measurements do not establish browser or iPhone results.

Voice settings keep optional greetings and conversation follow-ups off by default. Reopen after changing the preference. Appointment, task and diagnostic notices still wait for a quiet gap. The microphone signal and recogniser state are under Settings. Existing hearing model choices and scheduled push notifications are unchanged.
