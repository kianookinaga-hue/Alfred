"""Original neural parametric acoustic model + procedural source/filter vocoder.
The labels are synthetic phonetic specifications, NOT another speaker's recordings.
No pretrained TTS, external speaker likeness, or voice-cloning model."""
import wave
import numpy as np
from scipy.signal import lfilter
from neural import MLP,seed,save,mlp_from_checkpoint
RATE=16000
# F1/F2/F3 (Hz), duration (seconds), voiced fraction, amplitude, noise fraction.
PHONES={
 "AE":(730,1720,2410,.15,1,.8,.02),"AH":(610,1180,2500,.12,1,.72,.03),
 "EH":(530,1850,2480,.13,1,.8,.02),"IH":(390,1990,2550,.12,1,.72,.02),
 "IY":(300,2250,3000,.15,1,.8,.01),"OW":(430,820,2470,.17,1,.75,.02),
 "AA":(730,1100,2450,.15,1,.8,.02),"UH":(430,1020,2250,.12,1,.72,.02),
 "L":(380,1300,2600,.08,1,.45,.03),"R":(310,1250,1650,.10,1,.55,.04),
 "M":(260,1050,2150,.10,1,.4,.06),"N":(270,1650,2450,.09,1,.43,.06),
 "F":(950,2350,3700,.09,0,.18,.9),"V":(900,2350,3700,.08,.5,.24,.75),
 "S":(1000,3400,4800,.10,0,.24,1),"Z":(1000,3400,4550,.09,.5,.28,.86),
 "H":(650,1500,2600,.08,0,.13,.9),"SH":(700,2100,3200,.11,0,.24,.95),
 "D":(440,1700,2600,.065,.55,.26,.55),"T":(650,2700,4200,.07,0,.24,.95),
 "K":(700,1700,3600,.075,0,.25,.95),"G":(430,1500,2750,.075,.6,.3,.5),
 "B":(380,1250,2550,.07,.65,.32,.50),"P":(550,1700,3900,.07,0,.24,.9),
 "W":(330,720,2400,.09,1,.5,.03),"Y":(280,2200,2950,.09,1,.5,.03),
 "PAUSE":(500,1500,2500,.11,0,0,0)
}
NAMES=list(PHONES)
LEXICON={"alfred":"AE L F R AH D","is":"IH Z","ready":"R EH D IY","hello":"H EH L OW",
 "sir":"S AH R","good":"G UH D","morning":"M OW R N IH NG","i":"AA IY","am":"AE M",
 "here":"H IH R","at":"AE T","your":"Y OW R","service":"S AH R V IH S","thank":"T AE N K",
 "you":"Y IY","yes":"Y EH S","no":"N OW","wait":"W EH T","stop":"S T AA P",
 "listen":"L IH S AH N","please":"P L IY Z","system":"S IH S T AH M","online":"AA N L AA IY N"}
LEXICON["morning"]="M OW R N IH N"
SCALE=np.array([1000,3000,5000,.2,1,1,1],np.float32)
def examples(rng,n):
    x=[];y=[]
    for k,phone in enumerate(NAMES):
        base=np.array(PHONES[phone],np.float32)
        for _ in range(n):
            pace=rng.uniform(.8,1.2);stress=rng.uniform(.8,1.2)
            inp=np.zeros(len(NAMES)+2,np.float32);inp[k]=1;inp[-2:]=pace,stress
            target=base.copy()
            if phone!="PAUSE":
                target[:3]*=1+rng.normal(0,.013,3)
                target[3]*=pace;target[5]*=stress
            x.append(inp);y.append(target/SCALE)
    return np.stack(x),np.stack(y)
def train_model(path):
    rng=seed(303);x,y=examples(rng,45);tx,ty=examples(rng,12)
    m=MLP(len(NAMES)+2,32,7,rng);initial=float(np.mean((m.predict(tx)-ty)**2))
    m.train(x,y,rng,epochs=150,batch=64,lr=.003,task="regression")
    final=float(np.mean((m.predict(tx)-ty)**2));save(path,m.p,phones=NAMES,scale=SCALE)
    err=np.mean(np.abs((m.predict(tx)-ty)*SCALE),axis=0)
    return {"architecture":"neural phoneme acoustic parameter predictor plus original DSP vocoder","parameters":sum(v.size for v in m.p.values()),"train_examples":len(x),"heldout_examples":len(tx),"initial_scaled_mse":round(initial,6),"heldout_scaled_mse":round(final,6),"mean_formant_error_hz":round(float(err[:3].mean()),2),"mean_duration_error_ms":round(float(err[3]*1000),2)}
def resonator(x,f,bw):
    f=min(max(f,90),RATE/2-400);r=np.exp(-np.pi*bw/RATE);theta=2*np.pi*f/RATE
    y=lfilter([1-r],[1,-2*r*np.cos(theta),r*r],x)
    y/=max(1e-6,np.max(np.abs(y)))
    return y
def speak(path,text,out):
    model,d=mlp_from_checkpoint(path);phones=list(d["phones"])
    import re
    words=re.findall(r"[a-z]+",text.lower());seq=[]
    if not words or len(words)>30:raise ValueError("Use 1–30 vocabulary words.")
    for word in words:
        if word not in LEXICON:raise ValueError("Unknown prototype voice word: "+word)
        seq+=LEXICON[word].split()+["PAUSE"]
    rng=seed(404);pieces=[];pitch=118;phase=0
    for i,phone in enumerate(seq):
        inp=np.zeros(len(phones)+2,np.float32);inp[phones.index(phone)]=1;inp[-2:]=1,1+.05*np.sin(i*.7)
        f1,f2,f3,duration,voiced,amplitude,noise=model.predict(inp[None,:])[0]*d["scale"]
        duration=float(np.clip(duration,.045,.23));n=int(RATE*duration)
        if phone=="PAUSE":pieces.append(np.zeros(n,np.float32));continue
        t=np.arange(n)/RATE;freq=pitch*(1+.03*np.sin(i*.6)-.015*t/duration)
        phase_array=phase+2*np.pi*np.cumsum(freq)/RATE;phase=float(phase_array[-1]%(2*np.pi))
        # Glottal-like source; distinct filtered aspiration/noise path.
        source=sum(np.sin(h*phase_array)/h**1.25 for h in range(1,24))
        noisy=rng.normal(0,1,n);voiced=float(np.clip(voiced,0,1));noise=float(np.clip(noise,0,1))
        exc=source*voiced+noisy*(noise+.025)
        audio=.52*resonator(exc,f1,85)+.32*resonator(exc,f2,120)+.16*resonator(exc,f3,180)
        edge=max(1,min(n//3,180));envelope=np.ones(n);envelope[:edge]=np.linspace(0,1,edge);envelope[-edge:]=np.linspace(1,0,edge)
        pieces.append((audio*envelope*np.clip(amplitude,0,.9)*.65).astype(np.float32))
    data=np.concatenate(pieces)
    with wave.open(str(out),"wb") as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(RATE);w.writeframes((np.clip(data,-1,1)*32767).astype("<i2").tobytes())
    return {"seconds":round(len(data)/RATE,3),"peak":round(float(abs(data).max()),4),"words":len(words),"note":"experimental synthetic voice; intelligibility not independently validated"}
