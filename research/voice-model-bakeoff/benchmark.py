"""Local-only PCM benchmark for Alfred's candidate speech models."""
import argparse
import base64
import http.client
import json
import statistics
import time
import wave
from pathlib import Path

MODELS = {
    "moss": ("OpenMOSS-Team/MOSS-TTS-Nano", 48000),
    "qwen-0.6": ("Qwen/Qwen3-TTS-12Hz-0.6B-Base", 24000),
    "qwen-1.7": ("Qwen/Qwen3-TTS-12Hz-1.7B-Base", 24000),
}
PROMPTS = (
    "Good afternoon, sir. I have reviewed your schedule.",
    "The connection is unavailable at the moment. Shall I try again?",
    "Of course. Your notes are saved, and the calendar is up to date. Is there anything else you need?",
)

def metrics(arrivals, elapsed, rate, prebuffer=0.12):
    """Estimate playback gaps with a fixed startup buffer from PCM byte arrivals."""
    total = 0
    first_audio = None
    start = None
    end = None
    gaps = 0
    for at, count in arrivals:
        if count <= 0:
            continue
        previous = total
        total += count
        if first_audio is None and total >= rate * 2 * 0.02:
            first_audio = at
        if start is None:
            if total < rate * 2 * prebuffer:
                continue
            start = at
            end = at + total / (2 * rate)
        else:
            if at > end:
                gaps += 1
            end = max(at, end) + (total - previous) / (2 * rate)
    if not total or total % 2 or first_audio is None:
        raise ValueError("Missing, truncated, or insufficient PCM audio")
    if start is None:
        start = elapsed  # short replies only start when complete
    duration = total / (2 * rate)
    return {"first_20ms_ms": round(first_audio * 1000, 1),
            "simulated_start_ms": round(start * 1000, 1),
            "audio_seconds": round(duration, 3),
            "rtf": round(elapsed / duration, 3), "simulated_gaps": gaps}

def reference_uri(path):
    data = Path(path).read_bytes()
    if len(data) > 10 * 1024 * 1024:
        raise ValueError("Reference WAV exceeds 10 MiB")
    with wave.open(str(path), "rb") as f:
        if not f.getnframes() or f.getcomptype() != "NONE":
            raise ValueError("Reference must be a nonempty PCM WAV")
    return "data:audio/wav;base64," + base64.b64encode(data).decode("ascii")

def benchmark_once(model_key, port, ref, transcript, text, output=None):
    model, rate = MODELS[model_key]
    body = {"model": model, "input": text, "ref_audio": ref,
            "stream": True, "stream_format": "audio", "response_format": "pcm"}
    if model_key.startswith("qwen"):
        if not transcript:
            raise ValueError("Qwen Base comparison requires the reference transcript")
        body.update(task_type="Base", language="English", ref_text=transcript)
    # A literal loopback address and no redirects keep the reference on this machine.
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    payload = json.dumps(body).encode("utf-8")
    arrivals = []
    pcm = bytearray()
    t0 = time.monotonic()
    try:
        connection.request("POST", "/v1/audio/speech", payload,
                           {"Content-Type": "application/json"})
        response = connection.getresponse()
        if response.status != 200:
            raise RuntimeError("Local model returned HTTP " + str(response.status))
        content_type = response.getheader("Content-Type", "").lower()
        if "json" in content_type or "wav" in content_type or "text/" in content_type:
            raise RuntimeError("Expected raw PCM, received " + content_type)
        while True:
            data = response.read1(4096)
            if not data:
                break
            pcm.extend(data)
            if len(pcm) > rate * 2 * 120:
                raise RuntimeError("Exceeded 120 seconds of audio")
            arrivals.append((time.monotonic() - t0, len(data)))
        result = metrics(arrivals, time.monotonic() - t0, rate)
        if output:
            with wave.open(str(output), "wb") as f:
                f.setnchannels(1)
                f.setsampwidth(2)
                f.setframerate(rate)
                f.writeframes(pcm)
        return result
    finally:
        connection.close()

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--model", choices=MODELS, required=True)
    p.add_argument("--port", type=int, default=8091)
    p.add_argument("--reference", required=True, help="Authorized local PCM WAV")
    p.add_argument("--transcript", default="", help="Exact reference text for Qwen")
    p.add_argument("--repeats", type=int, default=3)
    p.add_argument("--output-dir", type=Path, help="Optional local listening samples")
    args = p.parse_args()
    if not 1 <= args.repeats <= 10 or not 1 <= args.port <= 65535:
        p.error("Invalid repeats or port")
    ref = reference_uri(args.reference)
    if args.output_dir:
        args.output_dir.mkdir(parents=True, exist_ok=True)
    # Warmup is separate so the voice conditioning and model caches can settle.
    warmup = benchmark_once(args.model, args.port, ref, args.transcript, PROMPTS[0])
    runs = []
    for rep in range(args.repeats):
        for index, text in enumerate(PROMPTS):
            path = args.output_dir / f"{args.model}-{rep}-{index}.wav" if args.output_dir else None
            result = benchmark_once(args.model, args.port, ref, args.transcript, text, path)
            runs.append(dict(prompt=index, repeat=rep, **result))
    print(json.dumps({"model": MODELS[args.model][0], "warmup": warmup, "runs": runs,
                      "median_first_20ms_ms": statistics.median(r["first_20ms_ms"] for r in runs),
                      "median_rtf": statistics.median(r["rtf"] for r in runs),
                      "simulated_gaps": sum(r["simulated_gaps"] for r in runs)}, indent=2))

if __name__ == "__main__":
    main()
