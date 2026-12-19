"""Opt-in training entry point, using the pinned upstream single-GPU LLM recipe."""
from __future__ import annotations

import os
from pathlib import Path
import re
import subprocess
import sys

from .dataset import export_training, private_dir, private_write
from .engine import UPSTREAM_REVISION, missing_weights


def training_preflight(source: Path, weights: Path, epochs: int):
    from .dataset import outside_git
    source = source.expanduser().resolve()
    weights = outside_git(weights)
    if not 1 <= epochs <= 5:
        raise ValueError("Choose 1-5 epochs for an experimental fine-tune")
    if missing_weights(weights):
        raise RuntimeError("Local model checkpoint is incomplete")
    revision = subprocess.run(["git", "-C", str(source), "rev-parse", "HEAD"], check=True,
                              capture_output=True, text=True).stdout.strip()
    if revision != UPSTREAM_REVISION:
        raise ValueError("Wrong upstream revision")
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError("Fine-tuning needs a CUDA-capable GPU")
    config = source / "examples/libritts/cosyvoice3/conf/cosyvoice3.yaml"
    if not config.is_file():
        raise RuntimeError("Upstream training recipe missing")
    return source, weights, config


def fine_tune(dataset: Path, source: Path, weights: Path, output: Path, *, epochs: int = 1):
    source, weights, config = training_preflight(source, weights, epochs)
    import pyarrow as pa
    import pyarrow.parquet as pq
    # No partial or fabricated transcripts get into the training export.
    root = private_dir(output, new=True)
    export_training(dataset, root / "inputs")
    for split in ("train", "validation"):
        folder = root / "inputs" / split
        mapping = {}
        for name in ("wav.scp", "text", "instruct", "utt2spk"):
            mapping[name] = dict(line.split(maxsplit=1) for line in (folder / name).read_text().splitlines())
        utts = sorted(mapping["wav.scp"])
        table = pa.table({
            "utt": utts,
            "audio_data": [Path(mapping["wav.scp"][u]).read_bytes() for u in utts],
            "wav": [mapping["wav.scp"][u] for u in utts],
            "text": [mapping["text"][u] for u in utts],
            "spk": [mapping["utt2spk"][u] for u in utts],
            "instruct": [mapping["instruct"][u] for u in utts],
        })
        parquet = folder / "data.parquet"
        pq.write_table(table, parquet)
        if pq.read_metadata(parquet).num_rows != len(utts):
            raise RuntimeError("Parquet validation failed")
        private_write(folder / "data.list", (str(parquet) + "\n").encode())
    # Keep the upstream configuration intact except for the experimental epoch cap.
    yaml = config.read_text()
    yaml, matches = re.subn(r"(?m)^(    max_epoch: )200(\s*)$", rf"\g<1>{epochs}\g<2>", yaml, count=1)
    if matches != 1:
        raise RuntimeError("Unexpected upstream training configuration")
    config_path = root / "training.yaml"
    private_write(config_path, yaml.encode())
    checkpoint_dir = private_dir(root / "checkpoints", new=True)
    logs = private_dir(root / "logs", new=True)
    env = os.environ.copy()
    env.update(PYTHONPATH=os.pathsep.join((str(source), str(source / "third_party/Matcha-TTS"))),
               CUDA_VISIBLE_DEVICES="0", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    cmd = [sys.executable, "-m", "torch.distributed.run", "--standalone", "--nnodes=1",
           "--nproc_per_node=1", str(source / "cosyvoice/bin/train.py"),
           "--train_engine", "torch_ddp", "--config", str(config_path),
           "--train_data", str(root / "inputs/train/data.list"),
           "--cv_data", str(root / "inputs/validation/data.list"),
           "--qwen_pretrain_path", str(weights / "CosyVoice-BlankEN"),
           "--onnx_path", str(weights), "--model", "llm", "--checkpoint", str(weights / "llm.pt"),
           "--model_dir", str(checkpoint_dir), "--tensorboard_dir", str(logs),
           "--ddp.dist_backend", "nccl", "--num_workers", "2", "--prefetch", "2", "--use_amp"]
    # Preserve diagnostics locally without exposing private training data to terminal logs.
    with (logs / "training.log").open("xb") as log:
        os.fchmod(log.fileno(), 0o600)
        subprocess.run(cmd, cwd=source, env=env, stdout=log, stderr=subprocess.STDOUT, check=True)
    checkpoints = [p for p in checkpoint_dir.glob("*.pt") if p.name != "init.pt" and p.stat().st_size > 0]
    if not checkpoints:
        raise RuntimeError("Training did not produce a non-initial checkpoint")
    return {"checkpoints": len(checkpoints), "directory": str(checkpoint_dir)}
