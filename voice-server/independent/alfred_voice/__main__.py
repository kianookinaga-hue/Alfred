from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

from . import dataset
from . import engine
from .server import make_server


def main(argv=None):
    parser = argparse.ArgumentParser(description="Standalone Alfred Voice Lab")
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("doctor")
    p.add_argument("--cosyvoice", type=Path)
    p.add_argument("--weights", type=Path)
    p = commands.add_parser("prepare")
    p.add_argument("--input", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p = commands.add_parser("download")
    p.add_argument("--out", type=Path, required=True)
    p = commands.add_parser("export-training")
    p.add_argument("--dataset", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p = commands.add_parser("train")
    p.add_argument("--dataset", type=Path, required=True)
    p.add_argument("--cosyvoice", type=Path, required=True)
    p.add_argument("--weights", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--epochs", type=int, default=1)
    for task in ("compare", "serve"):
        p = commands.add_parser(task)
        p.add_argument("--dataset", type=Path, required=True)
        p.add_argument("--cosyvoice", type=Path, required=True)
        p.add_argument("--weights", type=Path, required=True)
        p.add_argument("--reference", required=True, action="append")
        p.add_argument("--mode", choices=("zero-shot", "reference-only"), default="zero-shot")
        p.add_argument("--fp16", action="store_true")
        if task == "compare":
            p.add_argument("--out", type=Path, required=True)
            p.add_argument("--stream", action="store_true")
        else:
            p.add_argument("--port", type=int, default=8765)
    args = parser.parse_args(argv)
    # Files created by this standalone process are private even when dependency
    # libraries create their own cache/output files.
    os.umask(0o077)
    if args.command == "doctor":
        print(json.dumps(engine.doctor(args.cosyvoice, args.weights), indent=2))
    elif args.command == "prepare":
        manifest = dataset.prepare(args.input, args.out)
        print(json.dumps({"sources": len(manifest["sources"]), "candidate_clips": len(manifest["clips"]),
                          "total_seconds": manifest["total_seconds"], "requires_review": True}, indent=2))
    elif args.command == "download":
        engine.download_weights(args.out)
        print("Pinned local model files downloaded; inference has not yet been validated.")
    elif args.command == "export-training":
        print(json.dumps(dataset.export_training(args.dataset, args.out), indent=2))
    elif args.command == "train":
        from .training import fine_tune
        print(json.dumps(fine_tune(args.dataset, args.cosyvoice, args.weights, args.out, epochs=args.epochs), indent=2))
    else:
        if len(set(args.reference)) != len(args.reference):
            raise ValueError("Duplicate reference IDs")
        if args.command == "serve" and len(args.reference) != 1:
            raise ValueError("Server requires exactly one reviewed reference")
        refs = [(cid, engine.Reference(*dataset.reference(args.dataset, cid,
                   require_transcript=args.mode == "zero-shot"))) for cid in args.reference]
        model = engine.CosyVoiceEngine(args.cosyvoice, args.weights, fp16=args.fp16)
        if args.command == "compare":
            result = engine.comparison(model, refs, args.out, mode=args.mode, stream=args.stream)
            print(json.dumps({"samples": result["samples"], "device": result["device"]}, indent=2))
        else:
            secret = os.environ.get("ALFRED_LAB_SECRET", "")
            server = make_server(model, refs[0][1], mode=args.mode, secret=secret, port=args.port)
            print(f"Private lab listening on localhost:{server.server_port}", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                server.server_close()


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        # Errors originating in upstream inference may contain private prompt text.
        print(f"Alfred Voice Lab stopped ({type(e).__name__}). Check doctor, reviewed data and local assets.", file=sys.stderr)
        sys.exit(1)
