// Synthetic research only: this is not a voice activity detector, a speaker
// identity check, authority to act, or evidence of conscious awareness.
import {LATENT} from "./codec-runtime.mjs";
import {SelectiveAcousticDialogue} from "./selective-runtime.mjs";
const LEVEL=7,MAX_DISTANCE=LATENT*(2*LEVEL)**2,MAX_REFERENCE=4096;

function validateCodes(codes){
 if(!(codes instanceof Uint8Array)||codes.length!==LATENT||codes.some(v=>v>2*LEVEL))throw Error("Invalid acoustic codes");
}
export class SyntheticFamiliarity{
 #reference;
 #limit;
 constructor(checkpoint){
  const n=checkpoint?.reference_count, limit=checkpoint?.distance_limit, raw=checkpoint?.reference_u8_base64;
  if(checkpoint?.format!=="alfred-synthetic-familiarity-v1"||checkpoint.token_width!==LATENT||
     !Number.isInteger(n)||n<1||n>MAX_REFERENCE||!Number.isInteger(limit)||limit<0||limit>MAX_DISTANCE||
     typeof raw!=="string"||raw.length!==Math.ceil(n*LATENT/3)*4)throw Error("Invalid familiarity checkpoint");
  const bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));
  if(bytes.length!==n*LATENT||bytes.some(v=>v>2*LEVEL))throw Error("Invalid familiarity vectors");
  this.#reference=bytes;this.#limit=limit;
 }
 score(codes){
  validateCodes(codes);
  let best=Infinity;
  for(let i=0;i<this.#reference.length;i+=LATENT){
   let sum=0;
   for(let j=0;j<LATENT;j++){const diff=codes[j]-this.#reference[i+j];sum+=diff*diff}
   if(sum<best)best=sum;
  }
  const quiet=codes.every(v=>v===LEVEL);
  return {distance:best,quiet,unfamiliar:!quiet&&best>this.#limit};
 }
}
export class NoveltyAcousticDialogue extends SelectiveAcousticDialogue{
 constructor(codecCheckpoint,sequenceCheckpoint,familiarityCheckpoint,policy){
  super(codecCheckpoint,sequenceCheckpoint,policy);
  this.familiarity=new SyntheticFamiliarity(familiarityCheckpoint);
 }
 reset(){super.reset();this.blocked=false}
 step(codes){
  const score=this.familiarity.score(codes);
  if(score.unfamiliar)this.blocked=true;
  const veto=this.blocked;
  if(veto){
   // Unknown episodes may not produce output or affect recurrent context.
   // The exact quiet marker ends the episode, but that frame is also vetoed.
   super.reset();
   this.blocked=!score.quiet;
   const silence=new Uint8Array(this.replies[0]);
   return {symbol:0,codes:silence,pcm:this.codec.decode(silence),logits:null,decision:null,
           novelty:{...score,veto:true}};
  }
  return {...super.step(codes),novelty:{...score,veto:false}};
 }
}
