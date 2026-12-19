# Alfred Voice — independent lab

This is an isolated experimental engine. It does not modify Alfred's Worker,
existing voice server, microphone, memory, or production routing. It never falls
back to ElevenLabs, a cloud TTS endpoint, or another voice when local synthesis fails.
Do not merge a production integration until Kiano has listened to and approved
actual generated samples. An identical speaker match is not guaranteed.

## What runs where

- Dataset preparation, audio validation, review manifests and protocol tests: Python
  standard library only, no GPU or external speech API.
- Speech generation: pinned CosyVoice3 source and local model weights, with its
  official Python dependencies. CPU experimentation may be possible but has not
  been benchmarked; use an NVIDIA CUDA GPU for meaningful comparison/latency work.
- Optional fine-tuning: CUDA GPU, reviewed transcripts, upstream dependencies,
  and sufficient GPU memory. It is experimental; five minutes is a very small
  dataset. Try zero-shot before training anything.
- The local API requires an owner-controlled random authentication secret, not a
  paid provider token. It listens only on 127.0.0.1. No external endpoint is
  configured or deployed.

## 1. Private dataset intake

Run from this directory. Store audio, checkpoints and generated samples **outside
any Git worktree**. Use only reference recordings you are authorized to use. A
private directory under your home directory is suitable; never add those files
to the public Alfred repository.

```sh
python -m alfred_voice doctor
python -m unittest discover -s alfred_voice/tests -v
python -m alfred_voice prepare --input "$HOME/alfred-private/alfred_voice_samples.zip" --out "$HOME/alfred-private/dataset"
```

The input can also be a directory with reference_1.wav, reference_2.wav and
reference_3.wav. The originals are copied without alteration; every frame is
preserved in energy-based candidate clips. Inspect manifest.json and listen to
the clips. Update review.csv: set approved=yes only for clear, complete
single-speaker speech. For zero-shot and training, transcribe each approved clip
exactly. Unapproved clips are excluded; blank transcripts are **not** fabricated.
The third original is held out from training for validation.

## 2. Install the pinned public model on an owner-controlled machine

Use the official upstream installation instructions for your OS and a compatible
Python 3.10 environment (Linux/CUDA is the initial target). Source:

- https://github.com/QwenAudio/CosyVoice
- https://huggingface.co/FunAudioLLM/Fun-CosyVoice3-0.5B-2512

Both the project and the chosen model advertise Apache-2.0 licensing. That
license does not grant rights to third-party voice recordings or identities.

```sh
git clone --recursive https://github.com/QwenAudio/CosyVoice.git "$HOME/alfred-private/CosyVoice"
git -C "$HOME/alfred-private/CosyVoice" checkout 06becc8476ae40d1cb9afe8143e7311e650a301c
git -C "$HOME/alfred-private/CosyVoice" submodule update --init --recursive
python -m pip install -r "$HOME/alfred-private/CosyVoice/requirements.txt"
python -m pip install huggingface_hub
python -m alfred_voice download --out "$HOME/alfred-private/weights"
python -m alfred_voice doctor --cosyvoice "$HOME/alfred-private/CosyVoice" --weights "$HOME/alfred-private/weights"
```

The downloader explicitly requests revision
9ad0052f82665b77d7dc3f0e9b76d86389cc7ed8 of the public weights. It sends no private
recording or text to the model repository. Inference requires local assets and
uses offline model-loading settings. Never download untrusted replacement weights.

## 3. Generate genuine comparison samples

Choose IDs from the reviewed dataset. Use reference-only inference first if you
have listened to the clips but haven't transcribed them; for best comparison,
try the zero-shot mode after exact transcript review. Multiple reference IDs
produce the same three sentences for a blind side-by-side evaluation.

```sh
python -m alfred_voice compare \
  --dataset "$HOME/alfred-private/dataset" \
  --cosyvoice "$HOME/alfred-private/CosyVoice" \
  --weights "$HOME/alfred-private/weights" \
  --reference reference_1_001 \
  --reference reference_2_001 \
  --mode reference-only \
  --out "$HOME/alfred-private/listening-test"
```

Replace the sample IDs with clips you approved. The output contains genuine WAVs
only if the local model runs successfully, ratings.csv and a separate private
answer key with latency and reference mapping. Rank speaker likeness, accent,
naturalness and intelligibility before looking at the key. Add --stream to
measure chunked generation, or --fp16 on supported CUDA hardware. No samples are
included in this repository.

## 4. Optional local-only API

Use one reviewed reference, select zero-shot or reference-only mode, and set
ALFRED_LAB_SECRET in the host process environment (generate a long, random secret
privately; do not commit it). Launch:

```sh
python -m alfred_voice serve \
  --dataset "$HOME/alfred-private/dataset" \
  --cosyvoice "$HOME/alfred-private/CosyVoice" \
  --weights "$HOME/alfred-private/weights" \
  --reference reference_1_001 --mode reference-only
```

Authenticated GET /health; POST /speech accepts JSON {"text":"..."} and returns
mono WAV. POST /speech/stream returns chunked signed 16-bit little-endian PCM
with sample rate and channel headers. Supply a bearer secret only from the
trusted local caller. The server rejects missing/incorrect credentials, oversized
requests, control tokens and client-supplied reference paths; it serializes
generation, does not log requests, and closes a stream on disconnect. Upstream
model cancellation latency and streaming quality need real-device testing.
Never expose this lab server directly to the internet. A future integration
must establish an owner-approved private/mTLS connection and pass device tests.

## 5. Optional experimental fine-tuning (not required for reference cloning)

```sh
python -m alfred_voice export-training --dataset "$HOME/alfred-private/dataset" --out "$HOME/alfred-private/training-inputs"
python -m alfred_voice train \
  --dataset "$HOME/alfred-private/dataset" \
  --cosyvoice "$HOME/alfred-private/CosyVoice" \
  --weights "$HOME/alfred-private/weights" \
  --epochs 1 --out "$HOME/alfred-private/experiment-01"
```

The training launcher constructs Parquet input on the private GPU host and invokes
the pinned upstream LLM recipe on one GPU. It requires nonempty reviewed train
and validation sets, and caps the experiment at 1-5 epochs. It does not overwrite
base weights or automatically select or promote any checkpoint. Review metrics,
checkpoints and samples in a separate experimental weight directory first.
Actual GPU training and compatibility with the installed driver remain untested.

## Verification scope

The standard-library tests exercise real PCM input validation, source-level
splits, transcript gating, private output, tamper detection, authentication and
request validation, WAV and raw streaming wire formats, and fail-closed behavior.
The API test backend is a synthetic protocol fixture, never delivered as
cloned speech. A passing unit test is not a successful neural inference test.
The public model, PyTorch/CUDA and exact voice fidelity must be validated on a
suitable model host before this lab can replace live Alfred.
