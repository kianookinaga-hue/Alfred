// SPDX-License-Identifier: Apache-2.0
// NVIDIA Parakeet TDT 0.6B v2, CC BY 4.0. Quantised ONNX export by csukuangfj.
const hub="https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/resolve/c71fb9dd741f3f98f5149db796c59affd29341f3/";
const runtime="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";
const hashes={
    'decoder.int8.onnx': '4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41',
    'encoder.int8.onnx': '928beda4b0aeebed5f577a60d7047a798228073fc3d32782ed3e7526f5760353',
    'joiner.int8.onnx': '77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428',
    'tokens.txt': 'ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d'
}

async function weight(name){
 const url=hub+name;
 let cache;
 try{cache=await caches.open("alfred-parakeet-v2")}catch{}
 const cached=await cache?.match(url).catch(()=>null);
 const r=cached||await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer"});
 if(!r.ok)throw Error("Model unavailable");
 const data=await r.arrayBuffer();
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),x=>x.toString(16).padStart(2,"0")).join("");
 if(digest!==hashes[name]){
  if(cached)await cache.delete(url);
  throw Error("Invalid Parakeet weights");
 }
 if(cache&&!cached)await cache.put(url,new Response(data)).catch(()=>{});
 return data;
}

// Slaney mel scale with area-normalised triangles, 25 ms Hann, 10 ms hop.
const hz=m=>m<15?m*200/3:1000*Math.exp((m-15)*Math.log(6.4)/27);
const edges=Array.from({length:130},(_,i)=>hz(i*(15+27*Math.log(8)/Math.log(6.4))/129));
const filters=edges.slice(0,128).map((lo,i)=>{
 const mid=edges[i+1],hi=edges[i+2],bins=[];
 for(let j=Math.ceil(lo/31.25);j*31.25<hi;j++){
  const f=j*31.25;
  bins.push([j,2*Math.min((f-lo)/(mid-lo),(hi-f)/(hi-mid))/(hi-lo)]);
 }
 return bins;
});
const windowFn=Float32Array.from({length:400},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/399));
const reverse=Array.from({length:512},(_,i)=>parseInt(i.toString(2).padStart(9,'0').split('').reverse().join(''),2));
function power(re,im){
 for(let n=2;n<=512;n*=2){
  for(let j=0;j<n/2;j++){
   const a=-2*Math.PI*j/n,c=Math.cos(a),s=Math.sin(a);
   for(let i=j;i<512;i+=n){
    const k=i+n/2,x=c*re[k]-s*im[k],y=s*re[k]+c*im[k];
    re[k]=re[i]-x;im[k]=im[i]-y;re[i]+=x;im[i]+=y;
   }
  }
 }
 for(let i=0;i<=256;i++)re[i]=re[i]**2+im[i]**2;
}
export function features(audio){
 const frames=Math.floor((audio.length+4800)/160);
 const data=new Float32Array(frames*128),re=new Float64Array(512),im=new Float64Array(512);
 for(let t=0;t<frames;t++){
  re.fill(0);im.fill(0);
  for(let i=0;i<400;i++){
   const j=t*160+i-1800;
   re[reverse[i]]=windowFn[i]*((audio[j]||0)-.97*(audio[j-1]||0));
  }
  power(re,im);
  for(let i=0;i<128;i++){
   let v=2**-24;
   for(const [k,w] of filters[i])v+=re[k]*w;
   data[i*frames+t]=Math.log(v);
  }
 }
 for(let i=0;i<128;i++){
  const row=data.subarray(i*frames,(i+1)*frames);
  let sum=0,ss=0;
  for(const x of row)sum+=x;
  const mean=sum/frames;
  for(const x of row)ss+=(x-mean)**2;
  const scale=Math.sqrt(ss/(frames-1))+1e-5;
  for(let j=0;j<frames;j++)row[j]=(row[j]-mean)/scale;
 }
 return {data,frames};
}

export async function loadParakeet(){
 const ort=await import(runtime+"ort.wasm.min.mjs");
 ort.env.wasm.numThreads=1;
 ort.env.wasm.wasmPaths=runtime;
 const session=async name=>ort.InferenceSession.create(await weight(name+".int8.onnx"),{
  executionProviders:["wasm"],enableCpuMemArena:false,enableMemPattern:false
 });
 const tokens=new TextDecoder().decode(await weight("tokens.txt")).trim().split(/\r?\n/).map(line=>line.split(" ")[0]);
 const decoder=await session("decoder"),joiner=await session("joiner"),encoder=await session("encoder");
 const f=(a,d)=>new ort.Tensor("float32",a,d);
 const id=n=>new ort.Tensor("int32",Int32Array.of(n),[1,1]);
 const len=new ort.Tensor("int32",Int32Array.of(1),[1]);
 const zero=f(new Float32Array(1280),[2,1,640]);
 const predict=(n,h=zero,c=zero)=>decoder.run({targets:id(n),target_length:len,"states.1":h,"onnx::Slice_3":c});
 return async audio=>{
  const {data,frames}=features(audio);
  const enc=await encoder.run({audio_signal:f(data,[1,128,frames]),length:new ort.Tensor("int64",BigInt64Array.of(BigInt(frames)),[1])});
  const stride=enc.outputs.dims[2],count=Math.min(stride,Number(enc.encoded_lengths.data[0]));
  let state=await predict(1024),text="",repeat=0;
  const slice=new Float32Array(1024);
  for(let t=0;t<count;){
   for(let i=0;i<1024;i++)slice[i]=enc.outputs.data[i*stride+t];
   const logits=(await joiner.run({encoder_outputs:f(slice,[1,1024,1]),decoder_outputs:state.outputs})).outputs.data;
   let best=0,duration=1025;
   for(let i=1;i<=1024;i++)if(logits[i]>logits[best])best=i;
   for(let i=1026;i<1030;i++)if(logits[i]>logits[duration])duration=i;
   if(best!==1024){
    text+=tokens[best];
    state=await predict(best,state.states,state["162"]);
   }
   let skip=duration-1025;
   if(!skip&&(best===1024||++repeat>=5))skip=1;
   if(skip)repeat=0;
   t+=skip;
  }
  return {text:text.replaceAll("▁"," ").trim()};
 };
}
