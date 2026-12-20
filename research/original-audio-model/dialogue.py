"""Original causal, two-stream neural dialogue experiment.

This model learns an artificial 3-tone request/response protocol, not words,
natural language, or a cloned voice. It receives the learned codec tokens for
the user's current waveform frame and the assistant's previous output. The
training target is the next assistant acoustic symbol, including silence/yield.
No ASR, text tokens, pretrained weights or external APIs are used.
"""
from __future__ import annotations
import base64,json,time,sys
from pathlib import Path
import numpy as np
from codec import RATE,FRAME,LATENT,LEVEL,load_weights,encode,decode
HERE=Path(__file__).resolve().parent
T=48; H=48; NCLASS=4
SHAPES={"wx":(LATENT*2,H),"wh":(H,H),"b":(H,),"wo":(H,NCLASS),"bo":(NCLASS,)}
FORMAT="alfred-dual-audio-rnn-v1"

def teacher(user,wait=4):
    """Ground truth for an artificial acoustic protocol, not human timing."""
    out=np.zeros_like(user);pending=0;quiet=0;remaining=0;answer=0
    for t,k in enumerate(user):
        if k:
            pending=int(k);quiet=0;remaining=0;answer=0
        elif remaining:
            out[t]=answer;remaining-=1
        elif pending:
            quiet+=1
            if quiet>=wait:
                answer=pending;pending=0;remaining=4;out[t]=answer
    return out

def schedules(n,seed):
    rng=np.random.default_rng(seed);u=np.zeros((n,T),np.int64)
    for i in range(n):
        t=int(rng.integers(1,7));last=0
        while t<T-2:
            k=int(rng.integers(1,4))
            if last and rng.random()<.38:k=last
            length=int(rng.integers(2,8));u[i,t:min(t+length,T)]=k
            t+=length+int(rng.choice([1,2,3,4,5,6,8,10,12]));last=k
    target=np.stack([teacher(row) for row in u])
    return u,target

def make_bank(codec,seed,n=192):
    rng=np.random.default_rng(seed);t=np.arange(FRAME,dtype=np.float32)/RATE
    bank=[]
    for f in [0,130,300,550]:
        if f==0:a=np.zeros((n,FRAME),dtype=np.float32)
        else:
            freq=f*rng.uniform(.97,1.03,(n,1));phase=rng.uniform(0,2*np.pi,(n,1))
            a=rng.uniform(.3,.65,(n,1))*np.sin(2*np.pi*freq*t+phase)
            a+=rng.normal(0,.003,a.shape);a=np.clip(a,-1,1).astype(np.float32)
        bank.append((encode(codec,a).astype(np.float32)-LEVEL)/LEVEL)
    return np.stack(bank)

def responses(codec):
    t=np.arange(FRAME,dtype=np.float32)/RATE
    # Three different procedural response tones, represented by actual learned
    # codec packets rather than a text-to-speech service.
    wave=np.stack([np.zeros(FRAME,dtype=np.float32)]+[.5*np.sin(2*np.pi*f*t) for f in [165,350,620]])
    return encode(codec,wave)

def init(seed):
    rng=np.random.default_rng(seed);p={}
    for k,shape in SHAPES.items():
        p[k]=rng.normal(0,np.sqrt(2/sum(shape)),shape).astype(np.float32) if len(shape)==2 else np.zeros(shape,np.float32)
    # Moderately persistent recurrent state; all parameters still newly created.
    p["wh"]*=.75
    return p

def step(p,user_code,previous_code,state):
    x=np.concatenate((user_code,previous_code),axis=-1)
    h=np.tanh(x@p["wx"]+state@p["wh"]+p["b"])
    logits=h@p["wo"]+p["bo"]
    return h,logits

def train_step(p,user_features,target,agent_features,interrupt_weight=1.):
    batch=len(target)
    prev=np.concatenate((np.zeros((batch,1),np.int64),target[:,:-1]),axis=1)
    x=np.concatenate((user_features,agent_features[prev]),axis=2)
    weights=np.where(target==0,1.,2.).astype(np.float32)
    user_on=np.any(np.abs(user_features)>1e-6,axis=2)
    weights[(target==0)&(prev!=0)&user_on]=interrupt_weight
    states=[np.zeros((batch,H),np.float32)];probs=[]
    loss=0.
    for t in range(T):
        h=np.tanh(x[:,t]@p["wx"]+states[-1]@p["wh"]+p["b"])
        logits=h@p["wo"]+p["bo"];pr=np.exp(logits-logits.max(axis=1,keepdims=True));pr/=pr.sum(1,keepdims=True)
        states.append(h);probs.append(pr)
        w=weights[:,t]
        loss-=float(np.sum(w*np.log(pr[np.arange(batch),target[:,t]]+1e-9)))/(batch*T)
    g={k:np.zeros_like(v) for k,v in p.items()};carry=np.zeros_like(states[0])
    for t in range(T-1,-1,-1):
        dz=probs[t].copy();dz[np.arange(batch),target[:,t]]-=1
        dz*=weights[:,t,None]/(batch*T)
        g["wo"]+=states[t+1].T@dz;g["bo"]+=dz.sum(0)
        dh=(dz@p["wo"].T+carry)*(1-states[t+1]*states[t+1])
        g["wx"]+=x[:,t].T@dh;g["wh"]+=states[t].T@dh;g["b"]+=dh.sum(0)
        carry=dh@p["wh"].T
    norm=np.sqrt(sum(float(np.sum(a*a)) for a in g.values()))
    if norm>2:
        for k in g:g[k]*=2/norm
    return loss,g

def autoregressive(p,user_features,agent_features):
    batch=len(user_features);h=np.zeros((batch,H),np.float32);prev=np.zeros(batch,np.int64)
    out=np.zeros((batch,T),np.int64)
    for t in range(T):
        h,logits=step(p,user_features[:,t],agent_features[prev],h)
        prev=logits.argmax(axis=1);out[:,t]=prev
    return out

def evaluate(user,target,pred):
    speaking=target!=0
    # Yield rate on every user-active frame; false output during all target
    # silence and accuracy of the predicted acoustic response class.
    interrupt=(user!=0)&(np.concatenate((np.zeros((len(target),1),np.int64),target[:,:-1]),axis=1)!=0)
    onset=speaking&~np.concatenate((np.zeros((len(target),1),bool),speaking[:,:-1]),axis=1)
    return {"frame_accuracy":round(float(np.mean(pred==target)),4),
            "response_class_accuracy":round(float(np.mean(pred[speaking]==target[speaking])),4),
            "false_speech_on_target_silence":round(float(np.mean(pred[~speaking]!=0)),4),
            "interruptions":int(interrupt.sum()),
            "yield_on_interruption":round(float(np.mean(pred[interrupt]==0)),4),
            "exact_response_onset":round(float(np.mean(pred[onset]==target[onset])),4)}

def export(p,reply_codes,path):
    obj={"format":FORMAT,"training_data":"synthetic-tone-dialogues-only","hidden":H,"reply_codes":reply_codes.tolist(),
         "tensors":{k:{"shape":list(SHAPES[k]),"f32le":base64.b64encode(np.asarray(p[k],dtype="<f4").tobytes()).decode()} for k in SHAPES}}
    Path(path).write_text(json.dumps(obj,separators=(",",":"))+"\n")

def run(steps=900,output=HERE,codec_path=HERE/"synthetic-weights.json"):
    output=Path(output);output.mkdir(parents=True,exist_ok=True)
    codec=load_weights(codec_path);reply=responses(codec)
    af=(reply.astype(np.float32)-LEVEL)/LEVEL
    u,y=schedules(2800,4401);ut,yt=schedules(700,5502)
    rng=np.random.default_rng(6601)
    bank=make_bank(codec,6611);bt=make_bank(codec,7712)
    xt=bt[ut,rng.integers(0,bt.shape[1],ut.shape)]
    p=init(8801)
    untrained=evaluate(ut,yt,autoregressive(p,xt,af))
    baseline=evaluate(ut,yt,np.stack([teacher(row,wait=1) for row in ut]))
    def fit_one(interrupt_weight):
        p=init(8801);rng=np.random.default_rng(6602)
        m={k:np.zeros_like(v) for k,v in p.items()};v={k:np.zeros_like(a) for k,a in p.items()};start=time.perf_counter()
        for s in range(1,steps+1):
            ids=rng.integers(0,len(u),80);ur=u[ids];yr=y[ids]
            x=bank[ur,rng.integers(0,bank.shape[1],ur.shape)]
            loss,g=train_step(p,x,yr,af,interrupt_weight)
            if not np.isfinite(loss):raise RuntimeError("Training diverged")
            lr=.003*(.3+.7*(1+np.cos(np.pi*s/steps))/2)
            for k in p:
                m[k]=.9*m[k]+.1*g[k];v[k]=.999*v[k]+.001*g[k]*g[k]
                p[k]-=lr*m[k]/(1-.9**s)/(np.sqrt(v[k]/(1-.999**s))+1e-8)
            if s%200==0:print("interrupt weight",interrupt_weight,"step",s,"loss",round(loss,5),flush=True)
        return p,round(time.perf_counter()-start,3)
    standard,_=fit_one(1.)
    standard_metrics=evaluate(ut,yt,autoregressive(standard,xt,af))
    p,training_seconds=fit_one(10.)
    trained=evaluate(ut,yt,autoregressive(p,xt,af))
    sample=decode(codec,reply)
    assert np.isfinite(sample).all()
    assert trained["frame_accuracy"]>untrained["frame_accuracy"]+.15
    assert trained["false_speech_on_target_silence"]<baseline["false_speech_on_target_silence"]
    assert trained["yield_on_interruption"]>=standard_metrics["yield_on_interruption"]
    export(p,reply,output/"dialogue-synthetic-weights.json")
    result={"experiment":"artificial tone dialogue; no language or human voice", "parameters":sum(z.size for z in p.values()),"train_sequences":len(u),"test_sequences":len(ut),"frames_per_sequence":T,"steps":steps,"training_seconds":training_seconds,"ordinary_neural_loss":standard_metrics,"interrupt_loss_weight":10.,"untrained":untrained,"naive_immediate_endpointer":baseline,"trained":trained}
    (output/"dialogue-results.json").write_text(json.dumps(result,indent=2)+"\n")
    # Numeric, synthetic stream fixture for JS recurrent inference parity.
    hidden=np.zeros((1,H),np.float32);prev=np.zeros(1,np.int64);tokens=[];pred=[];logits=[]
    for i in range(T):
        uc=np.rint(xt[0,i]*LEVEL+LEVEL).astype(np.uint8)
        hidden,logit=step(p,xt[0,i:i+1],af[prev],hidden);prev=logit.argmax(axis=1)
        tokens.append(uc.tolist());pred.append(int(prev[0]));logits.append(logit[0].tolist())
    (output/"dialogue-parity.json").write_text(json.dumps({"user_tokens":tokens,"predictions":pred,"logits":logits},separators=(",",":"))+"\n")
    print(json.dumps(result,indent=2))
    return result

if __name__=="__main__":run(output=Path(sys.argv[1]) if len(sys.argv)>1 else HERE,codec_path=Path(sys.argv[2]) if len(sys.argv)>2 else HERE/"synthetic-weights.json")
