# Alfred 2.0 rebuild

This isolated branch replaces the duplicated conversation path with a single turn engine. It does not replace the original local voice, approved reference, UI design, app icons, authentication, existing Batcomputer bridge or notification storage.

## Operating layers
- **Hearing:** retains the branch's local speech recognition, microphone/VAD, owner verification and echo protection. The complete existing hearing test suite remains in place. Real iPhone acoustic verification is still required.
- **Brain/persona:** `alfred-core.mjs` prepares concise British-style replies, a current Honolulu timestamp, verified stored organizer/desktop context and bounded recent conversation. `brain.js` manages a single provider/stream lifecycle for both app and text endpoints. Existing dedicated inference and Workers AI fallbacks remain. Deep voice-app answers retain the existing 70B fallback; brief greetings use the fast 8B fallback.
- **Memory:** versioned `alfred-profile-v2` merges existing `alfred-unified-facts` and client facts. Old keys and local data are not erased. Both text and voice share history; only completed streams are saved. Explicit memory commands work from either interface. Conservative automatic learning accepts volunteered routine/project/preference statements only. When a Gemini key and execution context are available, an optional background extraction can retain a verbatim non-sensitive statement or decline it; no model-generated facts are accepted. Forget requires an explicit confirmation, preserves history, and blocks re-import of legacy client facts after clearing. KV is eventually consistent; simultaneous multi-device writes are not transactional.
- **Tools:** the existing checked Gemini function-call bridge, literal note dictation, calendar, workspace, public research, reminder and Batcomputer adapters are retained. Both conversation transports share the personal-tool dispatcher. Explicit “log that I need …” becomes a literal shared note. A receipt is reported only after the adapter returns a result.
- **Voice:** complete sentences can enqueue while the text is still streaming. The original local voice and audio queue are preserved, with no new TTS dependency. Partial or cancelled text streams do not record a completed answer. The UI only changes its internal memory/stream logic.
- **Awareness:** current HST, saved upcoming event and due-task count, fresh public snapshot, recent diagnostics and the Batcomputer heartbeat are read in parallel; unknown or stale values are not observations. Existing event-based voice initiative and push reminders remain in service. No promise of acquiring background microphone access when iOS suspends the web app.

## Optional iPhone Shortcuts integration

An authorized Shortcut can POST JSON `{"message":"Set a timer for 5 minutes"}` to `/api/device-action` with the existing owner credentials. It returns `{"recognized":true,"reply":"…","action":{"type":"set_timer","seconds":300}}`. Use a Get Contents of URL action, read the response dictionary, and branch only on its allowlisted `type`.

Supported actions:
- `set_timer`: integer seconds, 1–86400.
- `open_app`: approved symbolic app name; map each name to a fixed local Open App action.
- `run_shortcut`: exact name from the operator-configured comma-separated `ALFRED_SHORTCUTS` variable. Empty list denies shortcut execution.

Never execute arbitrary URLs, commands or app names. Do not put the diagnostic credential in a shared Shortcut or public file. The endpoint does not bypass codeword/session protection, containment or bearer authentication; an enrolled installation requires its valid owner session. The server does not claim that an iPhone executed an action. Configure the actual Shortcut on the device and confirm its execution there. The standard app also returns action payloads for explicit commands; it does not yet invoke native iOS actions automatically.

## Latency configuration and verification

Optionally set `GEMINI_CONVERSATION_MODEL` to a validated stable Flash model available to the owner's project to avoid the initial catalog request. Without the variable, existing automatic model discovery is retained. Short requests get a bounded output budget; supported 2.5 Flash models use a zero thinking budget for those requests. Long/complex replies remain allowed. Streaming cancellation propagates to the provider when supported.

Run `npm run check`, `npm test`, `npm run build` (dry run only), and `npm run test:smoke`. On the device, verify cold and warm startup, ordinary greetings including “Hey Alfred”, correct note dictation, interrupting speech, background noise, memory recall, and first audible response latency. Compare the approved voice recording and UI against production. No device timing or recognition-accuracy target is considered passed until measured on the iPhone 17 Pro. Do not deploy this branch to production without authorization.
