"""Private, dependency-free intake for authorized mono PCM reference recordings."""
from __future__ import annotations

import array
import csv
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import sys
import wave
import zipfile

SOURCE_NAMES = tuple(f"reference_{i}.wav" for i in range(1, 4))
SAMPLE_RATE = 24000
MAX_SOURCE_BYTES = 32 * 1024 * 1024
PROMPT = "You are a helpful assistant.<|endofprompt|>"
REVIEW_FIELDS = ["clip_id", "approved", "transcript", "notes"]
CLIP_RE = re.compile(r"reference_[123]_[0-9]{3}")


def outside_git(path: Path) -> Path:
    path = path.expanduser().resolve()
    if any((p / ".git").exists() for p in (path, *path.parents)):
        raise ValueError("Private audio, model weights and generated outputs must stay outside git worktrees")
    return path


def private_dir(path: Path, *, new: bool = False) -> Path:
    path = outside_git(path)
    path.mkdir(mode=0o700, parents=True, exist_ok=not new)
    if path.is_symlink() or not path.is_dir():
        raise ValueError("Expected a real private directory")
    path.chmod(0o700)
    return path


def private_write(path: Path, data: bytes) -> None:
    # A fresh output directory and exclusive files avoid overwriting a reviewed dataset.
    with path.open("xb") as f:
        os.fchmod(f.fileno(), 0o600)
        f.write(data)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_source_archive(path: Path) -> dict[str, bytes]:
    sources: dict[str, bytes] = {}
    archive = outside_git(path)
    with zipfile.ZipFile(archive) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            # Never extract an archive entry or trust its path. Accept exactly the three
            # expected filenames, optionally in the original archive's one folder.
            name = info.filename
            if name.startswith("alfred_voice_samples/"):
                name = name.removeprefix("alfred_voice_samples/")
            if name not in SOURCE_NAMES or name in sources:
                raise ValueError("Unexpected or duplicate ZIP entry")
            if info.file_size <= 44 or info.file_size > MAX_SOURCE_BYTES:
                raise ValueError("Invalid reference file size")
            with z.open(info) as f:
                data = f.read(MAX_SOURCE_BYTES + 1)
            if len(data) != info.file_size or len(data) > MAX_SOURCE_BYTES:
                raise ValueError("Reference archive size mismatch")
            sources[name] = data
    if set(sources) != set(SOURCE_NAMES):
        raise ValueError("Expected all three original reference recordings")
    return sources


def read_source_dir(path: Path) -> dict[str, bytes]:
    path = outside_git(path)
    sources = {}
    for name in SOURCE_NAMES:
        p = path / name
        if p.is_symlink() or not p.is_file() or not 44 < p.stat().st_size <= MAX_SOURCE_BYTES:
            raise ValueError(f"Missing or invalid {name}")
        sources[name] = p.read_bytes()
    return sources


def pcm_from_wav(data: bytes) -> array.array:
    with wave.open(io.BytesIO(data), "rb") as w:
        if (w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getcomptype()) != (1, 2, SAMPLE_RATE, "NONE"):
            raise ValueError("Expected 24 kHz, 16-bit, mono PCM WAV")
        frames = w.getnframes()
        if frames < SAMPLE_RATE or frames > SAMPLE_RATE * 300:
            raise ValueError("Reference must be 1-300 seconds")
        raw = w.readframes(frames)
        if len(raw) != frames * 2:
            raise ValueError("Truncated PCM recording")
    samples = array.array("h")
    samples.frombytes(raw)
    if sys.byteorder != "little":
        samples.byteswap()
    return samples


def wav_bytes(samples: array.array) -> bytes:
    buf = io.BytesIO()
    if sys.byteorder != "little":
        samples = samples[:]
        samples.byteswap()
    with wave.open(buf, "wb") as w:
        w.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        w.writeframes(samples.tobytes())
    return buf.getvalue()


def dbfs(value: float) -> float:
    return round(20 * math.log10(max(1e-8, value / 32768)), 2)


def metrics(samples: array.array) -> dict:
    peak = max(abs(v) for v in samples)
    rms = math.sqrt(sum(v * v for v in samples) / len(samples))
    return {
        "seconds": round(len(samples) / SAMPLE_RATE, 5),
        "frames": len(samples),
        "peak_dbfs": dbfs(peak),
        "rms_dbfs": dbfs(rms),
        "clipped_samples": sum(1 for v in samples if v in (-32768, 32767)),
    }


def candidate_boundaries(samples: array.array) -> list[tuple[int, int, bool]]:
    """Partition every source frame once. These are energy-based candidates, not ASR."""
    total = len(samples)
    step = SAMPLE_RATE // 50  # 20 ms RMS buckets
    frame_energy = [sum(v * v for v in samples[i:i+step]) / max(1, len(samples[i:i+step]))
                    for i in range(0, total, step)]
    chunks = []
    start = 0
    while total - start > 12 * SAMPLE_RATE:
        low = start + 4 * SAMPLE_RATE
        high = min(start + 11 * SAMPLE_RATE, total - 3 * SAMPLE_RATE)
        target = start + 8 * SAMPLE_RATE
        # Favor quiet multi-frame intervals with a mild preference for ~8 s.
        candidates = range(math.ceil(low / step), high // step + 1)
        def energy_at(i: int) -> float:
            section = frame_energy[max(0, i-5):min(len(frame_energy), i+5)]
            return math.sqrt(sum(section) / len(section))
        best = min(candidates, key=lambda i: dbfs(energy_at(i)) + 1.25 * abs(i*step-target)/SAMPLE_RATE)
        end = best * step
        quiet = dbfs(energy_at(best)) <= -40
        chunks.append((start, end, quiet))
        start = end
    chunks.append((start, total, True))
    return chunks


def prepare(input_path: Path, output: Path) -> dict:
    sources = read_source_archive(input_path) if input_path.is_file() else read_source_dir(input_path)
    # Decode everything before writing any data.
    decoded = {name: pcm_from_wav(data) for name, data in sources.items()}
    out = private_dir(output, new=True)
    clips_dir = private_dir(out / "clips", new=True)
    src_dir = private_dir(out / "sources", new=True)
    manifest = {"schema": 1, "sample_rate": SAMPLE_RATE, "channels": 1, "sample_width": 2,
                "segmentation": "energy-boundary candidates; human review required",
                "sources": [], "clips": []}
    for name in SOURCE_NAMES:
        data, samples = sources[name], decoded[name]
        private_write(src_dir / name, data)
        manifest["sources"].append({"file": name, "sha256": sha256(data), **metrics(samples)})
        start_quiet = True
        for index, (start, end, boundary_quiet) in enumerate(candidate_boundaries(samples), 1):
            clip_id = f"{Path(name).stem}_{index:03d}"
            part = samples[start:end]
            chunk = wav_bytes(part)
            private_write(clips_dir / (clip_id + ".wav"), chunk)
            manifest["clips"].append({"clip_id": clip_id, "source": name,
                "file": "clips/" + clip_id + ".wav", "start_frame": start, "end_frame": end,
                "start_seconds": round(start / SAMPLE_RATE, 5),
                "end_seconds": round(end / SAMPLE_RATE, 5),
                "split": "validation" if name == SOURCE_NAMES[-1] else "train",
                "boundary_review_needed": not (start_quiet and boundary_quiet),
                "sha256": sha256(chunk), **metrics(part)})
            start_quiet = boundary_quiet
    manifest["total_seconds"] = round(sum(s["seconds"] for s in manifest["sources"]), 5)
    private_write(out / "manifest.json", (json.dumps(manifest, indent=2) + "\n").encode())
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=REVIEW_FIELDS)
    writer.writeheader()
    writer.writerows({"clip_id": c["clip_id"], "approved": "no", "transcript": "", "notes": ""}
                     for c in manifest["clips"])
    private_write(out / "review.csv", buf.getvalue().encode())
    return manifest


def load_manifest(directory: Path) -> tuple[Path, dict]:
    root = outside_git(directory)
    data = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if data.get("schema") != 1 or data.get("sample_rate") != SAMPLE_RATE:
        raise ValueError("Invalid dataset manifest")
    if not isinstance(data.get("clips"), list):
        raise ValueError("Dataset manifest is missing clips")
    ids = [item.get("clip_id") for item in data["clips"]]
    if any(not isinstance(x, str) or not CLIP_RE.fullmatch(x) for x in ids) or len(ids) != len(set(ids)):
        raise ValueError("Invalid or duplicate clip IDs")
    return root, data


def clip_path(root: Path, clip: dict) -> Path:
    cid = clip["clip_id"]
    if not CLIP_RE.fullmatch(cid) or clip["file"] != f"clips/{cid}.wav":
        raise ValueError("Invalid clip path")
    path = root / "clips" / f"{cid}.wav"
    if path.is_symlink() or path.resolve().parent != (root / "clips").resolve() or (root / "clips").is_symlink():
        raise ValueError("Clip path must stay inside the private dataset")
    if not path.is_file() or not 44 < path.stat().st_size <= MAX_SOURCE_BYTES:
        raise ValueError("Missing or invalid clip")
    if sha256(path.read_bytes()) != clip["sha256"]:
        raise ValueError("Clip bytes do not match the prepared manifest")
    return path


def review_rows(root: Path, manifest: dict) -> dict[str, dict]:
    with (root / "review.csv").open(newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames != REVIEW_FIELDS:
            raise ValueError("Invalid review.csv schema")
        rows = {}
        for row in reader:
            if row.get(None) or row["clip_id"] in rows or row["approved"] not in ("yes", "no"):
                raise ValueError("Invalid or duplicate review row")
            rows[row["clip_id"]] = row
    if set(rows) != {item["clip_id"] for item in manifest["clips"]}:
        raise ValueError("Review rows must match prepared clips exactly")
    return rows


def reference(directory: Path, clip_id: str, *, require_transcript: bool = False) -> tuple[Path, str]:
    root, manifest = load_manifest(directory)
    row = review_rows(root, manifest).get(clip_id)
    if row is None or row["approved"] != "yes":
        raise ValueError("Listen to the clip and mark it approved=yes in review.csv first")
    transcript = (row.get("transcript") or "").strip()
    if require_transcript and not transcript:
        raise ValueError("Zero-shot mode requires an exact, reviewed transcript")
    if "<|" in transcript or "|>" in transcript:
        raise ValueError("Do not include model control tokens in the transcript")
    clip = next(c for c in manifest["clips"] if c["clip_id"] == clip_id)
    path = clip_path(root, clip)
    reviewed = pcm_from_wav(path.read_bytes())
    if not 3 * SAMPLE_RATE <= len(reviewed) <= 12 * SAMPLE_RATE:
        raise ValueError("Reference must be 3-12 seconds")
    return path, transcript


def export_training(directory: Path, output: Path) -> dict:
    """Prepare official CosyVoice3 recipe inputs; never assume a transcript is correct."""
    root, manifest = load_manifest(directory)
    rows = review_rows(root, manifest)
    groups = {"train": [], "validation": []}
    for c in manifest["clips"]:
        row = rows[c["clip_id"]]
        transcript = " ".join((row.get("transcript") or "").split())
        if row["approved"] != "yes":
            continue
        if not transcript or "<|" in transcript or "|>" in transcript:
            raise ValueError("Every approved training clip needs a clean, reviewed transcript")
        path = clip_path(root, c)
        if any(ch.isspace() for ch in str(path)):
            raise ValueError("Training recipe paths must not contain whitespace")
        split = "validation" if c["source"] == SOURCE_NAMES[-1] else "train"
        if c["source"] not in SOURCE_NAMES or c["split"] != split:
            raise ValueError("Invalid source-level split")
        groups[split].append((c["clip_id"], path, transcript))
    if not all(groups.values()):
        raise ValueError("Approve and transcribe clips from both train and held-out sources first")
    out = private_dir(output, new=True)
    for split, items in groups.items():
        folder = private_dir(out / split, new=True)
        lines = {
            "wav.scp": [f"{cid} {path}" for cid, path, _ in items],
            "text": [f"{cid} {transcript}" for cid, _, transcript in items],
            "instruct": [f"{cid} {PROMPT}" for cid, _, _ in items],
            "utt2spk": [f"{cid} alfred" for cid, _, _ in items],
            "spk2utt": ["alfred " + " ".join(cid for cid, _, _ in items)],
        }
        for name, value in lines.items():
            private_write(folder / name, ("\n".join(value) + "\n").encode())
    return {name: len(items) for name, items in groups.items()}
