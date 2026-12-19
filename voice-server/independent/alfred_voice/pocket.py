"""CPU-only Alfred listening test using the official Pocket TTS executable.

The executable/weights are not bundled. This is an adapter, not a trained model.
No default speaker, cloud speech request, nor production route is supplied.
"""
from __future__ import annotations

import argparse
import array
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import struct
import sys
import tempfile
import wave

from .dataset import outside_git, pcm_from_wav, private_dir, private_write
from .engine import MAX_PCM_BYTES, Reference, comparison, validate_text, wav_from_pcm

LANGUAGE = "english_2026-10"


def reviewed_reference(path: Path) -> Reference:
    path = outside_git(path)
    if not path.is_file() or not 44 < path.stat().st_size <= 24_000 * 2 * 30 + 4096:
        raise ValueError("Choose a reviewed short WAV file outside Git")
    samples = pcm_from_wav(path.read_bytes())
    seconds = len(samples) / 24_000
    if not 3 <= seconds <= 30 or not any(samples):
        raise ValueError("Choose a non-silent 3-30 second reference recording")
    return Reference(path)


def decode_generated(path: Path) -> bytes:
    # Native/Python CLI releases may emit PCM16 or float32 WAV. Normalize the
    # container to PCM16 without changing sample rate or pitch.
    if not path.is_file() or not 44 < path.stat().st_size <= 2 * MAX_PCM_BYTES + 4096:
        raise RuntimeError("Missing or oversized generated WAV")
    wav = path.read_bytes()
    if wav[:4] != b"RIFF" or wav[8:12] != b"WAVE" or struct.unpack_from("<I", wav, 4)[0] + 8 != len(wav):
        raise RuntimeError("Invalid generated WAV container")
    pos = 12
    fmt = data = None
    while pos + 8 <= len(wav):
        key, count = struct.unpack_from("<4sI", wav, pos)
        start = pos + 8
        end = start + count
        pos = end + count % 2
        if pos > len(wav):
            raise RuntimeError("Truncated generated WAV chunk")
        if key == b"fmt ":
            if fmt is not None or count < 16:
                raise RuntimeError("Invalid WAV format chunk")
            fmt = struct.unpack_from("<HHIIHH", wav, start)
        elif key == b"data":
            if data is not None:
                raise RuntimeError("Multiple WAV data chunks")
            data = wav[start:end]
    if pos != len(wav) or fmt is None or data is None:
        raise RuntimeError("Incomplete generated WAV")
    kind, channels, rate, byte_rate, alignment, bits = fmt
    if channels != 1 or rate != 24000 or (kind, bits) not in ((1, 16), (3, 32)):
        raise RuntimeError("Expected mono 24 kHz PCM16 or float32 audio")
    if alignment != bits // 8 or byte_rate != rate * alignment or len(data) % alignment:
        raise RuntimeError("Invalid WAV sample alignment")
    frames = len(data) // alignment
    if not 1200 <= frames <= MAX_PCM_BYTES // 2:
        raise RuntimeError("Invalid generated audio length")
    if kind == 3:
        pcm = array.array("h")
        for (value,) in struct.iter_unpack("<f", data):
            if not math.isfinite(value):
                raise RuntimeError("Non-finite generated sample")
            pcm.append(round(max(-1.0, min(1.0, value)) * 32767))
        if sys.byteorder != "little":
            pcm.byteswap()
        data = pcm.tobytes()
    if not any(data):
        raise RuntimeError("Silent generated WAV")
    return data


def find_binary(binary: str = "pocket-tts") -> str | None:
    return shutil.which(binary)


class PocketEngine:
    sample_rate = 24000
    device = "cpu"

    def __init__(self, binary: str = "pocket-tts", *, timeout: int = 600):
        resolved = find_binary(binary)
        if not resolved:
            raise RuntimeError("Pocket TTS executable not found; install the official native CPU release first")
        self.binary = str(Path(resolved).resolve())
        self.timeout = timeout

    def chunks(self, text: str, reference: Reference, *, mode: str = "reference-only",
               speed: float = 1.0, stream: bool = False, seed: int | None = None):
        text = validate_text(text)
        if mode != "reference-only" or speed != 1.0 or stream:
            raise ValueError("Pocket listening test supports reference-only, non-streaming, normal speed")
        ref = reviewed_reference(reference.path)
        # Private scratch, a copied reference and no user-controlled output path or
        # remote voice. Native executable handles its own local weight cache.
        with tempfile.TemporaryDirectory(prefix="alfred-pocket-") as folder:
            work = Path(folder)
            source = work / "voice.wav"
            output = work / "generated.wav"
            private_write(source, ref.path.read_bytes())
            cmd = [self.binary, "generate", "--language", LANGUAGE, "--voice", str(source),
                   "--text", text, "--output-path", str(output)]
            # No shell interpolation. Do not print upstream logs or speech text.
            try:
                result = subprocess.run(cmd, cwd=work, stdin=subprocess.DEVNULL,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                        timeout=self.timeout, check=False)
            except subprocess.TimeoutExpired:
                raise RuntimeError("Local model timed out") from None
            if result.returncode:
                raise RuntimeError("Pocket TTS failed. Check model access/download and executable compatibility.")
            yield decode_generated(output)


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="Alfred CPU voice restoration — private listening test")
    p.add_argument("--binary", default="pocket-tts", help="Path to official native Pocket TTS executable")
    p.add_argument("--doctor", action="store_true", help="Check whether the native engine is installed")
    p.add_argument("--approved-reference", type=Path, nargs="+", help="Short WAV(s) reviewed and authorized by the owner")
    p.add_argument("--out", type=Path, help="New private output directory outside Git")
    p.add_argument("--say", help="Generate one custom line from one reference instead of a blind comparison")
    args = p.parse_args(argv)
    if args.doctor:
        print(json.dumps({"engine": "pocket-tts", "binary_found": bool(find_binary(args.binary)),
                          "language": LANGUAGE, "device": "cpu", "neural_inference_verified": False}, indent=2))
        return 0
    if not args.approved_reference or not args.out:
        p.error("Choose --approved-reference and --out; only use recordings you have explicit lawful consent to clone")
    if len(args.approved_reference) > 3 or (args.say is not None and len(args.approved_reference) != 1):
        p.error("Use at most three references for comparison, or one reference with --say")
    refs = [reviewed_reference(path) for path in args.approved_reference]
    if len(set(ref.path for ref in refs)) != len(refs):
        p.error("Reference files must be distinct")
    model = PocketEngine(args.binary)
    if args.say is not None:
        target = private_dir(args.out, new=True)
        pcm = b"".join(model.chunks(args.say, refs[0]))
        private_write(target / "alfred.wav", wav_from_pcm(pcm))
        print("1 generated WAV saved; review it before approving integration.")
    else:
        result = comparison(model, [(f"candidate_{i}", ref) for i, ref in enumerate(refs, 1)],
                            args.out, mode="reference-only")
        print(f"{result['samples']} generated WAVs saved; review them blind before approving integration.")
    return 0


if __name__ == "__main__":
    # Retain a private default; no prompts, sample paths or native logs in errors.
    os.umask(0o077)
    try:
        raise SystemExit(main())
    except (ValueError, RuntimeError, OSError, wave.Error) as exc:
        print(f"Alfred CPU voice test stopped ({type(exc).__name__}). Check --doctor, model access, reference format and private output directory.", file=sys.stderr)
        raise SystemExit(1)
