// Awake only during the owner's active voice session. Data sampling discovers
// changes; it is not a schedule of things to say. Each turn can create at most
// one optional idle decision; silence is a valid outcome.
export function createVoiceInitiative({
 social=true,ready,speak,greet,readEvents,decideFollowup,
 loadSeen=()=>[],saveSeen=()=>{},now=Date.now,
 setTimer=setTimeout,clearTimer=clearTimeout,pollMs=20000,quietMs=12000,subscribe=null,refreshMinMs=1000
}){
 let paused=!social;
 let running=false,opening=false,openingAttempts=0,events=[],desktop=null,desktopEvent=null;
 let pending=null,working=false,reading=false,lastSpoke=-Infinity,lastDecision=-Infinity;
 let wakeTimer=null,pollTimer=null,revision=0,decisionAbort=null,sessionAbort=null;
 let unsubscribe=null,refreshTimer=null,dirty=false,lastRead=-Infinity;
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
 async function say(text,source){
  lastSpoke=now();
  try{return await speak(text,source)===true;}catch{return false;}
  finally{lastSpoke=now();}
 }
 async function step(){
  if(!running||working)return;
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
    const prefix=greet();
    const text=event?.id.startsWith("thread:")?event.text:event?prefix.split(". ")[0].replace(/[.!?]$/,"")+". "+event.text:prefix;
    const played=await say(text,event?.id);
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
    if(await say(nextEvent.text,nextEvent.id)&&running&&sessionAbort===attemptSession)remember(nextEvent.id);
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
     if(running&&revision===token&&!controller.signal.aborted&&ready()&&typeof text==="string"&&text.trim()&&text.length<=160)await say(text.trim());
    }catch{}finally{if(decisionAbort===controller)decisionAbort=null;}
   }
  }finally{
   working=false;
   if(running&&(opening||events.some(valid)||valid(desktopEvent)||pending))wake(0);
  }
 }
 function invalidate(){
  if(!running)return;
  dirty=true;
  if(reading||refreshTimer!==null)return;
  const wait=Math.max(0,lastRead+refreshMinMs-now());
  if(!wait){void sample();return;}
  refreshTimer=setTimer(()=>{refreshTimer=null;void sample();},wait);
 }
 async function sample(){
  if(!running||reading)return;
  dirty=false;reading=true;lastRead=now();
  const attempt=sessionAbort;
  try{
   const result=await readEvents(attempt.signal);
   if(!running||attempt!==sessionAbort||attempt.signal.aborted)return;
   paused=!social||result?.pauseFollowups===true;
   if(paused){cancelDecision();opening=false;}
   events=(Array.isArray(result?.events)?result.events:[]).filter(valid).slice(0,6);
   if(paused)events=events.filter(e=>/^(appointment|diagnostic|tasks):/.test(e.id));
   // Do not announce the initial offline state or claim that a missing
   // workstation heartbeat means cloud data is inaccessible.
   const current=result?.desktopState;
   if(current==="connected"||current==="stale"){
    if(!paused&&desktop!==null&&desktop!==current){
     const id="desktop:"+current+":"+Math.floor(now()/3600000);
     const text=current==="connected"?"The Batcomputer display has synchronized again, sir.":"I haven't seen a recent Batcomputer display heartbeat, sir. It may simply be offline.";
     desktopEvent={id,text,expiresAt:now()+60000};
    }
    desktop=current;
   }else{desktop=null;desktopEvent=null;}
   if(paused)desktopEvent=null;
   wake(0);
  }catch{if(attempt===sessionAbort){events=[];desktopEvent=null;}}
  finally{
   if(attempt!==sessionAbort)return;
   reading=false;
   if(running){if(dirty)invalidate();if(pollTimer!==null)clearTimer(pollTimer);pollTimer=setTimer(()=>{pollTimer=null;void sample();},pollMs);}
  }
 }
 return {
  start(){
   if(running)return;
   running=true;opening=social;openingAttempts=0;attempts.clear();sessionAbort=new AbortController();
   wake(400);void sample();
   if(subscribe)try{unsubscribe=subscribe(invalidate,sessionAbort.signal);}catch{}
  },
  stop(){
   running=false;opening=false;events=[];desktopEvent=null;cancelDecision();sessionAbort?.abort();
   try{unsubscribe?.();}catch{}unsubscribe=null;dirty=false;reading=false;lastRead=-Infinity;
   if(refreshTimer!==null)clearTimer(refreshTimer);refreshTimer=null;
   if(wakeTimer!==null)clearTimer(wakeTimer);if(pollTimer!==null)clearTimer(pollTimer);wakeTimer=pollTimer=null;
  },
  // Acoustic activity is just a local veto. No raw audio goes to this agent.
  sound(){cancelDecision();},
  activity(){opening=false;cancelDecision();},
  // Only actual completed owner-initiated replies create a possible follow-up.
  replied(history){
   if(!running)return;
   lastSpoke=now();cancelDecision();
   if(!paused&&Array.isArray(history)&&history.length>=2)pending={history:history.slice(-4),at:now()+quietMs};
   wake(0);
  },
  refresh(){invalidate();},
  wake
 };
}
