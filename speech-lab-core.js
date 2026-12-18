// Private device-local training utilities. The original keyword encoder stays
// frozen; only a separate research classification head can adapt.
const RATE=16000, N=512, WINDOW=400, HOP=160, BANDS=24, STEPS=18, MAX_SECONDS=18;
export const KEYWORDS=["alfred","stop","wait","continue","yes","no","calendar","notes","unknown"];
export const MAX_SAMPLES=80;
const max=(a,b)=>Math.max(a,b),min=(a,b)=>Math.min(a,b);
const edges=Array.from({length:26},(_,i)=>70*(7800/70)**(i/25));
const filters=Array.from({length:257},(_,k)=>{
 const hz=k*RATE/N;return Array.from({length:BANDS},(_,j)=>max(0,min((hz-edges[j])/(edges[j+1]-edges[j]),(edges[j+2]-hz)/(edges[j+2]-edges[j+1]))));
});
const hann=Float64Array.from({length:WINDOW},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(WINDOW-1)));
function powerFFT(real){
 const r=Float64Array.from(real),im=new Float64Array(N);
 for(let i=1,j=0;i<N;i++){let bit=N>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){const t=r[i];r[i]=r[j];r[j]=t;}}
 for(let len=2;len<=N;len*=2){
  const a=-2*Math.PI/len,wr=Math.cos(a),wi=Math.sin(a);
  for(let i=0;i<N;i+=len){let x=1,y=0;for(let j=0;j<len/2;j++){
   const u=i+j,v=u+len/2,zr=r[v]*x-im[v]*y,zi=r[v]*y+im[v]*x;
   r[v]=r[u]-zr;im[v]=im[u]-zi;r[u]+=zr;im[u]+=zi;
   const nx=x*wr-y*wi;y=x*wi+y*wr;x=nx;
  }}
 }
 return Float64Array.from({length:257},(_,i)=>r[i]*r[i]+im[i]*im[i]);
}
export function keywordFeatures(data){
 if(!(data instanceof Float32Array)||!data.length||data.length>RATE*MAX_SECONDS)throw Error("Invalid or oversized audio");
 // Match the original Python feature extractor exactly: trim quiet fringes,
 // relative spectral envelope, time-normalize, then add duration/RMS/peak.
 let peakBlock=0;const energy=[];
 for(let i=0;i<data.length;i+=160){
  let s=0;for(let j=i;j<min(i+160,data.length);j++){const v=data[j];if(!Number.isFinite(v))throw Error("Invalid sample");s+=v*v;}
  const e=Math.sqrt(s/160);energy.push(e);peakBlock=max(peakBlock,e);
 }
 const active=[];for(let i=0;i<energy.length;i++)if(energy[i]>max(.012,peakBlock*.07))active.push(i);
 let audio=active.length?data.slice(max(0,(active[0]-2)*160),min(data.length,(active.at(-1)+3)*160)):data;
 if(audio.length<WINDOW){const padded=new Float32Array(WINDOW);padded.set(audio);audio=padded;}
 const rows=[];
 for(let i=0;i+WINDOW<=audio.length;i+=HOP){
  const x=new Float64Array(N);
  for(let j=0;j<WINDOW;j++)x[j]=audio[i+j]*hann[j];
  const p=powerFFT(x),v=new Float64Array(BANDS);
  for(let k=0;k<p.length;k++)for(let j=0;j<BANDS;j++)v[j]+=p[k]*filters[k][j];
  let mean=0;for(let j=0;j<BANDS;j++){v[j]=Math.log(max(v[j],1e-3));mean+=v[j]/BANDS;}
  rows.push(Array.from(v,z=>max(-9,min(9,z-mean))));
 }
 const out=new Float32Array(STEPS*BANDS+3);
 for(let t=0;t<STEPS;t++){const at=t*(rows.length-1)/(STEPS-1),a=Math.floor(at),b=min(a+1,rows.length-1),f=at-a;for(let j=0;j<BANDS;j++)out[t*BANDS+j]=rows[a][j]*(1-f)+rows[b][j]*f;}
 let sum=0,peak=0;for(const v of audio){sum+=v*v;peak=max(peak,Math.abs(v));}
 out[out.length-3]=min(2,audio.length/RATE);out[out.length-2]=Math.sqrt(sum/audio.length);out[out.length-1]=peak;return out;
}
export function encodeKeyword(model,features){
 if(features.length!==model.input)throw Error("Bad feature size");
 const h=new Float64Array(model.hidden);
 for(let j=0;j<h.length;j++){let s=model.b1[j];for(let i=0;i<features.length;i++)s+=(features[i]-model.mean[i])/model.std[i]*model.w1[i*h.length+j];h[j]=Math.tanh(s);}
 return h;
}
export function classifyHead(model,h,head=model){
 const n=model.labels.length;const logits=Array.from({length:n},(_,j)=>{let s=head.b2[j];for(let i=0;i<h.length;i++)s+=h[i]*head.w2[i*n+j];return s;});
 const m=Math.max(...logits),p=logits.map(v=>Math.exp(v-m)),sum=p.reduce((a,b)=>a+b,0);for(let j=0;j<n;j++)p[j]/=sum;
 let best=0;for(let j=1;j<n;j++)if(p[j]>p[best])best=j;
 return {label:p[best]>=.65?model.labels[best]:"uncertain",score:p[best],probs:p};
}
export function pcm16(audio){
 if(!(audio instanceof Float32Array)||audio.length<1600||audio.length>RATE*MAX_SECONDS)throw Error("Invalid clip length");
 return Int16Array.from(audio,x=>{if(!Number.isFinite(x))throw Error("Invalid clip");return Math.round(max(-1,min(1,x))*(x<0?32768:32767));});
}
export function decodePCM(pcm){return Float32Array.from(pcm,x=>x/(x<0?32768:32767));}
export function validateExample(e){
 if(!e||typeof e.id!=="string"||e.id.length>80||!["keyword","phrase"].includes(e.mode)||!["train","validation"].includes(e.split))throw Error("Invalid example");
 const text=String(e.text||"").trim(),heard=String(e.heard||"").trim();
 if(!text||text.length>400||heard.length>400)throw Error("Enter the actual spoken words (400 characters max).");
 if(e.mode==="keyword"&&!KEYWORDS.includes(e.label))throw Error("Unsupported keyword");
 if(e.mode==="keyword"&&e.label!=="unknown"&&text.toLowerCase()!==e.label)throw Error("Keyword label must match the spoken word.");
 if(!(e.pcm instanceof Int16Array)||e.pcm.length<1600||e.pcm.length>RATE*MAX_SECONDS)throw Error("Invalid recorded audio");
 if(e.mode==="keyword"&&e.pcm.length>4*RATE)throw Error("Record just the selected keyword (4 seconds maximum).");
 return {...e,text,heard,label:e.mode==="keyword"?e.label:""};
}
export function evaluate(model,examples,head=model){
 let correct=0,loss=0;
 for(const e of examples){const r=classifyHead(model,e.h,head);correct+=r.label===e.label;loss-=Math.log(max(1e-9,r.probs[model.labels.indexOf(e.label)]));}
 return {count:examples.length,correct,accuracy:examples.length?correct/examples.length:0,loss:examples.length?loss/examples.length:null};
}
export function fitPersonalHead(model,examples){
 if(new Set(examples.map(e=>e.id)).size!==examples.length)throw Error("Recording IDs must be unique across data splits.");
 const usable=examples.filter(e=>e.mode==="keyword").map(e=>{const v=validateExample(e);return {...v,h:encodeKeyword(model,keywordFeatures(decodePCM(v.pcm)))};});
 const train=usable.filter(e=>e.split==="train"),validation=usable.filter(e=>e.split==="validation");
 if(train.length<12||validation.length<6)throw Error("Collect at least 12 training and 6 separate validation recordings.");
 const trainLabels=new Set(train.map(x=>x.label)),validLabels=new Set(validation.map(x=>x.label));
 const shared=[...validLabels].filter(l=>trainLabels.has(l)&&train.filter(e=>e.label===l).length>=3&&validation.filter(e=>e.label===l).length>=2);
 if(shared.length<3||[...validLabels].some(l=>!trainLabels.has(l)))throw Error("Use at least three keyword labels with 3 training and 2 validation examples each.");
 const head={w2:[...model.w2],b2:[...model.b2]},n=model.labels.length;
 // Regularized cross entropy. All validation recordings stay out of updates.
 for(let epoch=0;epoch<40;epoch++)for(const e of train){
  const delta=classifyHead(model,e.h,head).probs;delta[model.labels.indexOf(e.label)]-=1;
  for(let j=0;j<n;j++){head.b2[j]-=.012*(delta[j]+.015*(head.b2[j]-model.b2[j]));for(let i=0;i<model.hidden;i++){const k=i*n+j;head.w2[k]-=.012*(delta[j]*e.h[i]+.015*(head.w2[k]-model.w2[k]));}}
 }
 const before=evaluate(model,validation),after=evaluate(model,validation,head);
 const accepted=after.correct>=before.correct&&after.loss<before.loss-.01;
 return {head,before,after,accepted,trainCount:train.length};
}
export function datasetManifest(examples){
 const b64=pcm=>{let binary="";const view=new DataView(new ArrayBuffer(pcm.length*2));for(let i=0;i<pcm.length;i++)view.setInt16(i*2,pcm[i],true);const bytes=new Uint8Array(view.buffer);for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);};
 return {format:"alfred-speech-dataset-v1",sampleRate:RATE,encoding:"pcm16-le-base64",examples:examples.map(e=>{const v=validateExample(e);return {id:v.id,mode:v.mode,split:v.split,text:v.text,label:v.label,heard:v.heard,createdAt:v.createdAt,pcm:b64(v.pcm)};})};
}
