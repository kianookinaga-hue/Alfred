// Direct acoustic token sequence model trained on a synthetic tone protocol.
// Not a language model or a human voice generator, never loaded by live Alfred.
import {OriginalAudioCodec,FRAME,LATENT} from "./codec-runtime.mjs";
const H=48,NCLASS=4,LEVEL=7;
const SHAPES={wx:[LATENT*2,H],wh:[H,H],b:[H],wo:[H,NCLASS],bo:[NCLASS]};
function audioCodes(a){
 if(!(a instanceof Uint8Array)||a.length!==LATENT||a.some(v=>v>2*LEVEL))throw Error("Invalid acoustic codes");
 return Float32Array.from(a,v=>(v-LEVEL)/LEVEL);
}
function load(obj){
 if(obj?.format!=="alfred-dual-audio-rnn-v1"||obj.training_data!=="synthetic-tone-dialogues-only"||obj.hidden!==H||!Array.isArray(obj.reply_codes)||obj.reply_codes.length!==NCLASS||Object.keys(obj.tensors||{}).length!==Object.keys(SHAPES).length)throw Error("Unsupported acoustic sequence checkpoint");
 const p={};for(const [key,shape] of Object.entries(SHAPES)){
  const entry=obj.tensors[key],n=shape.reduce((a,b)=>a*b,1);
  if(!entry||JSON.stringify(entry.shape)!==JSON.stringify(shape)||typeof entry.f32le!=="string"||entry.f32le.length!==Math.ceil(n*4/3)*4)throw Error("Invalid recurrent tensor");
  const raw=atob(entry.f32le);
  if(raw.length!==n*4)throw Error("Invalid recurrent tensor bytes");
  const bytes=Uint8Array.from(raw,x=>x.charCodeAt(0)),view=new DataView(bytes.buffer),a=new Float32Array(n);
  for(let i=0;i<n;i++){a[i]=view.getFloat32(i*4,true);if(!Number.isFinite(a[i]))throw Error("Invalid recurrent parameter")}
  p[key]=a;
 }
 const replies=obj.reply_codes.map(x=>{
  if(!Array.isArray(x)||x.length!==LATENT||x.some(v=>!Number.isInteger(v)||v<0||v>2*LEVEL))throw Error("Invalid reply code");
  return Uint8Array.from(x);
 });
 return {p,replies};
}
export class OriginalAcousticDialogue{
 constructor(codecCheckpoint,sequenceCheckpoint){
  this.codec=new OriginalAudioCodec(codecCheckpoint);
  const {p,replies}=load(sequenceCheckpoint);this.p=p;this.replies=replies;this.reset();
 }
 reset(){this.h=new Float32Array(H);this.previous=0}
 selectSymbol(logits){let selected=0;for(let j=1;j<NCLASS;j++)if(logits[j]>logits[selected])selected=j;return selected}
 step(user){
  const current=audioCodes(user),prior=audioCodes(this.replies[this.previous]),x=new Float32Array(LATENT*2);x.set(current);x.set(prior,LATENT);
  const p=this.p,h=new Float32Array(H);
  for(let j=0;j<H;j++){
   let a=p.b[j];for(let i=0;i<x.length;i++)a+=x[i]*p.wx[i*H+j];
   for(let i=0;i<H;i++)a+=this.h[i]*p.wh[i*H+j];h[j]=Math.tanh(a);
  }
  const logits=new Float32Array(NCLASS);
  for(let j=0;j<NCLASS;j++){
   let v=p.bo[j];for(let i=0;i<H;i++)v+=h[i]*p.wo[i*NCLASS+j];logits[j]=v;
  }
  const selected=this.selectSymbol(logits);
  this.h=h;this.previous=selected;
  // Returns actual generated synthetic acoustic PCM, never text or a TTS call.
  const codes=new Uint8Array(this.replies[selected]);
  return {symbol:selected,codes,pcm:this.codec.decode(codes),logits};
 }
 acceptFrame(pcm){
  if(!(pcm instanceof Float32Array)||pcm.length!==FRAME)throw Error("Expected one 20ms microphone frame");
  return this.step(this.codec.encode(pcm));
 }
}
