import {messagesEnabled} from "./release-policy.mjs";
import { containmentPage } from "./vengeance-screen.js";
import {wordField,setupPage,readBoundedForm,validWord} from "./codeword.js";
import {incidentCall} from "./incident-control.js";
import { incidentEvent } from "./incident-control.js";
// Server-side owner gate. Existing API bearer credentials are kept for trusted
// integrations; the browser UI and voice sockets require an expiring session.
const name="__Host-alfred-session", ttl=12*60*60;
const encoder=new TextEncoder();
const headers={"Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow, noarchive","X-Content-Type-Options":"nosniff","Referrer-Policy":"same-origin","X-Frame-Options":"DENY"};
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
async function signature(secret,value){
 const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return hex(await crypto.subtle.sign("HMAC",key,encoder.encode(value)));
}
function equal(a,b){
 if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;
 let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
export async function ownerSession(request,env,now=Date.now(),revokedBefore=0,version=""){
 const secret=env.DIAGNOSTIC_KEY;if(!secret)return false;
 const cookie=request.headers.get("Cookie")||"";
 const token=cookie.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="))?.slice(name.length+1)||"";
 const match=/^(\d{10,13})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token);
 if(!match)return false;
 const [,exp,nonce,sig]=match;const seconds=Math.floor(now/1000);
 if(Number(exp)<=seconds||Number(exp)>seconds+ttl||(revokedBefore>0&&(Number(exp)-ttl)*1000<revokedBefore))return false;
 return equal(sig,await signature(secret,"alfred-owner-v1:"+exp+"."+nonce+(version?":"+version:"")));
}
// An already authenticated browser may use its HttpOnly owner session for
// ordinary app operations. Reauthentication/security controls and external
// integrations retain their existing bearer-key requirements.
const sessionPaths=new Set(["/api/alfred","/api/speaker/status","/api/speaker/enroll","/api/speaker/turn","/api/voice","/api/transcribe","/api/runtime-event","/api/voice-awareness","/api/voice-followup","/api/live-hint","/api/mobile-tools","/api/batcomputer","/api/organizer","/api/duties","/api/intent","/api/device-action","/api/memory","/api/reflections","/api/initiative"]);
export async function browserApiSession(request,env,url,revokedBefore=0,version=""){
 return request.method==="POST"&&sessionPaths.has(url.pathname)&&request.headers.get("Origin")===url.origin&&await ownerSession(request,env,Date.now(),revokedBefore,version);
}
function response(body,status=200,extra={}){return new Response(body,{status,headers:{...headers,...extra}});}
function loginPage(error=false,core=false,version="",setup=false,calendar=false,messages=false,messageHistory=false){
 return response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Restricted access</title><link rel="manifest" href="'+(messages?'/messages/manifest.webmanifest':'/manifest.webmanifest')+'"><link rel="apple-touch-icon" sizes="180x180" href="'+(messages?'/messages/touch.png':'/alfred-touch-v2.png')+'"><link rel="icon" type="image/png" sizes="192x192" href="/alfred-icon-192-v2.png"><meta name="apple-mobile-web-app-title" content="'+(messages?'Messages':'Alfred')+'"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><style>body{background:#08090a;color:#ddd;font:16px system-ui;display:grid;min-height:100vh;place-items:center;margin:0}main{width:min(340px,85vw);padding:24px;border:1px solid #353535;background:#111}h1{font-size:20px;letter-spacing:2px}label,input,button{display:block;width:100%;box-sizing:border-box;margin:12px 0}input,button{padding:13px;background:#171717;color:#eee;border:1px solid #555;border-radius:4px}button{cursor:pointer;font-weight:bold}p{color:#aaa}</style><main><h1>RESTRICTED ACCESS</h1><p>Owner authentication required.</p>'+(error?'<p role="alert">Access denied.</p>':'')+'<form action="/unlock" method="post"><label for="key">Private access key</label><input id="key" name="key" type="password" autocomplete="current-password" required maxlength="512"><input type="hidden" name="core" value="'+(core?'1':'0')+'">'+(version?wordField():'')+'<input type="hidden" name="setup" value="'+(setup?'1':'0')+'"><input type="hidden" name="calendar" value="'+(calendar?'1':'0')+'"><input type="hidden" name="messages" value="'+(messages?(messageHistory?'2':'1'):'0')+'"><button type="submit">'+(setup?'VERIFY OWNER AND OPEN CODEWORD SETUP':'UNLOCK')+'</button></form><p style="line-height:1.6">'+(version?'Codeword protection is active.':'Codeword protection is not yet enrolled. Sign in to create your private passphrase.')+'</p><a style="color:#eee" href="/unlock?setup=1">CODEWORD SETUP</a></main></html>',error?401:200,{"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; img-src 'self'; manifest-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
}
async function limited(env,request){
 if(!env.OWNER_ATTEMPTS)return false; // fail closed if production binding is absent
 try{return (await env.OWNER_ATTEMPTS.limit({key:request.headers.get("CF-Connecting-IP")||"unknown"})).success===true}catch{return false;}
}
export function protectAsset(result){
 const h=new Headers(result.headers);for(const [k,v] of Object.entries(headers))h.set(k,v);
 return new Response(result.body,{status:result.status,statusText:result.statusText,headers:h});
}
export async function ownerGate(request,env,url,revokedBefore=0,version="",loginLockedUntil=0){
 const path=url.pathname;
 if(path==="/codeword/setup"){
   if(!env.INCIDENT_CONTROL)return response("Security controller unavailable",503);
   if(!await ownerSession(request,env,Date.now(),revokedBefore,version))return response(null,303,{"Location":"/unlock?setup=1"});
   if(request.method==="GET")return setupPage(Boolean(version));
   if(request.method!=="POST"||request.headers.get("Origin")!==url.origin)return response("Forbidden",403);
   if(!await limited(env,request))return setupPage(Boolean(version),"Too many attempts. Try again later.",429);
   const form=await readBoundedForm(request);
   if(!form)return response("Invalid request",400);
   const key=form.get("key")||"",next=form.get("next")||"";
   if(!env.DIAGNOSTIC_KEY||!equal(await signature(env.DIAGNOSTIC_KEY,key),await signature(env.DIAGNOSTIC_KEY,env.DIAGNOSTIC_KEY)))return setupPage(Boolean(version),"Authorization denied.",401);
   if(!validWord(next)||next!==form.get("confirm")||next===key)return setupPage(Boolean(version),"Choose a different passphrase of at least 5 characters and confirm it exactly.",400);
   const result=await incidentCall(env,"codeword-set",{version,next,old:form.get("old")||""});
   if(!result?.verified)return setupPage(Boolean(version),result?.reason==="rate-limited"?"Too many attempts. Try again in a minute.":result?.unavailable?"Security controller unavailable. No codeword change was confirmed.":"Codeword not saved. Check your current codeword or retry later.",result?.reason==="rate-limited"?429:result?.unavailable?503:401);
   return response(null,303,{"Location":"/unlock","Set-Cookie":name+"=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict"});
 }
 if(path==="/unlock"){
   if(loginLockedUntil>Date.now())return loginContainment(request,loginLockedUntil);
   if(request.method==="GET")return loginPage(false,url.searchParams.get("core")==="1",version,url.searchParams.get("setup")==="1",url.searchParams.get("calendar")==="1",messagesEnabled(env)&&["1","2"].includes(url.searchParams.get("messages")),url.searchParams.get("messages")==="2");
   if(request.method!=="POST")return response("Method not allowed",405);
   if(request.headers.get("Origin")!==url.origin)return response("Forbidden",403);
   if(!env.DIAGNOSTIC_KEY)return response("Unavailable",503);
   if(!await limited(env,request)){await incidentEvent(env,"alfred-rate-limited");return response("Too many attempts. Try again later.",429,{"Retry-After":"60"});}
   if(request.headers.get("Content-Type")?.split(";")[0]!=="application/x-www-form-urlencoded")return response("Invalid request",415);
   const reader=request.body?.getReader();if(!reader)return response("Invalid request",400);
   let size=0,parts=[];
   try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return response("Invalid request",413)}parts.push(value)}}finally{reader.releaseLock()}
   const form=new URLSearchParams(await new Blob(parts).text());const key=form.get("key")||"";
   const core=form.get("core")==="1",setup=form.get("setup")==="1",calendar=form.get("calendar")==="1",messages=messagesEnabled(env)&&["1","2"].includes(form.get("messages")),messageHistory=form.get("messages")==="2";
   if(!equal(await signature(env.DIAGNOSTIC_KEY,key),await signature(env.DIAGNOSTIC_KEY,env.DIAGNOSTIC_KEY))){const event=await incidentEvent(env,"alfred-signin-failed");if(event?.loginLockedUntil>Date.now())return loginContainment(request,event.loginLockedUntil);return loginPage(true,core,version,setup,calendar,messages,messageHistory);}
   if(version){
     const result=await incidentCall(env,"codeword-verify",{version,word:form.get("codeword")||""});
     if(!result?.verified||result.version!==version){const event=await incidentEvent(env,"alfred-signin-failed");if(event?.loginLockedUntil>Date.now())return loginContainment(request,event.loginLockedUntil);return loginPage(true,core,version,setup,calendar,messages,messageHistory);}
   }
   const exp=Math.floor(Date.now()/1000)+ttl,nonce=hex(crypto.getRandomValues(new Uint8Array(16))),payload=exp+"."+nonce;
   const sig=await signature(env.DIAGNOSTIC_KEY,"alfred-owner-v1:"+payload+(version?":"+version:""));
   return response(null,303,{"Location":setup?"/codeword/setup":messages?(messageHistory?"/messages/?history=1":"/messages/"):calendar?"/calendar/index.html":core?"/?speechcore=1":"/","Set-Cookie":name+"="+payload+"."+sig+"; Path=/; Max-Age="+ttl+"; Secure; HttpOnly; SameSite=Strict"});
 }
 if(path==="/lock"){
   if(request.method!=="POST"||request.headers.get("Origin")!==url.origin)return response("Forbidden",403);
   return response(null,303,{"Location":"/unlock","Set-Cookie":name+"=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict"});
 }
 // The notification UI authenticates with an owner session, not a bearer token.
 // Only a verified, unexpired and non-revoked session bypasses the rejected-
 // credential limiter here. Notification actions remain subject to their own
 // origin checks, device limits and send-test cooldowns in the Worker.
 if(["/api/notifications","/api/messages","/api/messages-notifications"].includes(path)&&await ownerSession(request,env,Date.now(),revokedBefore,version))return null;
 const websocket=path==="/api/speech-bridge";
 if(path.startsWith("/api/")&&!websocket){
   if(await browserApiSession(request,env,url,revokedBefore,version))return null;
   if(version&&!await ownerSession(request,env,Date.now(),revokedBefore,version))return response("Owner sign-in required",401);
   // API authentication is still enforced by the Worker. Rate-limit rejected credentials.
   if(request.method==="POST"&&request.headers.get("Authorization")!=="Bearer "+env.DIAGNOSTIC_KEY&&env.OWNER_ATTEMPTS&&!await limited(env,request))return response("Too many attempts",429,{"Retry-After":"60"});
   return null;
 }
 if(await ownerSession(request,env,Date.now(),revokedBefore,version))return null;
 if(websocket)return response("Unauthorized",401);
 if(path==="/calendar/data")return response("Owner sign-in required",401);
 if(messagesEnabled(env)&&request.method==="GET"&&path==="/messages/")return response(null,303,{"Location":"/unlock?messages="+(url.searchParams.get("history")==="1"?"2":"1")});
 if(request.method==="GET"&&(path==="/calendar/"||path==="/calendar/index.html"))return response(null,303,{"Location":"/unlock?calendar=1"});
 if(request.method==="GET"&&(path==="/"||path.endsWith(".html")))return response(null,303,{"Location":"/unlock"+(url.searchParams.get("speechcore")==="1"?"?core=1":"")});
 return response("Not found",404);
}

function loginContainment(request,until){return containmentPage(request,{locked:true,lockedUntil:until,loginOnly:true})||response("Temporary login containment. Try again shortly.",429,{"Retry-After":String(Math.max(1,Math.ceil((until-Date.now())/1000)))});}

