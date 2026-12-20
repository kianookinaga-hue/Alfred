// Research only. Confidence describes the artificial protocol, not awareness,
// speech recognition, user authorization, or a guarantee of correctness.
import {OriginalAcousticDialogue} from "./dialogue-runtime.mjs";

function validate(temperature,threshold){
 if(!Number.isFinite(temperature)||temperature<=0||!Number.isFinite(threshold)||threshold<0||threshold>1)throw Error("Invalid research confidence policy");
}
export function selectiveAudioDecision(logits,{temperature,threshold}){
 validate(temperature,threshold);
 if(logits.length!==4||!Array.from(logits).every(Number.isFinite))throw Error("Invalid acoustic logits");
 let proposed=0;
 for(let j=1;j<4;j++)if(logits[j]>logits[proposed])proposed=j;
 const maximum=logits[proposed];
 const confidence=1/Array.from(logits,v=>Math.exp((v-maximum)/temperature)).reduce((a,b)=>a+b,0);
 const withheld=proposed!==0&&confidence<threshold;
 return {symbol:withheld?0:proposed,proposed,confidence,withheld};
}

export class SelectiveAcousticDialogue extends OriginalAcousticDialogue{
 constructor(codecCheckpoint,sequenceCheckpoint,{temperature,threshold}){
  validate(temperature,threshold);
  super(codecCheckpoint,sequenceCheckpoint);
  this.policy=Object.freeze({temperature,threshold});
 }
 reset(){super.reset();this.lastDecision=null}
 selectSymbol(logits){
  this.lastDecision=selectiveAudioDecision(logits,this.policy);
  // Base step feeds back this emitted symbol, including silence on abstention.
  return this.lastDecision.symbol;
 }
 step(user){
  const result=super.step(user);
  return {...result,decision:this.lastDecision};
 }
}
