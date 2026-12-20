// Synthetic response-permission guard. The 4–8 quiet-frame window comes from
// the artificial teacher protocol; it is NOT a valid human-speech endpointing rule.
import {FRAME} from "./codec-runtime.mjs";
import {SelectiveAcousticDialogue} from "./selective-runtime.mjs";
import {WaveformFamiliarity} from "./waveform-runtime.mjs";
const START=4,END=8;

class InhibitedDialogue extends SelectiveAcousticDialogue{
 reset(){super.reset();this.permitted=false}
 selectSymbol(logits){
  const proposed=super.selectSymbol(logits);
  if(!this.permitted&&proposed!==0){
   this.lastDecision={...this.lastDecision,unrestrictedSymbol:proposed,symbol:0,withheld:true,responseInhibited:true};
   return 0;
  }
  return proposed;
 }
}
export class ResponseGuardedDialogue{
 #dialogue;#familiarity;#resetIdle;#blocked=false;#armed=false;#quietCount=0;
 constructor(codec,sequence,config,{resetIdle=false,familiarity=null}={}){
  if(typeof resetIdle!=="boolean")throw Error("Invalid research guard policy");
  this.#dialogue=new InhibitedDialogue(codec,sequence,{temperature:1,threshold:.7});
  this.#familiarity=familiarity??new WaveformFamiliarity(config);
  if(typeof this.#familiarity.score!=="function")throw Error("Invalid research familiarity detector");
  this.#resetIdle=resetIdle;
 }
 reset(){this.#dialogue.reset();this.#blocked=false;this.#armed=false;this.#quietCount=0}
 get previous(){return this.#dialogue.previous}
 acceptFrame(frame){
  const score=this.#familiarity.score(frame);
  if(score.unfamiliar)this.#blocked=true;
  const veto=this.#blocked;
  if(!score.quiet&&!veto){this.#armed=true;this.#quietCount=0}
  if(score.quiet&&this.#armed&&!veto)this.#quietCount++;
  if(veto||this.#quietCount>END){this.#armed=false;this.#quietCount=0}
  const permitted=score.quiet&&this.#armed&&!veto&&this.#quietCount>=START&&this.#quietCount<=END;
  if(veto||(!this.#armed&&this.#resetIdle)){
   this.#dialogue.reset();
   if(veto&&score.quiet)this.#blocked=false;
   const codes=new Uint8Array(this.#dialogue.replies[0]);
   return {symbol:0,codes,pcm:this.#dialogue.codec.decode(codes),decision:null,logits:null,
           waveform:{...score,veto},response:{permitted:false,armed:this.#armed,quietCount:this.#quietCount}};
  }
  this.#dialogue.permitted=permitted;
  const out=this.#dialogue.acceptFrame(frame);
  return {...out,waveform:{...score,veto:false},response:{permitted,armed:this.#armed,quietCount:this.#quietCount}};
 }
}
