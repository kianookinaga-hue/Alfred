// Original synthetic acoustic experiment. Not real speech, VAD, identity,
// authorization, consciousness or a production input path.
import {FRAME,SAMPLE_RATE} from "./codec-runtime.mjs";
import {SelectiveAcousticDialogue} from "./selective-runtime.mjs";
const F=[130,300,550],BAND=.03,GRID=.25;
export function makeTemplates(){
 const templates=[];
 for(const f of F){
  const n=Math.ceil(2*f*BAND/GRID),lo=f*(1-BAND),hi=f*(1+BAND);
  for(let i=0;i<=n;i++){
   const freq=lo+(hi-lo)*i/n, s=new Float64Array(FRAME),c=new Float64Array(FRAME);
   let norm=0;
   for(let j=0;j<FRAME;j++){const angle=2*Math.PI*freq*j/SAMPLE_RATE;s[j]=Math.sin(angle);c[j]=Math.cos(angle);norm+=s[j]*s[j]}
   norm=Math.sqrt(norm);let dot=0;
   for(let j=0;j<FRAME;j++){s[j]/=norm;dot+=s[j]*c[j]}
   norm=0;
   for(let j=0;j<FRAME;j++){c[j]-=dot*s[j];norm+=c[j]*c[j]}
   norm=Math.sqrt(norm);
   for(let j=0;j<FRAME;j++)c[j]/=norm;
   templates.push([s,c]);
  }
 }
 return templates;
}
export class WaveformFamiliarity{
 #templates;#limit;
 constructor(config){
  if(config?.format!=="alfred-synthetic-waveform-v1"||config.sample_rate!==SAMPLE_RATE||config.frame_samples!==FRAME||
     !Number.isFinite(config.residual_limit)||config.residual_limit<0||config.residual_limit>1)throw Error("Invalid waveform policy");
  this.#templates=makeTemplates();this.#limit=config.residual_limit;
  if(config.template_count!==this.#templates.length)throw Error("Invalid template count");
 }
 score(frame){
  if(!(frame instanceof Float32Array)||frame.length!==FRAME||frame.some(v=>!Number.isFinite(v)||Math.abs(v)>1.001))throw Error("Expected finite normalized 24kHz PCM");
  let energy=0;
  for(const v of frame)energy+=v*v;
  if(energy===0)return {residual:0,quiet:true,unfamiliar:false};
  let best=0;
  for(const [s,c] of this.#templates){
   let a=0,b=0;
   for(let j=0;j<FRAME;j++){a+=frame[j]*s[j];b+=frame[j]*c[j]}
   best=Math.max(best,a*a+b*b);
  }
  const residual=Math.max(0,1-best/energy);
  return {residual,quiet:false,unfamiliar:residual>this.#limit};
 }
}
export class WaveformAcousticDialogue{
 #dialogue;#familiarity;#blocked=false;
 constructor(codec,sequence,config){
  this.#dialogue=new SelectiveAcousticDialogue(codec,sequence,{temperature:1,threshold:.7});
  this.#familiarity=new WaveformFamiliarity(config);
 }
 reset(){this.#dialogue.reset();this.#blocked=false}
 get blocked(){return this.#blocked}
 get previous(){return this.#dialogue.previous}
 acceptFrame(frame){
  const score=this.#familiarity.score(frame);
  if(score.unfamiliar)this.#blocked=true;
  if(this.#blocked){
   this.#dialogue.reset();
   this.#blocked=!score.quiet;
   const codes=new Uint8Array(this.#dialogue.replies[0]);
   return {symbol:0,codes,pcm:this.#dialogue.codec.decode(codes),decision:null,logits:null,waveform:{...score,veto:true}};
  }
  return {...this.#dialogue.acceptFrame(frame),waveform:{...score,veto:false}};
 }
}
