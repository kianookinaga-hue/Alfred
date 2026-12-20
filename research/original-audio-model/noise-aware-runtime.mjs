// Browser port of the frozen noise-aware Python research detector. No human speech.
import {FRAME,SAMPLE_RATE} from "./codec-runtime.mjs";
import {makeTemplates} from "./waveform-runtime.mjs";
function extraTemplates(){
 const rows=[];
 for(let f=100;f<=900;f+=5){
  const s=new Float64Array(FRAME),c=new Float64Array(FRAME);let n=0;
  for(let j=0;j<FRAME;j++){s[j]=Math.sin(2*Math.PI*f*j/SAMPLE_RATE);c[j]=Math.cos(2*Math.PI*f*j/SAMPLE_RATE);n+=s[j]*s[j]}
  n=Math.sqrt(n);let d=0;for(let j=0;j<FRAME;j++){s[j]/=n;d+=s[j]*c[j]}
  n=0;for(let j=0;j<FRAME;j++){c[j]-=d*s[j];n+=c[j]*c[j]}
  n=Math.sqrt(n);for(let j=0;j<FRAME;j++)c[j]/=n;
  rows.push([s,c]);
 }
 return rows;
}
function bestFit(frame,templates){
 let best=-1,fit=null,aBest=0,bBest=0;
 for(const pair of templates){
  const [s,c]=pair;let a=0,b=0;
  for(let j=0;j<FRAME;j++){a+=frame[j]*s[j];b+=frame[j]*c[j]}
  const p=a*a+b*b;if(p>best){best=p;fit=pair;aBest=a;bBest=b}
 }
 return {power:best,fit,a:aBest,b:bBest};
}
export class NoiseAwareFamiliarity{
 #basis;#extra;#limits;
 constructor(config){
  const {min_primary_snr,max_residual_ratio,max_coherent_residual}=config??{};
  this.#limits=[min_primary_snr,max_residual_ratio,max_coherent_residual];
  if(this.#limits.some(x=>!Number.isFinite(x)||x<=0))throw Error("Invalid noise-aware thresholds");
  this.#basis=makeTemplates();this.#extra=extraTemplates();
 }
 score(frame){
  if(!(frame instanceof Float32Array)||frame.length!==FRAME||frame.some(x=>!Number.isFinite(x)||Math.abs(x)>1.001))throw Error("Expected finite normalized 24kHz PCM");
  if(frame.every(x=>x===0))return {quiet:true,unfamiliar:false,primary:0,powerRatio:0,coherence:0};
  const {power,fit,a,b}=bestFit(frame,this.#basis),r=new Float64Array(FRAME);let p=0,d=0;
  for(let j=0;j<FRAME;j++){r[j]=frame[j]-a*fit[0][j]-b*fit[1][j];p+=r[j]*r[j];if(j>=2){const x=r[j]-2*r[j-1]+r[j-2];d+=x*x}}
  const v=Math.max(d/(FRAME-2)/6,1e-12),primary=power/(FRAME*v),powerRatio=p/(FRAME*v),coherence=bestFit(r,this.#extra).power/v;
  return {quiet:false,unfamiliar:primary<this.#limits[0]||powerRatio>this.#limits[1]||coherence>this.#limits[2],primary,powerRatio,coherence};
 }
}
