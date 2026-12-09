import {validWord,makeVerifier,verifyWord} from "./codeword.js";
// Shared incident state, only reachable through a Worker binding.
// No raw IP addresses, credentials or personal contents are recorded.
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const initial=()=>({lockedUntil:0,revokedBefore:0,events:[]});
const allowed=new Set(["alfred-signin-failed","alfred-rate-limited","batcomputer-signin-failed","batcomputer-rate-limited"]);
export class IncidentControl {
 constructor(ctx){this.storage=ctx.storage;}
 async fetch(request){
  if(request.method!=="POST")return json({error:"Method not allowed"},405);
  const path=new URL(request.url).pathname;
  const data=await request.json().catch(()=>({}));
  // Durable Object storage operations are serialized transactionally.
  return this.storage.transaction(async tx=>{
   const state=await tx.get("incident-v1")||initial();const now=Date.now();
   if(path==="/codeword-verify"||path==="/codeword-set"){
    if(state.lockedUntil>now)return json({verified:false,reason:"locked"});
    const current=state.codeword;
    if(path==="/codeword-verify"&&!current)return json({verified:false,reason:"not-configured"});
    if(data.version!==(current?.version||""))return json({verified:false,reason:"changed"});
    const attempts=(state.codewordAttempts||[]).filter(t=>t>now-60000);
    if(attempts.length>=5)return json({verified:false,reason:"rate-limited"});
    attempts.push(now);state.codewordAttempts=attempts;
    if(path==="/codeword-verify"){
     const verified=await verifyWord(data.word,current);
     await tx.put("incident-v1",state);
     return json({verified,version:current.version});
    }
    if(!validWord(data.next)||(current&&!await verifyWord(data.old,current))){
     await tx.put("incident-v1",state);return json({verified:false});
    }
    state.codeword=await makeVerifier(data.next);
    state.codewordAttempts=[];
    await tx.put("incident-v1",state);
    return json({verified:true,version:state.codeword.version});
   }
   if(path==="/event"){
    if(!allowed.has(data.kind))return json({error:"Invalid event"},400);
    const last=state.events.at(-1);
    if(last?.kind===data.kind&&now-last.at<30000){last.count=(last.count||1)+1;last.at=now;}
    else state.events.push({kind:data.kind,at:now,count:1});
    if(data.kind.endsWith("-signin-failed")&&!(state.loginLockedUntil>now)&&!(state.lockedUntil>now)){
     const failures=(state.loginFailures||[]).filter(t=>t>now-60000);
     failures.push(now);
     if(failures.length>=5){
      state.loginLockedUntil=now+60000;state.loginFailures=[];
      state.events.push({kind:"automatic-login-containment",at:now,count:1});
     }else state.loginFailures=failures;
    }
    state.events=state.events.slice(-50);await tx.put("incident-v1",state);
    return json({recorded:true,loginLockedUntil:state.loginLockedUntil||0});
   }
   if(path==="/lockdown"){
    if(!["alfred","batcomputer"].includes(data.source))return json({error:"Invalid source"},400);
    // A temporary containment window avoids permanent lockout; no data is erased.
    state.lockedUntil=now+30*60*1000;state.revokedBefore=state.lockedUntil;
    state.events.push({kind:"manual-lockdown",source:data.source,at:now,count:1});state.events=state.events.slice(-50);
    await tx.put("incident-v1",state);
   }else if(path!=="/status")return json({error:"Unknown operation"},404);
   return json({locked:state.lockedUntil>now,lockedUntil:state.lockedUntil,revokedBefore:state.revokedBefore,codewordVersion:state.codeword?.version||"",loginLockedUntil:state.loginLockedUntil||0,events:state.events});
  });
 }
}
export async function incidentCall(env,action,data={}){
 if(!env.INCIDENT_CONTROL)return null;
 try{const response=await env.INCIDENT_CONTROL.getByName("shared").fetch("https://incident.internal/"+action,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});if(!response.ok)throw Error("Incident control unavailable");return await response.json();}
 catch{return {unavailable:true};}
}
export async function incidentEvent(env,kind){return incidentCall(env,"event",{kind});}
export function incidentDenied(state){
 if(state?.unavailable)return json({error:"Security controller unavailable. Access temporarily paused."},503);
 if(state?.locked)return json({error:"Emergency lockdown is active. Access is temporarily paused.",lockedUntil:state.lockedUntil},423);
 return null;
}
