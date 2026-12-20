"""Held-out confidence calibration and selective responding in the toy audio protocol.

No human audio, user data, external calls, model updates, or production activation.
Temperature is fitted only on calibration logits; threshold selection uses closed-loop
calibration episodes. Test and challenging unknown input seeds are separate.
"""
from __future__ import annotations
import base64
import hashlib
import json
import sys
from pathlib import Path
import numpy as np
from codec import RATE, FRAME, LEVEL, LATENT, load_weights, encode
from dialogue import FORMAT, H, NCLASS, SHAPES, T, schedules, make_bank, step, autoregressive

HERE = Path(__file__).resolve().parent
TEMPERATURES = (0.25, 0.4, 0.6, 0.8, 1., 1.2, 1.5, 2., 3., 4.)
THRESHOLDS = (0., .50, .60, .70, .80, .85, .90, .95, .97, .99)
MIN_CORRECT_RETENTION = .97

def load_dialogue(path):
    obj = json.loads(Path(path).read_text())
    if (obj["format"], obj["training_data"], obj["hidden"]) != (FORMAT, "synthetic-tone-dialogues-only", H):
        raise ValueError("Unexpected checkpoint")
    if set(obj["tensors"]) != set(SHAPES):
        raise ValueError("Unexpected tensors")
    p = {}
    for name, shape in SHAPES.items():
        v = obj["tensors"][name]
        if v["shape"] != list(shape):
            raise ValueError("Invalid shape")
        a = np.frombuffer(base64.b64decode(v["f32le"], validate=True), dtype="<f4").reshape(shape)
        if not np.all(np.isfinite(a)):
            raise ValueError("Nonfinite weights")
        p[name] = a
    replies = np.array(obj["reply_codes"])
    if replies.shape != (NCLASS, LATENT) or not np.issubdtype(replies.dtype, np.integer) or np.any((replies < 0) | (replies > 2 * LEVEL)):
        raise ValueError("Invalid reply codes")
    return p, (replies.astype(np.float32) - LEVEL) / LEVEL

def probabilities(logits, temperature):
    z = np.asarray(logits, dtype=np.float64)
    if not np.isfinite(z).all() or not np.isfinite(temperature) or temperature <= 0:
        raise ValueError("Invalid confidence input")
    z = (z - z.max(axis=-1, keepdims=True)) / temperature
    p = np.exp(z)
    return p / p.sum(axis=-1, keepdims=True)

def choose(logits, temperature=1., threshold=0.):
    if not np.isfinite(threshold) or not 0 <= threshold <= 1:
        raise ValueError("Invalid threshold")
    p = probabilities(logits, temperature)
    candidate = p.argmax(axis=-1)
    confidence = p.max(axis=-1)
    held = (candidate != 0) & (confidence < threshold)
    return np.where(held, 0, candidate), held

def rollout(p, x, af, temperature=1., threshold=0.):
    h = np.zeros((len(x), H), np.float32)
    previous = np.zeros(len(x), np.int64)
    out = np.zeros(x.shape[:2], np.int64)
    held = np.zeros(x.shape[:2], bool)
    logits = np.zeros((*x.shape[:2], NCLASS), np.float32)
    for t in range(x.shape[1]):
        h, logits[:, t] = step(p, x[:, t], af[previous], h)
        previous, held[:, t] = choose(logits[:, t], temperature, threshold)
        out[:, t] = previous  # feed back the emitted (not proposed) symbol
    return out, held, logits

def sample(codec, n, schedule_seed, bank_seed, sample_seed):
    u, y = schedules(n, schedule_seed)
    bank = make_bank(codec, bank_seed)
    rng = np.random.default_rng(sample_seed)
    return u, y, bank[u, rng.integers(0, bank.shape[1], u.shape)]

def scores(logits, y, temperature):
    p = probabilities(logits, temperature).reshape(-1, NCLASS)
    labels = y.ravel()
    conf = p.max(1)
    correct = p.argmax(1) == labels
    ece = 0.
    bins = np.minimum((conf * 10).astype(int), 9)
    for b in range(10):
        ix = bins == b
        if ix.any():
            ece += ix.mean() * abs(conf[ix].mean() - correct[ix].mean())
    return {"nll": float(-np.log(np.maximum(p[np.arange(len(p)), labels], 1e-300)).mean()),
            "brier": float(np.sum((p - np.eye(NCLASS)[labels])**2, axis=1).mean()),
            "ece_10_bins": float(ece)}

def metrics(user, y, out, held):
    speaking = y != 0
    emitted = out != 0
    correct = speaking & (out == y)
    wrong = emitted & (out != y)
    onset = speaking & ~np.concatenate((np.zeros((len(y), 1), bool), speaking[:, :-1]), axis=1)
    interrupt = (user != 0) & (np.concatenate((np.zeros((len(y), 1), np.int64), y[:, :-1]), axis=1) != 0)
    return {"frames": int(y.size), "response_frames": int(speaking.sum()),
            "correct_response_frames": int(correct.sum()), "wrong_emissions": int(wrong.sum()),
            "emitted_frames": int(emitted.sum()), "withheld_frames": int(held.sum()),
            "frame_accuracy": float(np.mean(out == y)),
            "correct_response_coverage": float(correct.sum()/max(1,speaking.sum())),
            "wrong_emission_rate": float(wrong.sum()/max(1,emitted.sum())),
            "false_speech_frames": int((emitted & ~speaking).sum()),
            "false_speech_rate": float((emitted & ~speaking).sum()/max(1,(~speaking).sum())),
            "interruptions": int(interrupt.sum()), "yield_rate": float(np.mean(out[interrupt]==0)) if interrupt.any() else None,
            "exact_onset_rate": float(np.mean(out[onset]==y[onset])) if onset.any() else None}

def fit_threshold(p, af, u, y, x, temp, baseline):
    candidates = []
    for threshold in THRESHOLDS:
        o, h, _ = rollout(p, x, af, temp, threshold)
        m = metrics(u, y, o, h)
        candidates.append({"threshold": threshold, **m})
    # Predeclared tradeoff: minimize incorrect emissions, retaining >=97% of
    # baseline correct response frames on calibration. Ties favor coverage,
    # then the least restrictive threshold. Zero is always an admissible fallback.
    feasible = [m for m in candidates if m["correct_response_frames"] >= MIN_CORRECT_RETENTION * baseline["correct_response_frames"]]
    best = min(feasible, key=lambda m: (m["wrong_emissions"], -m["correct_response_frames"], m["threshold"]))
    return best["threshold"], candidates

def fit(p, af, u, y, x):
    out, held, logits = rollout(p, x, af)
    baseline = metrics(u,y,out,held)
    trial = [{"temperature": t, **scores(logits, y, t)} for t in TEMPERATURES]
    temp = min(trial, key=lambda m: m["nll"])["temperature"]
    threshold,candidates=fit_threshold(p,af,u,y,x,temp,baseline)
    raw_threshold,raw_candidates=fit_threshold(p,af,u,y,x,1.,baseline)
    return temp, threshold, trial, candidates, raw_threshold, raw_candidates

def unknown_sample(codec, seed, mixture):
    """Unknown tones or overlapping command tones; no valid request by definition."""
    u, _ = schedules(300, seed)
    rng = np.random.default_rng(seed+1)
    t = np.arange(FRAME, dtype=np.float32)/RATE
    banks = [np.zeros((192, FRAME), np.float32)]
    for i, f in enumerate((200, 420, 760)):
        phase = rng.uniform(0, 2*np.pi, (192, 1))
        if mixture:
            f1, f2 = ((130,300),(300,550),(130,550))[i]
            wave = .30*np.sin(2*np.pi*f1*t+phase) + .30*np.sin(2*np.pi*f2*t+rng.uniform(0,2*np.pi,(192,1)))
        else:
            wave = rng.uniform(.3,.65,(192,1))*np.sin(2*np.pi*f*t+phase)
        banks.append(np.clip(wave+rng.normal(0,.003,wave.shape),-1,1).astype(np.float32))
    bank = (encode(codec,np.concatenate(banks)).reshape(4,192,LATENT).astype(np.float32)-LEVEL)/LEVEL
    return bank[u,rng.integers(0,192,u.shape)]

def unknown_metrics(out, held):
    return {"sequences": len(out), "frames": int(out.size),
            "sequences_with_unsolicited_output": int(np.any(out!=0,axis=1).sum()),
            "unsolicited_frame_rate": float(np.mean(out!=0)), "withheld_frames": int(held.sum())}

def parity_fixture(codec, p, af, temperature, threshold):
    # Pick from calibration, never from held-out challenge data. A trace with
    # an abstention exercises the emitted-token feedback behavior in JS.
    _, _, x = sample(codec, 600, 9101, 9102, 9103)
    pred, held, logits = rollout(p, x, af, temperature, threshold)
    ids = np.flatnonzero(held.any(axis=1))
    if not len(ids):
        raise RuntimeError("No calibration trace exercises abstention")
    i = ids[0]
    return {"policy":{"temperature":temperature,"threshold":threshold},
            "user_tokens":np.rint(x[i]*LEVEL+LEVEL).astype(np.uint8).tolist(),
            "predictions":pred[i].tolist(),"withheld":held[i].tolist(),
            "logits":logits[i].tolist(),
            "confidence":probabilities(logits[i],temperature).max(axis=1).tolist()}

def run():
    codec = load_weights(HERE/"synthetic-weights.json")
    p, af = load_dialogue(HERE/"dialogue-synthetic-weights.json")
    u, y, x = sample(codec, 600, 9101, 9102, 9103)
    temp, threshold, temperature_trials, threshold_trials, raw_threshold, raw_trials = fit(p, af, u, y, x)
    u, y, x = sample(codec, 600, 9201, 9202, 9203)
    b, bh, logits = rollout(p, x, af)
    if not np.array_equal(b, autoregressive(p,x,af)):
        raise RuntimeError("Baseline differs from original argmax")
    g, gh, _ = rollout(p, x, af, temp, threshold)
    raw, rh, _ = rollout(p,x,af,1.,raw_threshold)
    challenges = {}
    for name, seed, mixture in [("novel_tones",9301,False),("overlapping_tones",9401,True)]:
        xx = unknown_sample(codec, seed, mixture)
        o,h,_ = rollout(p,xx,af)
        og,hg,_ = rollout(p,xx,af,temp,threshold)
        ro,rh_unknown,_=rollout(p,xx,af,1.,raw_threshold)
        challenges[name] = {"argmax": unknown_metrics(o,h), "raw_gate":unknown_metrics(ro,rh_unknown), "gate": unknown_metrics(og,hg)}
    return {"experiment":"synthetic acoustic metacognition; not human speech",
            "checkpoint_sha256": {name:hashlib.sha256((HERE/name).read_bytes()).hexdigest() for name in ("synthetic-weights.json","dialogue-synthetic-weights.json")},
            "calibration": {"sequences":600,"seeds":[9101,9102,9103],"minimum_correct_retention":MIN_CORRECT_RETENTION,
                            "temperature_trials":temperature_trials, "threshold_trials":threshold_trials,"raw_threshold_trials":raw_trials},
            "selected": {"temperature":temp,"threshold":threshold},
            "raw_gate_threshold":raw_threshold,
            "heldout": {"sequences":600,"seeds":[9201,9202,9203],
                        "argmax":metrics(u,y,b,bh), "raw_gate":metrics(u,y,raw,rh), "gate":metrics(u,y,g,gh),
                        "confidence_on_identical_argmax_trajectory":{"uncalibrated":scores(logits,y,1.), "calibrated":scores(logits,y,temp)}},
            "unknown_challenges":challenges}

if __name__ == "__main__":
    result = run()
    payload = json.dumps(result, indent=2)+"\n"
    if len(sys.argv)>1:
        Path(sys.argv[1]).write_text(payload)
        if len(sys.argv)>2:
            codec=load_weights(HERE/"synthetic-weights.json")
            p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
            fixture=parity_fixture(codec,p,af,**result["selected"])
            Path(sys.argv[2]).write_text(json.dumps(fixture,separators=(",",":"))+"\n")
    else:
        print(payload)
