// Private iOS Shortcuts handoff. No network, storage, commands or model calls here.
(function(root){
 "use strict";
 const PREFIX="#alfred-v1=", MAX=1200;
 function mode(search){return new URLSearchParams(search).get("hybrid")==="1";}
 function parse(hash){
  if(!hash.startsWith(PREFIX))return null;
  if(hash.length>PREFIX.length+MAX*12)throw Error("Reply too long.");
  let text;
  try{text=decodeURIComponent(hash.slice(PREFIX.length));}catch{throw Error("Invalid reply encoding.");}
  text=text.trim();
  if(!text||text.length>MAX||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text))throw Error("Invalid or oversized reply.");
  return text;
 }
 function create({read,clear,play,show,canPlay,activate,warm,onReady}){
  let pending=null,busy=false,armed=false,closed=false;
  function receive(){
   if(closed)return;
   const hash=read();
   if(!hash.startsWith(PREFIX))return;
   // Erase before decoding, and never log or persist the payload.
   try{clear();}catch{show("Could not clear private reply. Reopen Alfred.");return;}
   if(busy||pending){show("Finish or dismiss the current reply before sending another.");return;}
   try{pending=parse(hash);}catch(e){show(e.message);return;}
   if(armed&&canPlay())void run();
   else show("Reply ready. Tap Play Alfred to hear the original voice.");
  }
  async function run(){
   if(closed||busy||!pending)return false;
   busy=true;const text=pending;show("Preparing Alfred's original voice…");
   try{
    if(!canPlay()){show("Tap Play Alfred to activate audio.");return false;}
    if(!await play(text)){show("Playback unavailable. Tap Play Alfred to retry.");return false;}
    pending=null;show("Ready. Say Alfred again, or tap Next turn.");onReady();return true;
   }catch{show("Playback unavailable. Tap Play Alfred to retry.");return false;}
   finally{busy=false;}
  }
  async function tap(){
   if(closed||busy)return false;
   armed=true;activate();
   if(pending)return run();
   busy=true;show("Warming Alfred's original voice…");
   try{await warm();if(!closed)show("Voice prepared. Say Alfred to begin.");return true;}
   catch{show("Voice warmup failed. Try again with a connection.");return false;}
   finally{busy=false;}
  }
  return {receive,tap,dismiss(){if(!busy){pending=null;show("Reply dismissed. Say Alfred for another turn.");}},close(){closed=true;armed=false;pending=null;},state(){return {pending:!!pending,busy,armed,closed};}};
 }
 const api={mode,parse,create,PREFIX,MAX,NEXT:"shortcuts://run-shortcut?name=Alfred"};
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
 else root.AlfredHybrid=api;
})(typeof window!=="undefined"?window:globalThis);
