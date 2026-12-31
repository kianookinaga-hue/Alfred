// Native speech recognition is opt-in and fail-closed: no service may
// recognize audio unless the browser explicitly supports processLocally.
(function(root){
"use strict";
const LANG="en-US", OPTIONS={langs:[LANG],processLocally:true};
async function probe(scope=root){
 const SR=scope.SpeechRecognition||scope.webkitSpeechRecognition;
 if(typeof SR!=="function")return {state:"unsupported",reason:"Native speech recognition is not exposed in this browser."};
 try{
  const r=new SR();
  if(!("processLocally" in r)||typeof SR.available!=="function")return {state:"unsupported",reason:"This browser cannot guarantee local native speech recognition."};
  r.processLocally=true;
  if(r.processLocally!==true)return {state:"unsupported",reason:"Local-only recognition could not be enabled."};
  const state=await SR.available(OPTIONS);
  if(state==="available")return {state,SR};
  if(state==="downloadable"&&typeof SR.install==="function")return {state,SR};
  return {state:"unsupported",reason:"Native local English recognition is not ready ("+String(state)+")."};
 }catch{return {state:"unsupported",reason:"Native local recognition capability check failed."};}
}
async function install(SR){return typeof SR?.install==="function"&&await SR.install(OPTIONS)===true;}
function create({SR,route,respond,isBusy=()=>false,visible=()=>true,onStatus=()=>{},onFault=()=>{},delay=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id)}){
 let live=false,current=null,timer=null,watchdog=null,empty=0,epoch=0;
 const clear=()=>{if(timer!==null)cancel(timer);timer=null;if(watchdog!==null)cancel(watchdog);watchdog=null;};
 function retire(){const r=current;current=null;if(watchdog!==null)cancel(watchdog);watchdog=null;if(r)try{r.abort();}catch{}}
 function stop(){live=false;epoch++;clear();retire();}
 function fault(reason){stop();onFault(reason);}
 function later(ms=240){
  if(!live)return;
  if(timer!==null)cancel(timer);
  timer=delay(()=>{timer=null;if(!live)return;if(!visible()){stop();return;}if(isBusy()){later(250);return;}open();},ms);
 }
 function open(){
  if(!live||!visible()||current)return false;
  let r;
  try{
   r=new SR();
   if(!("processLocally" in r))throw Error("Local-only native hearing is unavailable.");
   r.processLocally=true;if(r.processLocally!==true)throw Error("Could not enforce device-only recognition.");
   r.lang=LANG;r.continuous=false;r.interimResults=true;r.maxAlternatives=1;
   current=r;const token=epoch;
   const valid=()=>live&&current===r&&epoch===token;
   watchdog=delay(()=>{if(valid())fault("Native hearing did not start. Use the local browser fallback.");},5000);
   r.onstart=()=>{if(!valid())return;if(watchdog!==null)cancel(watchdog);watchdog=delay(()=>{if(valid()){retire();if(++empty>=3)fault("Native hearing stalled. Tap the mic to retry or use local browser hearing.");else later(350);}},45000);onStatus("Native hearing · listening");};
   r.onspeechstart=()=>{if(valid()&&!isBusy())onStatus("Native hearing · speech detected");};
   r.onresult=event=>{
    if(!valid()||isBusy())return;
    let text="";
    for(let i=event.resultIndex||0;i<event.results.length;i++)if(event.results[i].isFinal)text+=(text?" ":"")+String(event.results[i][0]?.transcript||"").trim();
    if(!text.trim())return;
    empty=0;retire();
    let accepted;try{accepted=route(text.trim());}catch{fault("Native transcript routing failed.");return;}
    if(typeof accepted!=="string"||!accepted.trim()){later();return;}
    onStatus("Native hearing · responding");
    // Recognition is stopped during response and playback to prevent self-echo.
    Promise.resolve().then(()=>{if(live&&epoch===token)return respond(accepted.trim());}).catch(()=>{}).finally(()=>{if(live&&epoch===token)later();});
   };
   r.onerror=e=>{if(!valid())return;if(e.error==="no-speech"){retire();if(++empty>=3){fault("Native hearing stopped after repeated silence. Tap the mic to retry.");return;}later(400);return;}fault("Native hearing stopped ("+String(e.error||"unknown") +"). Tap the mic to retry or use local browser hearing.");};
   r.onend=()=>{if(!valid())return;retire();if(++empty>=3){fault("Native hearing ended repeatedly. Tap the mic to retry or use local browser hearing.");return;}later(350);};
   r.start();return true;
  }catch(e){fault(e?.message||"Native hearing could not start.");return false;}
 }
 return {start(){stop();live=true;empty=0;return open();},stop,get active(){return live;}};
}
root.AlfredNativeHearing={probe,install,create};
})(typeof window!=="undefined"?window:globalThis);
