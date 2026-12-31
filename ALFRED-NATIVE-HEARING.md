# Experimental native hearing test mode

Open https://alfred-2-test.kianookinaga.workers.dev/?native=1 in Safari, sign in, wait for the native capability status, and tap Alfred's existing microphone. No Shortcuts, new tabs, or replacement voice. The original conversation/brain and custom local playback remain in place. The existing manual and hybrid modes remain accessible.

Native Web Speech may use a remote recognizer unless the browser provides an enforced processLocally property and confirms the on-device English language pack via SpeechRecognition.available. This mode checks both and never enables unverified native recognition. If available, tap the mic; if downloadable, tap the language installation button then tap the mic. If unsupported, the status identifies the cause and the mic uses the existing local browser speech model. No new paid API is used for speech recognition. Normal intelligence and tools still use the existing app services; this is not a fully offline brain. Existing authorized speaker identity verification is never silently bypassed; native mode falls back to the original hearing if speaker verification is configured or enrolled.

Native recognition routes final or stable interim transcripts through the existing conversation attention/echo guard. It stops during answers and attempts to resume after response playback; stale events, permission failures, and repeated empty sessions are bounded. This experimental path includes opt-in foreground initiative and experimental playback-only barge-in; neither is verified on a physical device. Native Safari/PWA support, actual microphone latency and multi-turn restart require physical iPhone testing. Siri/dictation settings may affect availability. The ordinary app remains the supported fallback. The iPhone might not expose processLocally; do not describe fallback mode as native Apple transcription.

Device test: first check the displayed capability in a Safari tab and then the installed Home Screen app; try "Hey Alfred" and two normal follow-up requests. Confirm the screen stays the same, compare the recognized words, and note whether the native or local browser path is labeled. If native mode stalls, tap the microphone again or open the original hearing link. Actual network-free recognition requires a separate device test (the existing cloud conversation path is not offline).

## Native mode phase 2

Open the collapsed Native hearing diagnostics to see browser capability, local-only status, recognition path, active state, commit reason and estimated end-of-speech-to-scheduled-audio latency. If speech-end is not exposed, the last changed interim timestamp is used as a proxy. No transcript or raw audio is stored in the debug panel. Interim text commits once after 750 ms unchanged (or sooner on a final result); a slow/paused utterance can still need more time, to be measured on-device. Stale callbacks are invalidated before routing.

The existing original voice player schedules subsequent buffers on an AudioContext timeline. A native-mode playback-only microphone analyser attempts calibrated interruption, but Safari may reject concurrent audio sessions and loud speaker bleed may trigger false interrupts. When unavailable, playback continues; no audio leaves the mic analyser. The social-voice setting enables foreground greeting and saved-event initiative only, gated by an empty interim and idle hearing. An interrupted utterance may need to be repeated after the recognizer rearms. Model routing is injectable through submitVoiceTurn's conversation transport; the existing authenticated brain remains the default. No new paid provider or background microphone is added.


## Native hearing phase 3: patience without lag

When the recognizer explicitly reports that speech is in progress, the soft commit waits for speech-end, a final result, or recognition end to avoid submitting a clipped sentence during a mid-sentence pause. The 750 ms stable-text debounce still applies if there is no speech-start event. Speech-end resets the debounce to allow late transcript revisions; explicit final results still commit immediately. A device that reports speech-start but no speech-end may rely on final results instead.

A normal quiet listening cycle (at least three seconds open, no active speech or pending text) now restarts without consuming the rapid-failure budget. Three rapid empty cycles still stop the session, and permission failures remain fail-closed. Proactive playback waits at least 1.2 seconds after recognition starts or speech activity ends, with echo rejection preserving the active-speech lock. These changes are native-route only; device behavior still needs iPhone testing.


## Fallback diagnostic comparison

On browsers where the local native recognition capability is unavailable, the diagnostic panel now reports the requested and actual local decoder, its load state, live microphone signal and fallback lifecycle. Last recognition time measures the queue/verification/decoding/routing interval from capture submission, not end-of-speech to audible reply. It also reports whether the transcript was accepted by the existing turn router. No audio or transcript is stored by these diagnostics. To compare models, choose Quick (Moonshine Tiny English) and Accuracy (Whisper Base English) under Settings, restart the microphone after each change, and repeat the same phrases. The default and saved preference are unchanged.


## V10: opt-in Apple system speech

Open https://alfred-2-test.kianookinaga.workers.dev/?native=1&apple=1 directly in Safari on iPhone. Unlike the strict local native route, this mode uses the browser's prefixed Web Speech recognition interface without requiring the newer processLocally and available APIs. Safari uses the Apple speech service, and audio may be processed remotely; this mode does not promise offline speech. The checkbox is unchecked on each page load, consent stays in memory for that page, and revoking consent stops microphone and playback. The microphone still requires a gesture, device permission, and the existing owner-authentication and speaker-verification gates. Enrolled speaker verification is not bypassed. Unsupported capability selects the former local browser engine, and recognition faults stop rather than silently changing privacy policy. Use the original browser hearing or verified-local-native link to return to a local-only recognizer.

Both native variants share the same bounded recognition controller, 750 ms safe interim debounce, playback restart, interruption monitor, and quiet-time proactive speech gate. Original voice playback, app UI and conversation endpoint are unchanged. No paid API has been added. The diagnostic path "apple-system" and processLocally "not-enforced" explicitly distinguish this mode from verified local mode, without recording audio/transcripts in diagnostics. Tests use a simulated prefixed recognizer; real iOS recognition accuracy, permission prompts, offline operation, restart and barge-in require a physical phone. The full app still suspends its session when the network is lost.

## V11: louder Apple playback and optional quiet microphone

Apple-mode playback applies up to 1.8× gain (about +5 dB before the limiter) after the original voice EQ, with a dynamics compressor to control peaks. The voice model, reference and original default playback remain unchanged. iOS separately controls hardware output route and volume.

The optional quiet microphone checkbox keeps a continuous Apple recognition session open during replies, reducing app-triggered stop/start cues. It is off by default and has a separate notice that Apple may receive surroundings and playback audio. The mode change stops a running session and requires a fresh microphone tap. Quiet mode only accepts finalized new results (not the unstable interim debounce), drops cumulative playback-era results, ignores late results for 350 ms after playback, and uses an explicit "Alfred, stop" interruption instead of opening another microphone analyser. Recognition restarts if iOS ends the session. The site cannot suppress Apple's system sound or guarantee an uninterrupted continuous session. It may need slightly more time to finalize a turn than the default Apple mode.


## V12: natural interruption and consistent app-side gain

Quiet Apple mode no longer loses the final transcript from an interim slot heard during playback. A short stop/wait command or clear finalized non-echo speech can interrupt immediately; a longer non-echo interim must remain stable or extend for at least 120 ms across recognition events. The interrupted slot is retained so its final words can enter the existing turn router once. The active playback text helps reject self-echo. Background speech can still be mistaken for the owner by Apple speech recognition; native owner verification is not bypassed. Nonquiet mode retains the existing calibrated mic analyser.

The original playback signal now uses a fixed 1.8× small-signal gain curve and a memoryless soft peak limiter after voice EQ, replacing the dynamic compressor. It cannot pump due to attack/release timing or a microphone signal. Safari/iOS still owns hardware volume, acoustic processing, and its system cues; the page cannot guarantee that OS-level ducking is absent. The optional Safari automatic audio routing checkbox lets the user compare the browser's chosen route with the default play-and-record route; changes stop the microphone and require an explicit restart. Diagnostics show audio session type/state when available. No provider, voice asset, local-only mode or external API was changed.

## V13: speech personality and natural phrasing

The shared conversation prompt now specifies fatherly warmth without control,
specific encouragement, constructive independent judgment, restrained British wit,
and the sole direct-address title "sir" (used sparingly). Ordinary turns allow a
slightly more varied sampling temperature; technical requests keep their previous
temperature and token budget. Natural punctuation and sentence-length variation
guide the existing voice renderer without adding SSML, voice models, or audio
effects. The renderer normalises clear spoken "Master" vocatives when not quoted;
the model prompt governs other direct-address forms. This is not a guarantee of
perfect model adherence in every context, particularly quotations and research.
Proactive follow-ups retain their V12 scheduling and playback gates, but avoid
closed exchanges and unanswered questions. Saved-event reminders and project
check-ins use more natural wording. The original speech model, voice reference,
playback gain, PCM processing, recognition, V12 interruption and privacy policies
are unchanged. Subjective cadence and warmth still require owner listening tests.

## V14: measured turn-taking and streaming startup

Native diagnostics distinguish a real recognizer speech-end event from a
last-transcript-change or commit estimate. The per-turn record reports recognition
delay, first streamed text, first synthesis start, first decoded PCM and first
scheduled audio relative to commit; no words or recording are included. The audio
time is scheduled, not a measurement at the physical speaker. Native normal mode
uses 350 ms after explicit speech-end for a punctuated question or an exact local
acknowledgment; ordinary incomplete or uncertain speech retains the 750 ms
threshold and active-speech hold. Continuous Apple quiet mode accepts only exact
non-actionable cached greetings/thanks with confidence at least 0.85, explicit
speech-end and 350 ms stable transcript; all open-ended requests wait for final
recognition. The final slot is suppressed after a fast acknowledgment, including
during playback. This deliberately does not execute a partial action. Recognition
confidence or speech-end may be unavailable on iOS; the final-only path then
continues as before. The voice model prewarms at consent when available, in
addition to the existing start-of-session warmup. On the native route a completed streamed sentence
can begin synthesis at the terminal punctuation without waiting for stream
completion; decimal and abbreviation guards remain. All V13 voice assets,
synthesis, buffering, playback gain, and interruption logic remain unchanged.

Deterministic timing scenario: 350 ms endpoint + 200 ms first text + 50 ms
synthesis preparation + 300 ms first PCM + 15 ms scheduling = 915 ms. This is
a simulated clock assertion, not measured phone/provider performance. Real
iPhone audio latency must be measured with the native diagnostics.

## V15: adaptive low-latency native playback

The confirmed endpoint remains 350 ms for ordinary qualified acknowledgments.
Only exact local greeting/thanks acknowledgments with a confidence of at least
0.95, 200 ms of stability before explicit speech-end and no barge-in draft can
use 250 ms. A confidence downgrade reschedules the longer guard. Open-ended
quiet Apple requests remain final-only, and resumed speech cancels the timer.
The native route reuses up to four exact completed synthesized phrases for the
same reference digest (60-second lookup TTL, 16 seconds of PCM total); the
cache is RAM-only and cleared on voice changes or worker failure. The reference,
model, provider and original waveform generation remain unchanged. Existing
warmup and model download cache are retained; audio context resume now overlaps
reference preparation. First-clause synthesis may start at a natural semicolon
boundary for native conversational replies, while later clauses and technical
text keep ordinary sentence grouping. The 320 ms adaptive startup reserve applies
only after at least two very fast PCM chunks; the normal 400 ms threshold and
slow-phrase buffering remain. This lowers waiting time on eligible turns, not
the inference runtime itself. No extra inference calls or paid services.

Timing tests exercise the 250/350 ms endpoint thresholds and adaptive playback
with synthetic chunks. They do not establish actual Apple recognition or
on-device ONNX speed; the device latency diagnostics remain authoritative for
scheduled first audio, subject to hardware output delay.

Local wall-clock comparison (Node, five simultaneous mock recognizer runs per
version, each with confidence 0.98 and 220 ms of pre-end stability): V14 median
349 ms, V15 median 249 ms. This measures the actual timer/callback, not voice
capture or inference. Synthetic PCM, two 160 ms chunks arriving at 40 ms
intervals, schedules V15 first audio at 95 ms from synthesis start vs V14
requiring the third chunk (135 ms). Slow chunks never use the shorter reserve.
The 500–800 ms end-to-end goal remains unverified on hardware.
