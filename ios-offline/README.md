# Alfred Offline — iPhone 17 Pro prototype

Separate native SwiftUI app. Existing Worker and online Alfred are unchanged. Requires iOS 26+, Apple Intelligence enabled with its model downloaded, and an available on-device speech recognizer. No API keys or network requests are used. The voice is Apple's British system voice, not the existing ElevenLabs voice. This is push-to-talk, not always-listening or owner verification. Local history is limited to 40 exchanges, and only the last four are sent to the local model as context. Audio is temporary and removed after transcription. The app does not access the Batcomputer or online memory.

## Build and install
On a Mac with Xcode 26 or newer and XcodeGen installed:
```sh
cd ios-offline
xcodegen generate
open AlfredOffline.xcodeproj
```
In Xcode, select your Apple signing team under Signing & Capabilities, connect the iPhone, enable Developer Mode if prompted, select the physical device, then Run. Use a unique bundle identifier if needed. For TestFlight, enroll in the Apple Developer Program and configure App Store Connect. Do not commit signing credentials.

## Device acceptance checks
1. With Apple Intelligence and English speech recognition prepared, enable airplane mode and disable Wi-Fi.
2. Send a typed question and verify a spoken response.
3. Press Speak, talk, press Finish; verify local transcription and spoken reply.
4. Ask a follow-up, restart the app, and verify prior conversation is shown.
5. Clear memory and restart; verify no saved history.
6. Revoke speech/microphone permissions and verify a clear error without network fallback.
7. Stop voice during playback and confirm it stops.
8. Confirm the native app never affects the existing online Alfred.

The CI build is unsigned; successful compilation does not verify any of these physical-device tests.
