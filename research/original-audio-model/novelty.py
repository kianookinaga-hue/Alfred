"""Synthetic codec familiarity gate and causal recovery, research only."""
from __future__ import annotations
import json
import base64
import sys
import hashlib
from pathlib import Path
import numpy as np
from codec import FRAME, RATE, LEVEL, LATENT, load_weights, encode
from dialogue import H, T, schedules, make_bank, step, teacher
from metacognition import HERE, load_dialogue, choose, rollout, sample, metrics, unknown_metrics

REFERENCE_SEED=10101
CALIBRATION_SEED=10102
QUANTILE=.999
FAMILIES={"remote_tones":10301,"balanced_overlap":10401,"broadband_noise":10501,
          "nearby_offband":10601,"weak_overlap":10701}
POLICIES={"argmax":(1.,0.,False),"raw_gate":(1.,.7,False),
          "calibrated_gate":(.8,.8,False),"novelty":(1.,0.,True),
          "novelty_raw_gate":(1.,.7,True)}

def tokens(x):
    return np.rint(np.asarray(x)*LEVEL+LEVEL).astype(np.uint8)

def distance(codes, reference):
    """Exact squared integer Euclidean distance to nearest reference vector."""
    c=np.asarray(codes)
    r=np.asarray(reference)
    if (c.shape[-1:]!=(LATENT,) or r.ndim!=2 or r.shape[1]!=LATENT or not len(r)
        or not np.issubdtype(c.dtype,np.integer) or not np.issubdtype(r.dtype,np.integer)
        or np.any(c<0) or np.any(c>2*LEVEL) or np.any(r<0) or np.any(r>2*LEVEL)):
        raise ValueError("Invalid codec vectors")
    shape=c.shape[:-1]
    # Deduplication is exact and preserves the score; matrix products in int32.
    unique, inv=np.unique(c.reshape(-1,LATENT),axis=0,return_inverse=True)
    a=unique.astype(np.int32); b=r.astype(np.int32); norms=(b*b).sum(1)
    d=np.empty(len(a),np.int32)
    for i in range(0,len(a),256):
        batch=a[i:i+256]
        d[i:i+len(batch)]=((batch*batch).sum(1)[:,None]+norms-2*(batch@b.T)).min(1)
    return d[inv].reshape(shape)

def fit(codec):
    reference=np.unique(tokens(make_bank(codec,REFERENCE_SEED,512)[1:]).reshape(-1,LATENT),axis=0)
    calibration=tokens(make_bank(codec,CALIBRATION_SEED,2048)[1:]).reshape(-1,LATENT)
    d=distance(calibration,reference)
    rank=int(np.ceil(QUANTILE*len(d)))-1
    threshold=int(np.sort(d)[rank])
    return reference,threshold,{"count":len(d),"reference_count":len(reference),
          "quantile":QUANTILE,"rank_1based":rank+1,
          "threshold":threshold,"rejected":int(np.sum(d>threshold))}

def gate_rollout(p,x,af,ref,dist_limit,temperature=1.,threshold=0.):
    if not isinstance(dist_limit,(int,np.integer)) or not 0<=dist_limit<=LATENT*(2*LEVEL)**2:
        raise ValueError("Invalid novelty threshold")
    code=tokens(x)
    quiet=np.all(code==LEVEL,axis=2)
    novelty=(distance(code,ref)>dist_limit)&~quiet
    h=np.zeros((len(x),H),np.float32)
    prev=np.zeros(len(x),np.int64)
    blocked=np.zeros(len(x),bool)
    out=np.zeros(x.shape[:2],np.int64)
    held=np.zeros(x.shape[:2],bool)
    veto=np.zeros_like(held)
    for t in range(x.shape[1]):
        blocked=blocked|novelty[:,t]
        veto[:,t]=blocked
        h,logits=step(p,x[:,t],af[prev],h)
        prev,held[:,t]=choose(logits,temperature,threshold)
        # Discard hidden state and response history on a veto. Silence also
        # terminates the blocked episode, without making that frame a request.
        h[blocked]=0
        prev[blocked]=0
        out[:,t]=prev
        blocked=blocked&~quiet[:,t]
    return out,held,novelty,veto

def unknown_bank(codec,family,seed,n=256):
    rng=np.random.default_rng(seed)
    t=np.arange(FRAME,dtype=np.float64)/RATE
    banks=[np.zeros((n,FRAME),np.float32)]
    for i in range(3):
        phase=rng.uniform(0,2*np.pi,(n,1))
        a=rng.uniform(.3,.65,(n,1))
        if family in ("remote_tones","nearby_offband"):
            freq=(195,415,805)[i] if family=="remote_tones" else (140,280,580)[i]
            wave=a*np.sin(2*np.pi*freq*rng.uniform(.995,1.005,(n,1))*t+phase)
        elif family=="broadband_noise":
            wave=rng.normal(0,rng.uniform(.08,.22,(n,1)),(n,FRAME))
        else:
            f1,f2=((130,300),(300,550),(550,130))[i]
            amp1=.30 if family=="balanced_overlap" else a
            amp2=.30 if family=="balanced_overlap" else rng.uniform(.025,.09,(n,1))
            wave=amp1*np.sin(2*np.pi*f1*t+phase)+amp2*np.sin(2*np.pi*f2*t+rng.uniform(0,2*np.pi,(n,1)))
        banks.append(np.clip(wave+rng.normal(0,.003,wave.shape),-1,1).astype(np.float32))
    return (encode(codec,np.concatenate(banks)).reshape(4,n,LATENT).astype(np.float32)-LEVEL)/LEVEL

def unknown_episodes(codec,family,seed,n=300):
    u,_=schedules(n,seed)
    bank=unknown_bank(codec,family,seed+1)
    rng=np.random.default_rng(seed+2)
    x=bank[u,rng.integers(0,bank.shape[1],u.shape)]
    return u,x

def recovery_episodes(codec,family,seed,n=300):
    rng=np.random.default_rng(seed)
    u=np.zeros((n,T),np.int64)
    labels=rng.integers(1,4,n)
    u[:,2:8]=rng.integers(1,4,(n,1))
    u[:,16:22]=labels[:,None]
    # Construct the target only for the valid request at frame 16; prior
    # unfamiliar input must never cause a response.
    valid=u.copy();valid[:,:16]=0
    y=np.stack([teacher(row) for row in valid])
    unknown=unknown_bank(codec,family,seed+1)
    familiar=make_bank(codec,seed+2,256)
    x=familiar[u,rng.integers(0,256,u.shape)]
    x[:,:16]=unknown[u[:,:16],rng.integers(0,256,(n,16))]
    return u,y,x

def all_policies(p,x,af,ref,limit):
    for name,(temp,threshold,use_novelty) in POLICIES.items():
        if use_novelty:
            out,held,unfamiliar,veto=gate_rollout(p,x,af,ref,limit,temp,threshold)
        else:
            out,held,_=rollout(p,x,af,temp,threshold)
            unfamiliar=np.zeros_like(held);veto=np.zeros_like(held)
        yield name,out,held,unfamiliar,veto

def recovery_metrics(u,y,o):
    n=len(y)
    valid=y!=0
    first_target=valid.argmax(1)
    correct=valid&(o==y)
    has_correct=correct.any(1)
    delay=(correct.argmax(1)-first_target)[has_correct]*20
    premature=np.any((o!=0)&(np.arange(T)[None,:]<first_target[:,None]),axis=1)
    clean=has_correct&~premature
    return {"sequences":n,"premature_sequences":int(premature.sum()),
            "recovered_in_target_window":int(has_correct.sum()),
            "clean_recovery":int(clean.sum()),
            "correct_reply_frames":int(correct.sum()),"target_reply_frames":int(valid.sum()),
            "median_delay_ms":float(np.median(delay)) if len(delay) else None,
            "p95_delay_ms":float(np.percentile(delay,95)) if len(delay) else None}

def parity_fixture(codec,p,af,ref,limit):
    # Verification-only seed: not a calibration, familiar test, or challenge seed.
    u,y,x=recovery_episodes(codec,"remote_tones",10103,16)
    out,_,nov,veto=gate_rollout(p,x,af,ref,limit,1.,.7)
    choices=np.flatnonzero(nov.any(1)&np.any((out==y)&(y!=0),axis=1))
    if not len(choices):
        raise RuntimeError("No verification trace exercises veto and recovery")
    i=choices[0]
    codes=tokens(x[i])
    return {"seed":10103,"policy":{"temperature":1.,"threshold":.7},
            "user_tokens":codes.tolist(),"distances":distance(codes,ref).tolist(),
            "novel":nov[i].tolist(),"veto":veto[i].tolist(),"predictions":out[i].tolist()}

def run():
    codec=load_weights(HERE/"synthetic-weights.json")
    p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
    ref,limit,calibration=fit(codec)
    u,y,x=sample(codec,600,10201,10202,10203)
    familiar={}
    for name,o,h,nov,veto in all_policies(p,x,af,ref,limit):
        familiar[name]={**metrics(u,y,o,h),"novel_active_frames":int(nov.sum()),"veto_frames":int(veto.sum())}
    unknown={};recovery={}
    for family,seed in FAMILIES.items():
        u,x=unknown_episodes(codec,family,seed)
        unknown[family]={}
        for name,o,h,nov,veto in all_policies(p,x,af,ref,limit):
            unknown[family][name]={**unknown_metrics(o,h),"novel_active_frames":int(nov.sum()),"veto_frames":int(veto.sum()),"active_frames":int((u!=0).sum())}
        u,y,x=recovery_episodes(codec,family,seed+1000)
        recovery[family]={}
        for name,o,h,nov,veto in all_policies(p,x,af,ref,limit):
            recovery[family][name]=recovery_metrics(u,y,o)
    mode="novelty_raw_gate"
    retention=familiar[mode]["correct_response_frames"]/familiar["raw_gate"]["correct_response_frames"]
    criteria={"familiar_retention":float(retention),"familiar_retention_pass":bool(retention>=.97),
              "unknown_pass_by_family":{f:unknown[f][mode]["sequences_with_unsolicited_output"]<=15 for f in FAMILIES},
              "recovery_pass_by_family":{f:recovery[f][mode]["clean_recovery"]>=285 for f in FAMILIES},
              "median_delay_pass_by_family":{f:recovery[f][mode]["median_delay_ms"] is not None and recovery[f]["raw_gate"]["median_delay_ms"] is not None and recovery[f][mode]["median_delay_ms"]<=recovery[f]["raw_gate"]["median_delay_ms"]+20 for f in FAMILIES}}
    export={"format":"alfred-synthetic-familiarity-v1","token_width":LATENT,"distance_limit":limit,
            "reference_seed":REFERENCE_SEED,"calibration_seed":CALIBRATION_SEED,"reference_count":len(ref),
            "reference_u8_base64":base64.b64encode(ref.tobytes()).decode("ascii")}
    result={"experiment":"synthetic familiarity and recovery; no human audio",
            "checkpoint_sha256":{n:hashlib.sha256((HERE/n).read_bytes()).hexdigest() for n in ("synthetic-weights.json","dialogue-synthetic-weights.json")},
            "calibration":calibration,"policies":{k:list(v) for k,v in POLICIES.items()},
            "seeds":{"reference":REFERENCE_SEED,"calibration":CALIBRATION_SEED,"familiar":[10201,10202,10203],"unknown":FAMILIES,"recovery":{f:s+1000 for f,s in FAMILIES.items()}},
            "familiar":familiar,"unknown":unknown,"recovery":recovery,"criteria":criteria}
    return result,export

if __name__=="__main__":
    result,export=run()
    if len(sys.argv)>1:
        Path(sys.argv[1]).write_text(json.dumps(result,indent=2)+"\n")
        if len(sys.argv)>2:
            Path(sys.argv[2]).write_text(json.dumps(export,separators=(",",":"))+"\n")
        if len(sys.argv)>3:
            codec=load_weights(HERE/"synthetic-weights.json")
            p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
            ref,limit,_=fit(codec)
            fixture=parity_fixture(codec,p,af,ref,limit)
            Path(sys.argv[3]).write_text(json.dumps(fixture,separators=(",",":"))+"\n")
    else:
        print(json.dumps(result,indent=2))
