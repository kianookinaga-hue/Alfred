"""CosyVoice3 adapter. Model assets are local and the engine never substitutes a provider."""
from __future__ import annotations

import importlib.util
import logging
import os
from pathlib import Path
import random
import subprocess
import sys
import time
import wave
from dataclasses import dataclass

from .dataset import PROMPT, outside_git, private_dir, private_write
import io
import json

UPSTREAM_REVISION = "06becc8476ae40d1cb9afe8143e7311e650a301c"
MODEL_ID = "FunAudioLLM/Fun-CosyVoice3-0.5B-2512"
MODEL_REVISION = "9ad0052f82665b77d7dc3f0e9b76d86389cc7ed8"
MODEL_FILES = ("cosyvoice3.yaml", "llm.pt", "flow.pt", "hift.pt",
               "campplus.onnx", "speech_tokenizer_v3.onnx", "CosyVoice-BlankEN/config.json")
PHRASES = (
    "Good evening. Is there anything you need before we get started?",
    "I've finished reviewing the information. There are a few details worth discussing.",
    "Take your time. We'll work through this together, one step at a time.",
)
MAX_CHARS = 1000
MAX_PCM_BYTES = 24000 * 2 * 180


def validate_text(text: str) -> str:
    if not isinstance(text, str):
        raise ValueError("Text must be a string")
    text = text.strip()
    if not text or len(text) > MAX_CHARS or any(ord(c) < 32 and c not in "\n\t" for c in text):
        raise ValueError("Invalid speech text")
    if "<|" in text or "|>" in text:
        raise ValueError("Model control tokens are not allowed")
    return text


def missing_weights(model_dir: Path) -> list[str]:
    missing = []
    for name in MODEL_FILES:
        p = model_dir / name
        # LFS pointer files are not real checkpoints.
        if not p.is_file():
            missing.append(name)
            continue
        with p.open("rb") as f:
            head = f.read(128)
        if not head or head.startswith(b"version https://git-lfs.github.com/spec"):
            missing.append(name)
    return missing


def doctor(cosyvoice: Path | None, weights: Path | None) -> dict:
    return {"python": sys.version.split()[0], "torch_installed": importlib.util.find_spec("torch") is not None,
            "cosyvoice_source_present": bool(cosyvoice and (cosyvoice / "cosyvoice/cli/cosyvoice.py").is_file()),
            "missing_weights": missing_weights(weights) if weights else list(MODEL_FILES),
            "model": MODEL_ID, "model_revision": MODEL_REVISION,
            "real_inference_tested": False}


def download_weights(target: Path) -> None:
    from huggingface_hub import snapshot_download
    target = private_dir(target, new=True)
    # Download only from the explicitly pinned model repository. No reference audio,
    # prompts, or other user data are transmitted by this command.
    snapshot_download(repo_id=MODEL_ID, revision=MODEL_REVISION, local_dir=str(target))
    missing = missing_weights(target)
    if missing:
        raise RuntimeError("Model download incomplete: " + ", ".join(missing))


@dataclass(frozen=True)
class Reference:
    path: Path
    transcript: str = ""


class CosyVoiceEngine:
    sample_rate = 24000

    def __init__(self, source: Path, weights: Path, *, fp16: bool = False):
        source, weights = source.expanduser().resolve(), outside_git(weights)
        missing = missing_weights(weights)
        if missing:
            raise RuntimeError("Missing local model assets: " + ", ".join(missing))
        if not (source / "cosyvoice/cli/cosyvoice.py").is_file():
            raise RuntimeError("CosyVoice source checkout not found")
        revision = subprocess.run(["git", "-C", str(source), "rev-parse", "HEAD"],
                                  capture_output=True, text=True, check=True).stdout.strip()
        if revision != UPSTREAM_REVISION:
            raise RuntimeError("CosyVoice checkout does not match the pinned implementation revision")
        if not (source / "third_party/Matcha-TTS").is_dir():
            raise RuntimeError("Initialize CosyVoice git submodules first")
        os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", TOKENIZERS_PARALLELISM="false")
        # Upstream logs synthesis and prompt text. This dedicated lab process suppresses
        # upstream logging instead of recording private conversations.
        logging.disable(logging.CRITICAL)
        sys.path[:0] = [str(source), str(source / "third_party/Matcha-TTS")]
        import torch
        from cosyvoice.cli.cosyvoice import CosyVoice3
        if fp16 and not torch.cuda.is_available():
            raise RuntimeError("FP16 requires CUDA; disable --fp16 for CPU experimentation")
        self.torch = torch
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.model = CosyVoice3(model_dir=str(weights), fp16=fp16)
        if self.model.sample_rate != self.sample_rate:
            raise RuntimeError("Unexpected CosyVoice3 sample rate")

    def chunks(self, text: str, reference: Reference, *, mode: str = "zero-shot",
               speed: float = 1.0, stream: bool = False, seed: int | None = None):
        text = validate_text(text)
        if not 0.85 <= speed <= 1.15 or (stream and speed != 1.0):
            raise ValueError("Unsupported speed; streaming requires 1.0")
        if seed is not None:
            random.seed(seed)
            self.torch.manual_seed(seed)
        path = str(reference.path)
        if mode == "zero-shot":
            if not reference.transcript or "<|" in reference.transcript or "|>" in reference.transcript:
                raise ValueError("An exact reviewed transcript is required")
            iterator = self.model.inference_zero_shot(text, PROMPT + reference.transcript, path, stream=stream, speed=speed)
        elif mode == "reference-only":
            # Upstream CosyVoice3 cross-lingual inference accepts reference audio without
            # a transcript. This does not guarantee a more faithful voice than zero-shot.
            iterator = self.model.inference_cross_lingual(PROMPT + text, path, stream=stream, speed=speed)
        else:
            raise ValueError("Unsupported inference mode")
        total = 0
        try:
            for item in iterator:
                speech = item["tts_speech"].detach().cpu().float()
                if speech.ndim != 2 or speech.shape[0] != 1:
                    raise RuntimeError("Model returned invalid mono audio")
                if not bool(self.torch.isfinite(speech).all()):
                    raise RuntimeError("Model returned non-finite audio")
                data = (speech.clamp(-1, 1) * 32767).round().numpy().astype("<i2").tobytes()
                if not data:
                    continue
                total += len(data)
                if total > MAX_PCM_BYTES:
                    raise RuntimeError("Generated audio exceeded maximum duration")
                yield data
            if total == 0:
                raise RuntimeError("Model returned no audio")
        finally:
            close = getattr(iterator, "close", None)
            if close:
                close()


def wav_from_pcm(pcm: bytes, sample_rate: int = 24000) -> bytes:
    if not pcm or len(pcm) % 2 or len(pcm) > MAX_PCM_BYTES:
        raise ValueError("Invalid PCM")
    data = io.BytesIO()
    with wave.open(data, "wb") as w:
        w.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
        w.writeframes(pcm)
    return data.getvalue()


def render(engine, text: str, reference: Reference, *, mode: str, speed: float = 1.0,
           seed: int = 1986, stream: bool = False) -> tuple[bytes, dict]:
    start = time.perf_counter()
    chunks, first, size = [], None, 0
    for chunk in engine.chunks(text, reference, mode=mode, speed=speed, stream=stream, seed=seed):
        if not isinstance(chunk, bytes) or len(chunk) % 2:
            raise RuntimeError("Invalid PCM chunk")
        if first is None:
            first = time.perf_counter() - start
        size += len(chunk)
        if size > MAX_PCM_BYTES:
            raise RuntimeError("Audio duration limit exceeded")
        chunks.append(chunk)
    pcm = b"".join(chunks)
    wav = wav_from_pcm(pcm, engine.sample_rate)
    elapsed = time.perf_counter() - start
    seconds = len(pcm) / (engine.sample_rate * 2)
    return wav, {"audio_seconds": round(seconds, 3), "generation_seconds": round(elapsed, 3),
                 "first_chunk_seconds": round(first, 3), "real_time_factor": round(elapsed / seconds, 3)}


def comparison(engine, refs: list[tuple[str, Reference]], target: Path, *, mode: str,
               seed: int = 1986, stream: bool = False) -> dict:
    if not refs or len(refs) > 6:
        raise ValueError("Select one to six human-reviewed references")
    target = private_dir(target, new=True)
    jobs = [(cid, ref, phrase_index, phrase) for cid, ref in refs for phrase_index, phrase in enumerate(PHRASES, 1)]
    random.Random(seed).shuffle(jobs)
    report = []
    for index, (cid, ref, phrase_index, phrase) in enumerate(jobs, 1):
        audio, metrics = render(engine, phrase, ref, mode=mode, seed=seed+phrase_index, stream=stream)
        file = f"sample_{index:02d}.wav"
        private_write(target / file, audio)
        report.append({"file": file, "reference": cid, "phrase": phrase_index, "mode": mode, **metrics})
    private_write(target / "private_answer_key.json", (json.dumps(report, indent=2) + "\n").encode())
    private_write(target / "ratings.csv", ("file,similarity_1_5,naturalness_1_5,clarity_1_5,notes\n" +
                 "".join(f"{row['file']},,,,\n" for row in report)).encode())
    return {"samples": len(report), "device": getattr(engine, "device", "unknown"),
            "measured_samples": report}
