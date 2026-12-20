// Awake only during the owner's active voice session. Data sampling discovers
// changes; it is not a schedule of things to say. Each turn can create at most
// one optional idle decision; silence is a valid outcome.
export function createVoiceInitiative({
 ready,speak,greet,readEvents,decideFollowup,openingPlan=()=>({kind:"greet"}),
 loadSeen=()=>[],saveSeen=()=>{},now=Date.now,
 setTimer=setTimeout,clearTimer=clearTimeout,pollMs=20000,quietMs=12000
}){
 let running=false,opening=false,openingAttempts=0,openingDecision=null,quietUntilAddressed=false,events=[],desktop=null,desktopEvent=null;
 let pending=null,working=false,reading=false,lastSpoke=-Infinity,lastDecision=-Infinity;
 let wakeTimer=null,pollTimer=null,revision=0,decisionAbort=null,sessionAbort=null;
 const seen=new Map(),attempts=new Map();
 try{for(const entry of loadSeen()||[])if(Array.isArray(entry)&&typeof entry[0]==="string"&&Number.isFinite(entry[1])&&entry[1]>now()-86400000)seen.set(entry[0],entry[1]);}catch{}
 const remember=id=>{
  seen.set(id,now());while(seen.size>64)seen.delete(seen.keys().next().value);
  try{saveSeen([...seen]);}catch{}
 };
 const valid=e=>e&&typeof e.id==="string"&&e.id.length<=100&&typeof e.text==="string"&&e.text.trim()&&e.text.length<=220&&Number.isFinite(e.expiresAt)&&e.expiresAt>now()&&!seen.has(e.id)&&(attempts.get(e.id)||0)<2;
 function claim(e){
  if(!e)return;
  attempts.set(e.id,(attempts.get(e.id)||0)+1);
  while(attempts.size>64)attempts.delete(attempts.keys().next().value);
 }
 function wake(delay=0){
  if(!running||wakeTimer!==null)return;
  wakeTimer=setTimer(()=>{wakeTimer=null;void step();},delay);
 }
 function cancelDecision(){
  revision++;pending=null;decisionAbort?.abort();decisionAbort=null;
 }
 async function say(text,source,kind){
  lastSpoke=now();
  try{return await speak(text,source,kind)===true;}catch{return false;}
  finally{lastSpoke=now();}
 }
 async function step(){
  if(!running||working||quietUntilAddressed)return;
  events=events.filter(valid);
  if(!valid(desktopEvent))desktopEvent=null;
  const nextEvent=events[0]||desktopEvent;
  if(!opening&&!nextEvent&&!pending)return;
  if(!ready()){wake(400);return;}
  const wait=opening&&openingAttempts===0?0:Math.max(0,lastSpoke+8000-now());
  if(wait){wake(wait);return;}
  working=true;
  try{
   if(opening){
    opening=false;openingAttempts++;
    const event=nextEvent,token=revision,attemptSession=sessionAbort;
    claim(event);
    const prefix=openingDecision?.text||greet();
    const text=event?prefix.split(". ")[0].replace(/[.!?]$/,"")+". "+event.text:prefix;
    const played=await say(text,event?.id,"opening");
    if(played&&event&&running&&sessionAbort===attemptSession)remember(event.id);
    // A failed greeting may retry once in a quiet window. If it included an
    // event, retry only the useful event (not the whole greeting).
    if(!played&&!event&&running&&revision===token&&openingAttempts<2)opening=true;
    return;
   }
   if(nextEvent){
    claim(nextEvent);const attemptSession=sessionAbort;
    // An attempted playback is not a heard event. Retry at most once after
    // another safe quiet window, and persist the receipt only on completion.
    if(await say(nextEvent.text,nextEvent.id,"event")&&running&&sessionAbort===attemptSession)remember(nextEvent.id);
    return;
   }
   if(pending){
    const due=pending;
    if(now()<due.at){wake(due.at-now());return;}
    pending=null;
    if(now()-lastDecision<90000)return;
    lastDecision=now();
    const token=revision,controller=new AbortController();
    decisionAbort=controller;
    try{
     const text=await decideFollowup(due.history,controller.signal);
     if(running&&revision===token&&!controller.signal.aborted&&ready()&&typeof text==="string"&&text.trim()&&text.length<=160)await say(text.trim(),undefined,"followup");
    }catch{}finally{if(decisionAbort===controller)decisionAbort=null;}
   }
  }finally{
   working=false;
   if(running&&(opening||events.some(valid)||valid(desktopEvent)||pending))wake(0);
  }
 }
 async function sample(){
  if(!running||reading||quietUntilAddressed)return;
  reading=true;
  try{
   const result=await readEvents(sessionAbort.signal);
   if(!running||sessionAbort.signal.aborted)return;
   events=(Array.isArray(result?.events)?result.events:[]).filter(valid).slice(0,6);
   // Do not announce the initial offline state or claim that a missing
   // workstation heartbeat means cloud data is inaccessible.
   const current=result?.desktopState;
   if(current==="connected"||current==="stale"){
    if(desktop!==null&&desktop!==current){
     const id="desktop:"+current+":"+Math.floor(now()/3600000);
     const text=current==="connected"?"The Batcomputer display has synchronized again, sir.":"I haven't seen a recent Batcomputer display heartbeat, sir. It may simply be offline.";
     desktopEvent={id,text,expiresAt:now()+60000};
    }
    desktop=current;
   }else{desktop=null;desktopEvent=null;}
   wake(0);
  }catch{events=[];desktopEvent=null;}
  finally{
   reading=false;
   if(running){if(pollTimer!==null)clearTimer(pollTimer);pollTimer=setTimer(()=>{pollTimer=null;void sample();},pollMs);}
  }
 }
 return {
  start(){
   if(running)return;
   running=true;openingAttempts=0;attempts.clear();sessionAbort=new AbortController();
   try{openingDecision=openingPlan()||{kind:"greet"};}catch{openingDecision={kind:"silent"};}
   quietUntilAddressed=openingDecision.kind==="quiet";
   opening=!quietUntilAddressed&&openingDecision.kind!=="silent";
   if(!quietUntilAddressed){wake(400);void sample();}
  },
  stop(){
   running=false;opening=false;quietUntilAddressed=false;events=[];desktopEvent=null;cancelDecision();sessionAbort?.abort();
   if(wakeTimer!==null)clearTimer(wakeTimer);if(pollTimer!==null)clearTimer(pollTimer);wakeTimer=pollTimer=null;
  },
  // Acoustic activity is just a local veto. No raw audio goes to this agent.
  sound(){cancelDecision();},
  activity(){opening=false;cancelDecision();if(quietUntilAddressed){quietUntilAddressed=false;if(running)void sample();}},
  // Only actual completed owner-initiated replies create a possible follow-up.
  replied(history){
   if(!running)return;
   lastSpoke=now();cancelDecision();
   // An unanswered assistant question already hands the conversational turn
   // to the owner; do not spend a model request asking another question.
   const last=Array.isArray(history)?history.at(-1):null;
   if(Array.isArray(history)&&history.length>=2&&!(last?.role==="assistant"&&/\?\s*$/.test(String(last.content||""))))pending={history:history.slice(-4),at:now()+quietMs};
   wake(0);
  },
  refresh(){if(running)void sample();},
  wake
 };
}
