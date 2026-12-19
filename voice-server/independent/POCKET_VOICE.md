# Alfred Voice — lightweight CPU restoration

This isolated alternative uses Pocket TTS by Kyutai, not a newly trained
foundation model, CosyVoice3, ElevenLabs, or a paid speech API. The goal is to
reproduce Alfred's existing approved voice, not choose another British preset.
Only use reference recordings you have explicit lawful consent to clone.

## Simplest listening test

Use the official native CPU executable from
https://github.com/kyutai-labs/pocket-tts/releases/tag/v4.0.1 (compatible platform
build). It does not require Python, PyTorch or a GPU. The public model card
https://huggingface.co/kyutai/pocket-tts requires accepting the model's access
conditions; follow the upstream setup for free authenticated model downloads.
That is not a metered speech API. After the model is installed/cached, synthesis
is local. Keep the recording, voice cache and outputs on your own device in a
private folder outside Git. Do not copy them into the public Alfred repository.

Listen to the short original recording first; select a clean, authorized 3–30 s
reference. No transcript or multi-minute fine-tuning dataset is needed for the
first test. In a private folder run the official executable:

```sh
pocket-tts generate --language english_2026-10 --voice ./alfred_reference.wav --text "Good evening, Kiano. I'm here. How may I help you?" --output-path ./alfred_test.wav
```

The model chooses speech from the reference; it is not a guarantee of exact
speaker identity, accent or delivery. Listen to the new WAV against the original
before approving. Model startup and inference on the owner's CPU remain to be
benchmarked; no live Alfred changes are made by this command.

## Optional automatic comparison using our adapter

From the `voice-server/independent` directory, with Python 3.10+ and the native
executable on PATH (or provide `--binary /path/to/pocket-tts`):

```sh
python -m alfred_voice.pocket --doctor
python -m alfred_voice.pocket --approved-reference "$HOME/alfred-private/candidate_1.wav" "$HOME/alfred-private/candidate_2.wav" "$HOME/alfred-private/candidate_3.wav" --out "$HOME/alfred-private/pocket-listening-test"
```

It creates nine blind samples (three identical phrases across each of three
references), a private answer key, and an empty ratings CSV. Use fewer references
if preferred. The comparison is not deterministically seeded at the native model
level. For a single custom line, add `--say "Good evening, Kiano."` and provide a
single reference. Output directories must be new. The wrapper is tested on Linux
and requires a native executable returning 24 kHz mono PCM16 or float32 WAV. The direct
native command above is also available on supported Windows and macOS machines;
this wrapper's file permission handling has not been validated on Windows.

No default voice is substituted after an error. No code modifies production
routing or deploys anything. The adapter tests use a protocol fixture, not a
speech model; the actual Pocket TTS binary and weights are absent from the
restricted development session, so no cloned audio or real inference performance
has been verified. Do not represent test fixtures as Alfred's voice.
