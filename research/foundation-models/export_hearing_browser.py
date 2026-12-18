"""Export only the original trained acoustic model, never personal audio."""
import base64,json
from pathlib import Path
import numpy as np
here=Path(__file__).resolve().parent
with np.load(here/"checkpoints/hearing.npz",allow_pickle=False) as d:
    vals={k:base64.b64encode(np.asarray(d[k],dtype="<f4").ravel().tobytes()).decode("ascii") for k in ("w1","b1","w2","b2","mean","std")}
    metadata={"labels":d["labels"].tolist(),"input":int(d["w1"].shape[0]),"hidden":int(d["w1"].shape[1]),"version":"foundation-hearing-v1"}
out="// Generated from our trained research checkpoint. Float32 little-endian, no private data.\n"
out+="const decode=s=>{const a=Uint8Array.from(atob(s),c=>c.charCodeAt(0));const v=new DataView(a.buffer);return Float32Array.from({length:a.length/4},(_,i)=>v.getFloat32(i*4,true));};\n"
out+="export const HEARING_MODEL={..."+json.dumps(metadata,separators=(",",":"))+","+",".join(k+":decode("+json.dumps(v)+")" for k,v in vals.items())+"};\n"
(here.parents[1]/"hearing-model-v1.js").write_text(out)
