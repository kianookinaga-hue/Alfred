"""Fresh-event response eligibility, specific to the synthetic teacher protocol."""
from __future__ import annotations
import json,sys,hashlib
from pathlib import Path
import numpy as np
from codec import FRAME,LEVEL,LATENT,load_weights,encode
from dialogue import H,T,schedules,step,teacher
from metacognition import HERE,load_dialogue,choose,rollout,metrics,unknown_metrics
from novelty import distance,tokens,gate_rollout,fit as fit_token,recovery_metrics
from waveform import templates,fit,familiar_bank,unknown_bank,select,recovery_data,waveform_rollout,fixture as waveform_fixture,FAMILIES as PREVIOUS_FAMILIES

START=4
END=8
FAMILIES={f:s+1000 for f,s in PREVIOUS_FAMILIES.items()}

def eligible_rollout(p,x,af,quiet,novel,reset_idle=True):
    if x.shape[:2]!=quiet.shape or quiet.shape!=novel.shape:
        raise ValueError("Mismatched gate shapes")
    batch=len(x);h=np.zeros((batch,H),np.float32);prev=np.zeros(batch,np.int64)
    blocked=np.zeros(batch,bool);armed=np.zeros(batch,bool);count=np.zeros(batch,np.int64)
    out=np.zeros(x.shape[:2],np.int64);permit=np.zeros_like(out,bool);veto=np.zeros_like(permit);withheld=np.zeros_like(permit)
    for t in range(x.shape[1]):
        q=quiet[:,t];blocked|=novel[:,t]
        active=(~q)&(~blocked)
        armed[active]=True;count[active]=0
        in_quiet=q&armed&(~blocked)
        count[in_quiet]+=1
        expired=in_quiet&(count>END)
        armed[expired|blocked]=False;count[expired|blocked]=0
        allow=q&armed&(~blocked)&(count>=START)&(count<=END)
        idle=~armed|blocked
        h,logits=step(p,x[:,t],af[prev],h)
        pred,uncertain=choose(logits,1.,.7)
        # Feed back actual gated emissions, not the classifier's proposal.
        prev=np.where(allow,pred,0)
        h[idle if reset_idle else blocked]=0
        withheld[:,t]=uncertain|((pred!=0)&~allow)
        out[:,t]=prev;permit[:,t]=allow;veto[:,t]=blocked
        blocked &= ~q
    return out,permit,veto,withheld

def all_policies(p,data,af,ref,dist_limit,limit,context_guard=False):
    x,s,q=data
    none=np.zeros_like(q);token_novel=(distance(tokens(x),ref)>dist_limit)&~np.all(tokens(x)==LEVEL,axis=2)
    waveform_novel=(s>limit)&~q
    for name,novel in (("raw",none),("token",token_novel),("waveform",waveform_novel)):
        if name=="raw":o,h,_=rollout(p,x,af,1.,.7)
        elif name=="token":o,h,_,_=gate_rollout(p,x,af,ref,dist_limit,1.,.7)
        else:o,h,_,_=waveform_rollout(p,x,af,s,q,limit)
        yield name,o,h
        o,permit,veto,held=eligible_rollout(p,x,af,q,novel)
        yield name+"_guard",o,held
        if context_guard:
            o,permit,veto,held=eligible_rollout(p,x,af,q,novel,reset_idle=False)
            yield name+"_context_guard",o,held

def run(context_guard=False):
    codec=load_weights(HERE/"synthetic-weights.json");p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
    ref,token_limit,_=fit_token(codec);basis=templates();limit,_=fit(basis)
    familiar={};unknown={};recovery={};idle={}
    offset=2000 if context_guard else 0
    for name,seed,noise in [("clean",13201,.003),("noise_015",13211,.015),("noise_030",13221,.03)]:
        seed+=offset
        u,y=schedules(600,seed)
        data=select(codec,familiar_bank(seed+1,256,noise),basis,u,np.random.default_rng(seed+2))
        familiar[name]={k:metrics(u,y,o,h) for k,o,h in all_policies(p,data,af,ref,token_limit,limit,context_guard)}
    for f,seed in FAMILIES.items():
        seed+=offset
        u,_=schedules(300,seed)
        data=select(codec,unknown_bank(f,seed+1),basis,u,np.random.default_rng(seed+2))
        unknown[f]={k:unknown_metrics(o,h) for k,o,h in all_policies(p,data,af,ref,token_limit,limit,context_guard)}
        u,y,data=recovery_data(codec,basis,f,seed+1000)
        recovery[f]={k:recovery_metrics(u,y,o) for k,o,h in all_policies(p,data,af,ref,token_limit,limit,context_guard)}
    for n,length in ((32,T),(1,512)):
        x=np.zeros((n,length,LATENT),np.float32);s=np.zeros((n,length));q=np.ones_like(s,bool)
        idle[str(length)]={k:int(np.sum(o!=0)) for k,o,h in all_policies(p,(x,s,q),af,ref,token_limit,limit,context_guard)}
    criteria={}
    for name in ("raw","token","waveform"):
        k=name+("_context_guard" if context_guard else "_guard");b=familiar["clean"][name]["correct_response_frames"]
        ratio=familiar["clean"][k]["correct_response_frames"]/max(1,b)
        criteria[k]={"silence_pass":all(v[k]==0 for v in idle.values()),
         "clean_retention":ratio,"clean_retention_pass":ratio>=.97,
         "unknown_pass":{f:m[k]["sequences_with_unsolicited_output"]<=15 for f,m in unknown.items()},
         "recovery_pass":{f:m[k]["clean_recovery"]>=285 for f,m in recovery.items()},
         "noisy_retention_vs_raw":{f:familiar[f][k]["correct_response_frames"]/max(1,familiar[f]["raw"]["correct_response_frames"]) for f in ("noise_015","noise_030")}}
    return {"experiment":"synthetic response eligibility, not natural speech","quiet_window":[START,END],
            "seeds":{"familiar":[s+offset for s in (13201,13211,13221)],"unknown":{f:s+offset for f,s in FAMILIES.items()},"recovery":{f:s+1000+offset for f,s in FAMILIES.items()}},
            "checkpoint_sha256":{n:hashlib.sha256((HERE/n).read_bytes()).hexdigest() for n in ("synthetic-weights.json","dialogue-synthetic-weights.json")},
            "familiar":familiar,"unknown":unknown,"recovery":recovery,"idle":idle,"criteria":criteria}

def fixture():
    import base64
    from waveform import residual
    config=json.loads((HERE/"waveform-config.json").read_text())
    old=waveform_fixture(config)
    x=np.zeros((T,FRAME),np.float32)
    x[old["nonzero_indices"]]=np.frombuffer(base64.b64decode(old["pcm_f32le"]),dtype="<f4").reshape(-1,FRAME)
    codec=load_weights(HERE/"synthetic-weights.json");p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
    z=(encode(codec,x).astype(np.float32)-LEVEL)/LEVEL
    s,q=residual(x,templates())
    novel=((s>config["residual_limit"])&~q)[None]
    results={}
    for name,reset in (("reset_idle",True),("context",False)):
        out,permit,veto,_=eligible_rollout(p,z[None],af,q[None],novel,reset_idle=reset)
        results[name]={"predictions":out[0].tolist(),"permit":permit[0].tolist(),"veto":veto[0].tolist()}
    return results

if __name__=="__main__":
    result=run()
    if len(sys.argv)>1:
        Path(sys.argv[1]).write_text(json.dumps(result,indent=2)+"\n")
        if len(sys.argv)>2:Path(sys.argv[2]).write_text(json.dumps(fixture(),separators=(",",":"))+"\n")
        if len(sys.argv)>3:Path(sys.argv[3]).write_text(json.dumps(run(context_guard=True),indent=2)+"\n")
    else:print(json.dumps(result,indent=2))
