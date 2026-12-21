// Only a fixed subject and timestamps leave the conversation. A topic can
// produce one question, never an external action or a lock-screen message.
const HOUR=3600000;
const subjects={
 garage:{match:/\bbat\s?computer\b/i,label:"Batcomputer",question:"Still thinking about the Batcomputer, sir? We could pick up where we left off."},
 voice:{match:/\b(?:voice|speech|audio|microphone)\b/i,label:"Voice",question:"How did the voice sound to you, sir? I am curious what you would change."},
 plan:{match:/\bproject\b/i,label:"Project",question:"You mentioned a project earlier. Would it help to work through the next step together?"}
};
export function presenceStep(previous,event,now,{delay=2*HOUR}={}){
 let state={...previous};
 // Preserve one open thread per supported topic across interruptions.
 state.waiting=(state.waiting||[]).filter(p=>p.expiresAt>now);
 const restore=()=>{
  if(!state.pending&&state.waiting.length)state.pending=state.waiting.shift();
 };
 if(state.pending?.expiresAt<=now)delete state.pending;
 restore();
 if(event.kind==="initiative"&&event.source&&(event.source===state.pending?.id||state.waiting.some(p=>p.id===event.source))){
  state.lastAsked=now;
  if(event.source===state.pending?.id)delete state.pending;
  state.waiting=state.waiting.filter(p=>p.id!==event.source);
  restore();
 }
 if(event.kind!=="turn")return state;
 const s=event.user.trim().replace(/[’]/g,"'");
 state.lastTurn=now;
 if(/\b(?:leave me alone|not now|need some space|give me (?:a moment|some space)|i'm busy|good ?night|going to sleep|be quiet|don't interrupt)\b/i.test(s)){
  state.quietUntil=now+(/night|sleep/i.test(s)?10:2)*HOUR;
  return state;
 }
 if(/\b(?:stop (?:checking in|asking)|don't (?:ask|bring (?:it|that) up)|forget (?:it|that)|never mind|drop it)\b/i.test(s)){
  delete state.pending;
  state.waiting=[];state.paused=true;
  return state;
 }
 if(/\b(?:i'm free now|i'm back|we can talk now|you can (?:ask|check in) again)\b/i.test(s)){
  state.quietUntil=0;state.paused=false;
 }
 const topic=Object.keys(subjects).find(k=>subjects[k].match.test(s));
 if(/\b(?:i'm done|i (?:finally )?(?:finished|fixed|solved)|all done|it's (?:done|fixed|working)|i've (?:finished|fixed)|sorted it)\b/i.test(s)&&!/(?:haven't|not|still|but)\b/i.test(s)){
  if(!topic||topic===state.pending?.topic)delete state.pending;
  if(topic)state.waiting=state.waiting.filter(p=>p.topic!==topic);
  restore();
  return state;
 }
 if(!topic||state.paused||/\b(?:don't|do not|won't|never|no longer)\b/i.test(s))return state;
 if(/\b(?:(?:i'm (?:still |trying to |having trouble )?|i've been )(?:working|stuck|struggling|testing|fixing|building|improving|debugging)|i (?:still |really )?(?:need|want|have) to|i haven't finished|i was working|i can't (?:get|finish|figure)|we (?:still )?need to)\b/i.test(s)){
  state.waiting=[state.pending,...state.waiting].filter(p=>p&&p.topic!==topic).slice(0,2);
  state.pending={topic,id:"thread:"+topic+":"+now,after:now+delay,expiresAt:now+48*HOUR};
 }
 return state;
}
export function presenceQuestion(state,now,{preview=false}={}){
 const p=state?.pending;
 if(!p||!Object.hasOwn(subjects,p.topic)||state.paused||state.quietUntil>now||!(p.after<=now&&now<p.expiresAt))return null;
 const hour=new Date(now-10*HOUR).getUTCHours();
 if(preview&&now-state.lastAsked<8000)return null;
 if(!preview&&(hour<8||hour>=21||now-state.lastTurn<15*60000||now-state.lastAsked<12*HOUR))return null;
 return {id:p.id,expiresAt:p.expiresAt,text:subjects[p.topic].question};
}
export function presenceView(state,now,options){
 const p=state?.pending;
 return {openTopics:[p,...(state?.waiting||[])].filter(x=>x?.expiresAt>now).map(x=>subjects[x.topic]?.label),topic:p&&p.expiresAt>now?subjects[p.topic]?.label:null,paused:state?.paused===true||state?.quietUntil>now,question:presenceQuestion(state,now,options)};
}
