# Alfred 2.0 Hybrid (test Worker only)

This opt-in mode uses iOS native dictation and Apple Intelligence's **On-Device** Use Model action. The original approved Pocket Voice model and signature clips are unchanged. The bridge accepts only short plain text, not actions or URLs. It does not send the reply to Worker APIs, run speech recognition, call a cloud model, use remote TTS, or put the reply into persistent chat history. The existing manual dashboard remains separate, with its original capabilities and provider settings.

## iPhone setup

1. Enable Apple Intelligence and download its on-device model. Enable Dictation in Settings > General > Keyboard. Select English (US) or your usual English dialect.
2. In Safari, sign in to the existing **test** Worker, then visit `https://alfred-2-test.kianookinaga.workers.dev/?hybrid=1`. Tap **Play Alfred / warm voice**. Wait for voice preparation. Keep this tab open. Do not enter the access key in Shortcuts.
3. In Shortcuts, create a shortcut named exactly **Alfred**. Add these actions in order:
   - **Dictate Text** — Language: English (US), Stop Listening: After Pause. Set Variable: Request.
   - **Match Text** in Request: `(?i)^\s*(?:(?:hey\s+)?alfred[, ]+)?(?:stop|dismiss|goodbye|stop listening|end conversation)[.!?\s]*$`
   - **If** Matches has any value → **Stop This Shortcut** → End If.
   - **If** Request does not have any value → **Stop This Shortcut** → End If.
   - **Text** (insert Request as a Magic Variable at the end):
     You are Alfred, Kiano's composed personal assistant. Dry understated British wit, calm and protective, no corporate filler, exclamation marks, emojis or AI disclaimers. Answer in 1–3 short spoken sentences (at most 500 characters). Do not claim to have accessed live information, controlled devices, or saved data unless that actually occurred. Return only the words to speak. User request: [Request]
   - **Use Model** → **On-Device**, input: Text (do not select Cloud or Extension). Disable follow-up if shown. Set Variable: Reply.
   - **If** Reply does not have any value → **Stop This Shortcut** → End If.
   - **URL Encode** → Encode Reply (once, not twice).
   - **URL** → `https://alfred-2-test.kianookinaga.workers.dev/?hybrid=1#alfred-v1=` followed immediately by the URL Encoded Text Magic Variable.
   - **Open URLs** → URL.
4. Run manually first; say “Alfred, say hello.” On the first or newly opened Safari document, tap Play Alfred. The same warm, armed foreground document can auto-play subsequent fragments.
5. Settings > Accessibility > Vocal Shortcuts > Set Up / Add Action > select Alfred shortcut > speak “Alfred” as instructed. If Apple offers a choice of longer phrase, a distinctive wake phrase reduces accidental activation.
6. For the next turn, say Alfred again or tap **Next turn**. Never use a Repeat loop across Safari and Shortcuts: app switching cannot reliably wait for Web Audio. Stop or dismiss ends the native turn before model inference.

## Limits and privacy

The fragment is not transmitted in HTTP requests but may be visible in Shortcuts/Safari history, screenshots, clipboard if copied manually, or device diagnostics. Avoid sensitive details. It is cleared immediately on the authenticated app document. If the login gate opens or a new tab is created, sign in and rerun the turn. The browser does not accept arbitrary callback URLs. The first playback requires explicit audio activation; native iOS may interrupt/suspend audio or unload the tab when backgrounded. A warm model can be evicted; fully offline website loading is not guaranteed and model assets may need downloading. No new paid API or cloud inference is used in this hybrid path; ordinary dashboard mode still has its previous provider features. No background always-on microphone or automatic cross-app callback is claimed. Actual iPhone latency, wake, dictation, voice and callback need device testing.

## Prototype checks

- Sign out; verify hybrid app and bridge asset require owner session.
- Warm the existing voice, send “Right away, sir.” through native Shortcut, confirm original voice and no browser micro­phone prompt.
- Send special punctuation, non-ASCII text, repeat a turn, and dismiss it; verify no replay on reload.
- Try the fixed Next turn button after playback. If iOS prompts or refuses, say the wake phrase again.
- Test airplane mode only after warming assets; if Safari cannot load the page, reconnect. Compare warm/cold latency and note whether a tap was required.
