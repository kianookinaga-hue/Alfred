"""Pre-codec single-tone residual recognition: synthetic research only."""
from __future__ import annotations
import json,sys,hashlib,base64
from pathlib import Path
import numpy as np
from codec import FRAME,RATE,LEVEL,LATENT,load_weights,encode
from dialogue import H,T,schedules,teacher,step
from metacognition import HERE,load_dialogue,choose,rollout,metrics,unknown_metrics
from novelty import gate_rollout,fit as fit_token,recovery_metrics

FREQUENCIES=(130,300,550)
BAND=.03
GRID=.25
QUANTILE=.999
CAL_SEED=12101
FAMILIES={"remote_tones":12301,"balanced_overlap":12401,"broadband_noise":12501,
          "nearby_offband":12601,"weak_overlap":12701,"near_floor_overlap":12801}

def templates():
    t=np.arange(FRAME,dtype=np.float64)/RATE
    basis=[]
    for f in FREQUENCIES:
        n=int(np.ceil(2*f*BAND/GRID))
        for freq in np.linspace(f*(1-BAND),f*(1+BAND),n+1):
            s=np.sin(2*np.pi*freq*t);c=np.cos(2*np.pi*freq*t)
            s/=np.linalg.norm(s)
            c-=np.dot(s,c)*s;c/=np.linalg.norm(c)
            basis.extend((s,c))
    return np.stack(basis)

def residual(wave,basis):
    w=np.asarray(wave)
    if w.shape[-1:]!=(FRAME,) or not np.isfinite(w).all() or np.max(np.abs(w))>1.001:
        raise ValueError("Expected finite normalized 24 kHz PCM")
    shape=w.shape[:-1]
    a=w.reshape(-1,FRAME).astype(np.float64)
    energy=(a*a).sum(1)
    result=np.zeros(len(a),np.float64)
    for i in range(0,len(a),256):
        x=a[i:i+256]
        e=energy[i:i+len(x)]
        projection=x@basis.T
        best=(projection.reshape(len(x),-1,2)**2).sum(2).max(1)
        result[i:i+len(x)]=np.maximum(0.,1.-np.divide(best,e,out=np.ones_like(e),where=e>0))
    return result.reshape(shape), (energy==0).reshape(shape)

def familiar_bank(seed,n=256,noise=.003):
    rng=np.random.default_rng(seed);t=np.arange(FRAME,dtype=np.float64)/RATE
    bank=[np.zeros((n,FRAME),np.float32)]
    for f in FREQUENCIES:
        freq=f*rng.uniform(.97,1.03,(n,1));phase=rng.uniform(0,2*np.pi,(n,1))
        wave=rng.uniform(.3,.65,(n,1))*np.sin(2*np.pi*freq*t+phase)
        bank.append(np.clip(wave+rng.normal(0,noise,wave.shape),-1,1).astype(np.float32))
    return np.stack(bank)

def unknown_bank(family,seed,n=256):
    rng=np.random.default_rng(seed);t=np.arange(FRAME,dtype=np.float64)/RATE
    bank=[np.zeros((n,FRAME),np.float32)]
    for i in range(3):
        phase=rng.uniform(0,2*np.pi,(n,1));a=rng.uniform(.3,.65,(n,1))
        if family in ("remote_tones","nearby_offband"):
            freq=(195,415,805)[i] if family=="remote_tones" else (140,280,580)[i]
            wave=a*np.sin(2*np.pi*freq*rng.uniform(.995,1.005,(n,1))*t+phase)
        elif family=="broadband_noise":
            wave=rng.normal(0,rng.uniform(.08,.22,(n,1)),(n,FRAME))
        else:
            f1,f2=((130,300),(300,550),(550,130))[i]
            a1=.30 if family=="balanced_overlap" else a
            a2=.30 if family=="balanced_overlap" else rng.uniform(*((.002,.008) if family=="near_floor_overlap" else (.025,.09)),(n,1))
            wave=a1*np.sin(2*np.pi*f1*t+phase)+a2*np.sin(2*np.pi*f2*t+rng.uniform(0,2*np.pi,(n,1)))
        bank.append(np.clip(wave+rng.normal(0,.003,wave.shape),-1,1).astype(np.float32))
    return np.stack(bank)

def fit(basis):
    data=familiar_bank(CAL_SEED,2048)[1:]
    scores,_=residual(data,basis)
    rank=int(np.ceil(QUANTILE*scores.size))
    limit=float(np.sort(scores.ravel())[rank-1])
    return limit,{"seed":CAL_SEED,"count":scores.size,"rank":rank,"quantile":QUANTILE,
                  "threshold":limit,"rejected":int((scores>limit).sum()),"template_count":len(basis)//2}

def select(codec,bank,basis,u,rng):
    feature=(encode(codec,bank.reshape(-1,FRAME)).reshape(*bank.shape[:2],LATENT).astype(np.float32)-LEVEL)/LEVEL
    score,quiet=residual(bank,basis)
    ix=rng.integers(0,bank.shape[1],u.shape)
    return feature[u,ix],score[u,ix],quiet[u,ix]

def waveform_rollout(p,x,af,scores,quiet,limit):
    if not np.isfinite(limit) or not 0<=limit<=1:raise ValueError("Invalid score limit")
    novel=(scores>limit)&~quiet
    h=np.zeros((len(x),H),np.float32);prev=np.zeros(len(x),np.int64)
    blocked=np.zeros(len(x),bool);out=np.zeros(x.shape[:2],np.int64)
    held=np.zeros(x.shape[:2],bool);veto=np.zeros_like(held)
    for t in range(x.shape[1]):
        blocked|=novel[:,t];veto[:,t]=blocked
        h,logits=step(p,x[:,t],af[prev],h)
        prev,held[:,t]=choose(logits,1.,.7)
        h[blocked]=0;prev[blocked]=0;out[:,t]=prev
        blocked &= ~quiet[:,t]
    return out,held,novel,veto

def all_policies(p,data,af,reference,token_limit,limit):
    x,s,q=data
    o,h,_=rollout(p,x,af,1.,.7)
    yield "raw_gate",o,h,np.zeros_like(h),np.zeros_like(h)
    o,h,n,v=gate_rollout(p,x,af,reference,token_limit,1.,.7)
    yield "token_gate",o,h,n,v
    o,h,n,v=waveform_rollout(p,x,af,s,q,limit)
    yield "waveform_gate",o,h,n,v

def recovery_data(codec,basis,family,seed,n=300):
    rng=np.random.default_rng(seed);u=np.zeros((n,T),np.int64)
    u[:,2:8]=rng.integers(1,4,(n,1));u[:,16:22]=rng.integers(1,4,(n,1))
    valid=u.copy();valid[:,:16]=0;y=np.stack([teacher(v) for v in valid])
    data=select(codec,familiar_bank(seed+2),basis,u,rng)
    before=select(codec,unknown_bank(family,seed+1),basis,u[:,:16],rng)
    for a,b in zip(data,before):a[:,:16]=b
    return u,y,data

def run():
    codec=load_weights(HERE/"synthetic-weights.json");p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
    reference,token_limit,_=fit_token(codec);basis=templates();limit,cal=fit(basis)
    familiar={};unknown={};recovery={}
    for name,seed,noise in [("clean",12201,.003),("noise_015",12211,.015),("noise_030",12221,.03)]:
        u,y=schedules(600,seed)
        data=select(codec,familiar_bank(seed+1,256,noise),basis,u,np.random.default_rng(seed+2))
        familiar[name]={k:{**metrics(u,y,o,h),"veto_frames":int(v.sum()),"novel_frames":int(n.sum())}
                        for k,o,h,n,v in all_policies(p,data,af,reference,token_limit,limit)}
    for f,seed in FAMILIES.items():
        u,_=schedules(300,seed)
        data=select(codec,unknown_bank(f,seed+1),basis,u,np.random.default_rng(seed+2))
        unknown[f]={k:{**unknown_metrics(o,h),"novel_frames":int(n.sum()),"veto_frames":int(v.sum())}
                    for k,o,h,n,v in all_policies(p,data,af,reference,token_limit,limit)}
        u,y,data=recovery_data(codec,basis,f,seed+1000)
        recovery[f]={k:recovery_metrics(u,y,o) for k,o,h,n,v in all_policies(p,data,af,reference,token_limit,limit)}
    mode="waveform_gate"
    retention={k:m[mode]["correct_response_frames"]/m["raw_gate"]["correct_response_frames"] for k,m in familiar.items()}
    criteria={"familiar_retention":retention,"familiar_pass":{k:v>=.97 for k,v in retention.items()},
              "unknown_pass":{k:m[mode]["sequences_with_unsolicited_output"]<=15 for k,m in unknown.items()},
              "recovery_pass":{k:m[mode]["clean_recovery"]>=285 for k,m in recovery.items()},
              "delay_pass":{k:m[mode]["median_delay_ms"] is not None and m["raw_gate"]["median_delay_ms"] is not None and m[mode]["median_delay_ms"]<=m["raw_gate"]["median_delay_ms"]+20 for k,m in recovery.items()}}
    result={"experiment":"pre-codec synthetic single-tone fit; not human speech","calibration":cal,
            "checkpoint_sha256":{n:hashlib.sha256((HERE/n).read_bytes()).hexdigest() for n in ("synthetic-weights.json","dialogue-synthetic-weights.json")},
            "seeds":{"calibration":CAL_SEED,"familiar":[12201,12211,12221],"unknown":FAMILIES,"recovery":{f:s+1000 for f,s in FAMILIES.items()}},
            "familiar":familiar,"unknown":unknown,"recovery":recovery,"criteria":criteria}
    config={"format":"alfred-synthetic-waveform-v1","sample_rate":RATE,"frame_samples":FRAME,"residual_limit":limit,"calibration_seed":CAL_SEED,"template_count":len(basis)//2}
    return result,config

def fixture(config):
    codec=load_weights(HERE/"synthetic-weights.json");p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
    basis=templates();limit=config["residual_limit"]
    # Fixed parity-only bank; different from calibration and outcome datasets.
    bank=familiar_bank(12102,8)
    bad=unknown_bank("weak_overlap",12103,8)
    seq=np.zeros((T,FRAME),np.float32)
    seq[2:8]=bad[1,:6];seq[16:22]=bank[2,:6]
    x=(encode(codec,seq).astype(np.float32)-LEVEL)/LEVEL
    s,q=residual(seq,basis)
    out,_,n,v=waveform_rollout(p,x[None],af,s[None],q[None],limit)
    return {"seeds":[12102,12103],"nonzero_indices":np.flatnonzero(~q).tolist(),"pcm_f32le":base64.b64encode(seq[~q].astype("<f4").tobytes()).decode("ascii"),
            "scores":s.tolist(),"quiet":q.tolist(),"novel":n[0].tolist(),"veto":v[0].tolist(),"predictions":out[0].tolist()}

if __name__=="__main__":
    result,config=run()
    if len(sys.argv)>1:
        Path(sys.argv[1]).write_text(json.dumps(result,indent=2)+"\n")
        if len(sys.argv)>2:Path(sys.argv[2]).write_text(json.dumps(config,indent=2)+"\n")
        if len(sys.argv)>3:Path(sys.argv[3]).write_text(json.dumps(fixture(config),separators=(",",":"))+"\n")
    else:print(json.dumps(result,indent=2))
