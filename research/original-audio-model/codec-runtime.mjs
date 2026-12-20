// Standalone original audio-to-token codec. No network requests or browser TTS.
// Load only synthetic research weights. Not included in production assets.
export const SAMPLE_RATE=24000,FRAME=480,LATENT=16,HIDDEN=96,LEVEL=7;
export const SHAPES=Object.freeze({w1:[FRAME,HIDDEN],b1:[HIDDEN],w2:[HIDDEN,LATENT],b2:[LATENT],w3:[LATENT,HIDDEN],b3:[HIDDEN],w4:[HIDDEN,FRAME],b4:[FRAME]});
export function loadCodecWeights(obj){
 if(obj?.format!=="alfred-neural-codec-v1"||obj.sample_rate!==SAMPLE_RATE||obj.frame_samples!==FRAME||obj.latent!==LATENT||obj.bits_per_frame!==64||obj.training_data!=="synthetic-only"||Object.keys(obj.tensors||{}).length!==Object.keys(SHAPES).length)throw Error("Unsupported synthetic codec checkpoint");
 const p={};
 for(const [key,shape] of Object.entries(SHAPES)){
  const entry=obj.tensors[key],count=shape.reduce((a,b)=>a*b,1);
  if(!entry||JSON.stringify(entry.shape)!==JSON.stringify(shape)||typeof entry.f32le!=="string"||entry.f32le.length!==Math.ceil(count*4/3)*4)throw Error("Invalid tensor "+key);
  const raw=atob(entry.f32le);
  if(raw.length!==count*4)throw Error("Invalid tensor bytes");
  const bytes=Uint8Array.from(raw,x=>x.charCodeAt(0)),view=new DataView(bytes.buffer),a=new Float32Array(count);
  for(let i=0;i<count;i++){a[i]=view.getFloat32(i*4,true);if(!Number.isFinite(a[i]))throw Error("Nonfinite tensor")}
  p[key]=a;
 }
 return p;
}
function layer(x,w,b,outSize){
 const out=new Float32Array(outSize);
 // The entire operation is one bounded frame, never accesses future samples.
 for(let j=0;j<outSize;j++){let v=b[j];for(let i=0;i<x.length;i++)v+=x[i]*w[i*outSize+j];out[j]=Math.tanh(v)}
 return out;
}
function token(z){
 const value=z*LEVEL,lo=Math.floor(value),f=value-lo;
 // NumPy rint uses round-to-nearest-even, including exactly half a level.
 const q=f<.5?lo:f>.5?lo+1:lo%2===0?lo:lo+1;
 return Math.max(0,Math.min(2*LEVEL,q+LEVEL));
}
export class OriginalAudioCodec{
 constructor(checkpoint){this.p=loadCodecWeights(checkpoint)}
 encode(frame){
  if(!(frame instanceof Float32Array)||frame.length!==FRAME||frame.some(x=>!Number.isFinite(x)||Math.abs(x)>1.001))throw Error("Expected one finite normalized 24kHz PCM frame");
  const p=this.p,h=layer(frame,p.w1,p.b1,HIDDEN),z=layer(h,p.w2,p.b2,LATENT);
  return Uint8Array.from(z,token);
 }
 decode(codes){
  if(!(codes instanceof Uint8Array)||codes.length!==LATENT||codes.some(x=>x>2*LEVEL))throw Error("Invalid audio tokens");
  const p=this.p,q=Float32Array.from(codes,x=>(x-LEVEL)/LEVEL),h=layer(q,p.w3,p.b3,HIDDEN);
  return layer(h,p.w4,p.b4,FRAME);
 }
 pack(codes){
  if(!(codes instanceof Uint8Array)||codes.length!==LATENT||codes.some(x=>x>2*LEVEL))throw Error("Invalid audio tokens");
  return Uint8Array.from({length:LATENT/2},(_,i)=>(codes[2*i]<<4)|codes[2*i+1]);
 }
 unpack(data){
  if(!(data instanceof Uint8Array)||data.length!==LATENT/2)throw Error("Invalid audio token packet");
  const codes=new Uint8Array(LATENT);
  for(let i=0;i<data.length;i++){codes[i*2]=data[i]>>4;codes[i*2+1]=data[i]&15}
  if(codes.some(x=>x>2*LEVEL))throw Error("Reserved audio token");
  return codes;
 }
}
