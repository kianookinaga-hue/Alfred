"""Limited vocabulary neural speech recognition trained on synthetic speech.
No pretrained ASR weights. Flite is used ONLY to generate labeled training audio."""
import subprocess, wave, io
import numpy as np
from neural import MLP,seed,save,mlp_from_checkpoint,softmax
LABELS=["alfred","stop","wait","continue","yes","no","calendar","notes","unknown","silence"]
WORDS=LABELS[:8]
TRAIN_VOICES=["kal","awb","rms","kal16"];TEST_VOICE="slt"
def synth(text,voice):
    # Fixed, internally authored words only; no shell.
    cmd=["ffmpeg","-v","error","-f","lavfi","-i",f"flite=text='{text}':voice={voice}","-ar","16000","-ac","1","-f","s16le","-"]
    return np.frombuffer(subprocess.run(cmd,capture_output=True,check=True,timeout=8).stdout,dtype="<i2").astype(np.float32)/32768
def augment(x,rng):
    speed=rng.uniform(.72,1.34);n=max(1,int(len(x)/speed));t=np.linspace(0,len(x)-1,n)
    x=np.interp(t,np.arange(len(x)),x).astype(np.float32)*rng.uniform(.55,1.3)
    x=np.pad(x,(int(rng.integers(0,2400)),int(rng.integers(0,1600))))
    return np.clip(x+rng.normal(0,rng.uniform(.0005,.012),len(x)),-1,1).astype(np.float32)
def features(audio,rate=16000):
    if rate!=16000:
        audio=np.interp(np.linspace(0,len(audio)-1,max(1,int(len(audio)*16000/rate))),np.arange(len(audio)),audio)
    audio=np.asarray(audio,np.float32)
    if not len(audio):audio=np.zeros(1600,np.float32)
    # Trim only leading/trailing low-energy audio using a short-window envelope.
    block=160;pad=np.pad(audio,(0,(-len(audio))%block)).reshape(-1,block)
    energy=np.sqrt((pad*pad).mean(1));active=np.flatnonzero(energy>max(.012,float(energy.max())*.07))
    if len(active):audio=audio[max(0,(active[0]-2)*block):min(len(audio),(active[-1]+3)*block)]
    length=400;hop=160
    if len(audio)<length:audio=np.pad(audio,(0,length-len(audio)))
    windows=np.lib.stride_tricks.sliding_window_view(audio,length)[::hop]
    spectrum=np.abs(np.fft.rfft(windows*np.hanning(length),512))**2
    # Fixed log-spaced, overlapping triangular filters.
    hz=np.fft.rfftfreq(512,1/16000);edges=np.geomspace(70,7800,26)
    filters=np.stack([np.maximum(0,np.minimum((hz-a)/(b-a),(c-hz)/(c-b))) for a,b,c in zip(edges,edges[1:],edges[2:])],axis=1)
    mel=np.log(np.maximum(spectrum@filters,1e-3))
    # Relative spectral envelope is less sensitive to recording level and voice.
    mel-=mel.mean(axis=1,keepdims=True)
    mel=np.clip(mel,-9,9)
    # Time-normalized spectrogram plus duration/energy features.
    grid=np.linspace(0,len(mel)-1,18)
    out=np.stack([np.interp(grid,np.arange(len(mel)),mel[:,k]) for k in range(mel.shape[1])],axis=1)
    out=np.concatenate([out.ravel(),[min(len(audio)/16000,2),float(np.sqrt(np.mean(audio*audio))),float(np.max(np.abs(audio)))]]).astype(np.float32)
    return out
def dataset(voices,rng,count):
    xs=[];ys=[]
    for voice in voices:
        for label in WORDS+["unknown"]:
            words=[label] if label!="unknown" else ["hello","tomorrow","phone","weather","maybe","seven"]
            for word in words:
                x=synth(word,voice)
                for _ in range(count if label!="unknown" else max(3,count//4)):xs.append(features(augment(x,rng)));ys.append(LABELS.index(label))
        for _ in range(count):
            x=rng.normal(0,rng.uniform(0,.014),int(rng.integers(3500,15000))).astype(np.float32)
            xs.append(features(x));ys.append(LABELS.index("silence"))
    return np.stack(xs),np.array(ys)
def train_model(path):
    rng=seed(202);x,y=dataset(TRAIN_VOICES,rng,28);tx,ty=dataset([TEST_VOICE],rng,20)
    means=x.mean(0);std=np.maximum(x.std(0),.05);x=(x-means)/std;tx=(tx-means)/std
    model=MLP(x.shape[1],64,len(LABELS),rng)
    model.train(x,y,rng,epochs=82,batch=64,lr=.0018)
    pred=model.predict(tx).argmax(1);save(path,model.p,mean=means,std=std,labels=LABELS)
    return {"architecture":"neural keyword acoustic classifier","parameters":sum(v.size for v in model.p.values()),"train_clips":len(y),"heldout_clips":len(ty),"heldout_voice":TEST_VOICE,"heldout_accuracy":round(float((pred==ty).mean()),4),"per_label_accuracy":{l:round(float((pred[ty==i]==i).mean()),3) for i,l in enumerate(LABELS)}}
def recognize(path,audio,rate=16000):
    model,d=mlp_from_checkpoint(path);x=(features(audio,rate)-d["mean"])/d["std"];p=softmax(model.predict(x[None,:]))[0];i=int(p.argmax())
    return {"word":str(d["labels"][i]) if p[i]>=.65 else "uncertain","score":round(float(p[i]),4),"note":"synthetic-training prototype; not speaker authentication or continuous dictation"}
def read_wav(path):
    with wave.open(str(path),"rb") as w:
        if w.getsampwidth()!=2:raise ValueError("Use 16-bit PCM WAV")
        data=np.frombuffer(w.readframes(w.getnframes()),"<i2").astype(np.float32)/32768
        return data.reshape(-1,w.getnchannels()).mean(1),w.getframerate()
