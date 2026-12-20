"""Original causal neural waveform codec, research only.

All weights are initialized locally; no speech API or pretrained model. A frame
is independently mapped to a discrete 16-value latent using a straight-through
4-bit quantizer, then reconstructed by a neural decoder. This is a codec, not
a natural-language model or a production voice clone.
"""
from __future__ import annotations
import base64
import json
from pathlib import Path
import numpy as np

RATE = 24_000
FRAME = 480              # 20 ms, no future frames
HIDDEN = 96
LATENT = 16
LEVEL = 7                # 15 signed levels, stored in four bits
BITS_PER_FRAME = LATENT * 4
BITRATE = BITS_PER_FRAME * RATE // FRAME
SHAPES = {"w1": (FRAME,HIDDEN), "b1": (HIDDEN,), "w2": (HIDDEN,LATENT),
          "b2": (LATENT,), "w3": (LATENT,HIDDEN), "b3": (HIDDEN,),
          "w4": (HIDDEN,FRAME), "b4": (FRAME,)}
FORMAT = "alfred-neural-codec-v1"

def init(seed: int) -> dict[str,np.ndarray]:
    rng = np.random.default_rng(seed)
    return {name:(rng.normal(0, np.sqrt(2/(shape[0]+shape[1])), shape).astype(np.float32)
                  if len(shape)==2 else np.zeros(shape,dtype=np.float32))
            for name,shape in SHAPES.items()}

def validate_frames(x):
    a=np.asarray(x,dtype=np.float32)
    if a.ndim!=2 or a.shape[1]!=FRAME or not len(a) or not np.isfinite(a).all():
        raise ValueError("expected finite 24 kHz PCM frames of exactly 480 samples")
    if np.max(np.abs(a))>1.001: raise ValueError("PCM must be normalized")
    return a

def encode(params,x):
    x=validate_frames(x)
    h=np.tanh(x@params["w1"]+params["b1"])
    z=np.tanh(h@params["w2"]+params["b2"])
    return (np.rint(z*LEVEL).astype(np.int8)+LEVEL).astype(np.uint8)

def decode(params,codes):
    c=np.asarray(codes)
    if c.ndim!=2 or c.shape[1]!=LATENT or not len(c) or not np.issubdtype(c.dtype,np.integer) or np.any(c<0) or np.any(c>2*LEVEL):
        raise ValueError("invalid four-bit codec tokens")
    q=(c.astype(np.float32)-LEVEL)/LEVEL
    h=np.tanh(q@params["w3"]+params["b3"])
    return np.tanh(h@params["w4"]+params["b4"])

def pack(codes):
    c=np.asarray(codes)
    if c.ndim!=2 or c.shape[1]!=LATENT or not np.issubdtype(c.dtype,np.integer) or np.any(c<0) or np.any(c>2*LEVEL):
        raise ValueError("invalid codec tokens")
    c=c.astype(np.uint8)
    return ((c[:,::2]<<4)|c[:,1::2]).tobytes()

def unpack(payload):
    if not payload or len(payload)%(LATENT//2): raise ValueError("invalid payload size")
    b=np.frombuffer(payload,dtype=np.uint8).reshape(-1,LATENT//2)
    c=np.empty((len(b),LATENT),dtype=np.uint8);c[:,::2]=b>>4;c[:,1::2]=b&15
    if np.any(c>2*LEVEL):raise ValueError("reserved codec token")
    return c

def reconstruct(params,x):
    return decode(params,encode(params,x))

def loss_grad(p,x):
    # Straight-through estimator: use quantized latents in the forward pass and
    # pass the decoder gradient through quantization to train the encoder.
    h1=np.tanh(x@p["w1"]+p["b1"])
    z=np.tanh(h1@p["w2"]+p["b2"]);q=np.rint(z*LEVEL)/LEVEL
    h3=np.tanh(q@p["w3"]+p["b3"]);y=np.tanh(h3@p["w4"]+p["b4"])
    err=y-x
    dy=(2.0/err.size)*err*(1-y*y)
    dh3=(dy@p["w4"].T)*(1-h3*h3)
    dz=(dh3@p["w3"].T)*(1-z*z)
    dh1=(dz@p["w2"].T)*(1-h1*h1)
    g={"w4":h3.T@dy,"b4":dy.sum(0),"w3":q.T@dh3,"b3":dh3.sum(0),
       "w2":h1.T@dz,"b2":dz.sum(0),"w1":x.T@dh1,"b1":dh1.sum(0)}
    return float(np.mean(err*err)),g

def fit(params,train,steps=1600,batch=96,seed=20261220,lr=.002,bias_free=True):
    x=validate_frames(train);rng=np.random.default_rng(seed)
    m={k:np.zeros_like(v) for k,v in params.items()}
    v={k:np.zeros_like(a) for k,a in params.items()}
    losses=[]
    for t in range(1,steps+1):
        sample=x[rng.integers(0,len(x),batch)]
        loss,g=loss_grad(params,sample)
        if not np.isfinite(loss):raise RuntimeError("training diverged")
        step_lr=lr*(.25+.75*(1+np.cos(np.pi*t/steps))/2)
        for k in params:
            if bias_free and k.startswith("b"):continue
            m[k]=.9*m[k]+.1*g[k];v[k]=.999*v[k]+.001*g[k]*g[k]
            params[k]-=step_lr*(m[k]/(1-.9**t))/(np.sqrt(v[k]/(1-.999**t))+1e-8)
        if t==1 or t%200==0 or t==steps:losses.append({"step":t,"batch_mse":round(loss,8)})
    return losses

def export_weights(params,path):
    # Float32 little-endian, deterministic JSON; only learned synthetic weights.
    obj={"format":FORMAT,"sample_rate":RATE,"frame_samples":FRAME,"latent":LATENT,
         "bits_per_frame":BITS_PER_FRAME,"training_data":"synthetic-only",
         "tensors":{k:{"shape":list(SHAPES[k]),"f32le":base64.b64encode(np.asarray(params[k],dtype="<f4").tobytes()).decode("ascii")} for k in SHAPES}}
    Path(path).write_text(json.dumps(obj,separators=(",",":"))+"\n")

def load_weights(path):
    obj=json.loads(Path(path).read_text())
    if obj.get("format")!=FORMAT or obj.get("sample_rate")!=RATE or obj.get("frame_samples")!=FRAME or obj.get("latent")!=LATENT or obj.get("bits_per_frame")!=BITS_PER_FRAME or obj.get("training_data")!="synthetic-only":raise ValueError("incompatible weights")
    tensors=obj.get("tensors",{})
    if set(tensors)!=set(SHAPES):raise ValueError("unexpected tensor set")
    out={}
    for k,shape in SHAPES.items():
        item=tensors[k]
        if tuple(item["shape"])!=shape:raise ValueError("unexpected tensor shape")
        a=np.frombuffer(base64.b64decode(item["f32le"],validate=True),dtype="<f4")
        if a.size!=int(np.prod(shape)) or not np.isfinite(a).all():raise ValueError("invalid tensor")
        out[k]=a.reshape(shape).copy()
    return out
