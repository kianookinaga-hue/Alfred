"""Noise-aware template hypothesis score. Synthetic research only."""
from __future__ import annotations
import json,sys,hashlib
from pathlib import Path
import numpy as np
from codec import FRAME,RATE,LEVEL,LATENT,load_weights,encode
from dialogue import T,schedules,teacher
from metacognition import HERE,load_dialogue,metrics,unknown_metrics
from novelty import recovery_metrics
from waveform import templates,familiar_bank,unknown_bank,residual,FAMILIES
from response_eligibility import eligible_rollout

NOISES=(.003,.015,.030)
CAL_SEEDS=(18101,18102,18103)
FREQS=np.arange(100,905,5)

def residual_basis():
    t=np.arange(FRAME)/RATE
    rows=[]
    for f in FREQS:
        s=np.sin(2*np.pi*f*t);c=np.cos(2*np.pi*f*t)
        s/=np.linalg.norm(s);c-=s*np.dot(c,s);c/=np.linalg.norm(c)
        rows.extend((s,c))
    return np.stack(rows)

def scores(wave,basis,extra):
    a=np.asarray(wave)
    if a.shape[-1:]!=(FRAME,) or not np.isfinite(a).all() or np.max(np.abs(a))>1.001:
        raise ValueError("Expected finite normalized 24 kHz PCM")
    shape=a.shape[:-1];flat=a.reshape(-1,FRAME).astype(np.float64)
    result=np.empty((len(flat),3),np.float64);quiet=np.all(flat==0,axis=1)
    b=basis.reshape(-1,2,FRAME)
    for i in range(0,len(flat),256):
        x=flat[i:i+256];proj=(x@basis.T).reshape(len(x),-1,2)
        power=(proj**2).sum(2);pick=power.argmax(1);rows=np.arange(len(x))
        fit=(proj[rows,pick,:,None]*b[pick]).sum(1);r=x-fit
        var=np.maximum((np.diff(r,n=2,axis=1)**2).mean(1)/6,1e-12)
        coherence=((r@extra.T).reshape(len(x),-1,2)**2).sum(2).max(1)
        result[i:i+len(x)]=np.column_stack((power[rows,pick]/(FRAME*var),(r*r).mean(1)/var,coherence/var))
    return result.reshape(*shape,3),quiet.reshape(shape)

def calibration(b,e):
    values=np.concatenate([scores(familiar_bank(seed,1024,n)[1:],b,e)[0].reshape(-1,3) for seed,n in zip(CAL_SEEDS,NOISES)])
    limits=np.array([np.quantile(values[:,0],.001),np.quantile(values[:,1],.999),np.quantile(values[:,2],.999)])
    return limits,{"seeds":CAL_SEEDS,"frames":len(values),"min_primary_snr":float(limits[0]),"max_residual_ratio":float(limits[1]),"max_coherent_residual":float(limits[2])}

def novel(sc,q,limits):
    return ((sc[...,0]<limits[0])|(sc[...,1]>limits[1])|(sc[...,2]>limits[2]))&~q

def add_noise(bank,seed,sd,colored=False):
    a=bank.copy();rng=np.random.default_rng(seed);noise=rng.normal(0,sd,a[1:].shape)
    if colored:
        # Simple AR(1) colored noise, normalized to approximately target variance.
        for i in range(1,FRAME):noise[...,i]=.85*noise[...,i-1]+np.sqrt(1-.85**2)*noise[...,i]
    a[1:]=np.clip(a[1:]+noise,-1,1);return a

def data(codec,bank,b,e,u,rng,limits,oldlimit):
    x=(encode(codec,bank.reshape(-1,FRAME)).reshape(*bank.shape[:2],LATENT).astype(np.float32)-LEVEL)/LEVEL
    sc,q=scores(bank,b,e);old,_=residual(bank,b)
    i=rng.integers(0,bank.shape[1],u.shape)
    return x[u,i],q[u,i],((old>oldlimit)&~q)[u,i],novel(sc,q,limits)[u,i]

def run():
    b=templates();e=residual_basis();limits,cal=calibration(b,e)
    codec=load_weights(HERE/"synthetic-weights.json");p,af=load_dialogue(HERE/"dialogue-synthetic-weights.json")
    oldlimit=json.loads((HERE/"waveform-config.json").read_text())["residual_limit"]
    def predictions(d):
        x,q,old,new=d
        for name,v in (("raw_context",np.zeros_like(q)),("previous",old),("noise_aware",new)):
            out,_,_,held=eligible_rollout(p,x,af,q,v,reset_idle=False)
            yield name,out,held
    familiar={};unknown={};recovery={};seeds={}
    for name,seed,n,colored in (("clean",18201,.003,False),("noise_015",18211,.015,False),("noise_030",18221,.03,False),("colored_015",18231,.015,True)):
        u,y=schedules(600,seed);bank=familiar_bank(seed+1,256,.003 if colored else n)
        if colored:bank=add_noise(bank,seed+3,n,True)
        d=data(codec,bank,b,e,u,np.random.default_rng(seed+2),limits,oldlimit)
        familiar[name]={k:metrics(u,y,o,h) for k,o,h in predictions(d)};seeds[name]=seed
    for j,f in enumerate(FAMILIES):
        for i,n in enumerate((0.,.015,.030)):
            name=f+("_noise_"+str(round(n*1000)) if i else "");seed=18301+j*100+i*10;seeds[name]=seed
            u,_=schedules(300,seed);bank=unknown_bank(f,seed+1)
            if n:bank=add_noise(bank,seed+3,n)
            d=data(codec,bank,b,e,u,np.random.default_rng(seed+2),limits,oldlimit)
            unknown[name]={k:unknown_metrics(o,h) for k,o,h in predictions(d)}
        seed=19001+j*100;seeds["recovery_"+f]=seed
        rng=np.random.default_rng(seed);u=np.zeros((300,T),np.int64)
        u[:,2:8]=rng.integers(1,4,(len(u),1));u[:,16:22]=rng.integers(1,4,(len(u),1))
        valid=u.copy();valid[:,:16]=0;y=np.stack([teacher(v) for v in valid])
        d=data(codec,familiar_bank(seed+2),b,e,u,rng,limits,oldlimit)
        before=data(codec,unknown_bank(f,seed+1),b,e,u[:,:16],rng,limits,oldlimit)
        for a,z in zip(d,before):a[:,:16]=z
        recovery[f]={k:recovery_metrics(u,y,o) for k,o,h in predictions(d)}
    x=np.zeros((1,512,LATENT),np.float32);q=np.ones((1,512),bool);v=np.zeros_like(q)
    silence={k:int((o!=0).sum()) for k,o,h in predictions((x,q,v,v))}
    ratio={name:m["noise_aware"]["correct_response_frames"]/max(1,m["raw_context"]["correct_response_frames"]) for name,m in familiar.items()}
    criteria={"familiar_retention":ratio,"familiar_pass":{k:v>=.97 for k,v in ratio.items()},"unknown_pass":{k:m["noise_aware"]["sequences_with_unsolicited_output"]<=15 for k,m in unknown.items()},"recovery_pass":{k:m["noise_aware"]["clean_recovery"]>=285 for k,m in recovery.items()},"silence_pass":silence["noise_aware"]==0}
    return {"experiment":"noise-aware synthetic eligibility; not speech","calibration":cal,"seeds":seeds,"checkpoint_sha256":{n:hashlib.sha256((HERE/n).read_bytes()).hexdigest() for n in ("synthetic-weights.json","dialogue-synthetic-weights.json")},"familiar":familiar,"unknown":unknown,"recovery":recovery,"silence":silence,"criteria":criteria}

if __name__=="__main__":
    result=run()
    if len(sys.argv)>1:Path(sys.argv[1]).write_text(json.dumps(result,indent=2)+"\n")
    else:print(json.dumps(result,indent=2))
