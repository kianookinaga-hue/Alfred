"use strict";
globalThis.VengeanceUI=(()=>{
 const labels={"automatic-login-containment":"AUTOMATIC / LOGIN CONTAINMENT","alfred-signin-failed":"ALFRED / INVALID CREDENTIALS","alfred-rate-limited":"ALFRED / RATE LIMIT ENFORCED","batcomputer-signin-failed":"BATCOMPUTER / INVALID CREDENTIALS","batcomputer-rate-limited":"BATCOMPUTER / RATE LIMIT ENFORCED","manual-lockdown":"OWNER / CONTAINMENT ACTIVATED"};
 function model(state,now=Date.now()){
  if(!state||state.unavailable||typeof state.locked!=="boolean")return {mode:"UNAVAILABLE",count:0,events:[],locked:false};
  const events=(Array.isArray(state.events)?state.events:[]).filter(e=>e&&Object.hasOwn(labels,e.kind)&&Number.isFinite(e.at)&&Number.isFinite(e.count)&&e.count>0).slice(-50);
  const recent=events.filter(e=>e.at>=now-600000&&e.kind!=="manual-lockdown");
  const count=events.filter(e=>e.kind!=="manual-lockdown").reduce((n,e)=>n+e.count,0);
  const mode=state.locked?"CONTAINED":state.loginLockedUntil>now?"LOGIN CONTAINMENT":recent.some(e=>e.kind.endsWith("rate-limited"))||recent.reduce((n,e)=>n+e.count,0)>=5?"ELEVATED":recent.length?"CAUTION":"GUARDED";
  return {mode,count,events,locked:state.locked,until:Number(state.lockedUntil)||0};
 }
 function mount(app){
  const button=document.createElement("button");button.type="button";button.textContent="VENGEANCE // SECURITY";button.style.cssText="color:#d9a4a6;background:#16080a;border:1px solid #87313a;padding:7px;font:inherit";
  if(document.getElementById("security-console-open"))return;button.id="security-console-open";button.style.cssText+=";position:fixed;right:max(12px,env(safe-area-inset-right));bottom:max(12px,env(safe-area-inset-bottom));z-index:11000;font-size:12px;min-height:44px;box-shadow:0 2px 18px #000a";document.body.append(button);
  const panel=document.createElement("dialog");panel.className="vengeance-panel";
  panel.innerHTML="<style>\n.vengeance-panel{box-sizing:border-box;width:min(760px,94vw);max-height:92dvh;overflow:auto;background:#050505;color:#c8c8c8;border:1px solid #6e292e;padding:0;font:12px ui-monospace,monospace;color-scheme:dark}.vengeance-panel::backdrop{background:#000d}.vengeance-panel *{box-sizing:border-box}.vg-inner{padding:clamp(12px,3vw,24px)}.vg-strip{height:6px;background:repeating-linear-gradient(135deg,#751820 0 10px,#0a0a0a 10px 20px)}.vg-top,.vg-line{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #303030}.vg-small{font-size:10px;letter-spacing:1.6px;color:#a0a0a0}.vg-hero{text-align:center;background:radial-gradient(ellipse,#191919,#050505 70%);padding:20px 0}.vg-hero svg{width:88%;max-width:450px;height:auto;display:block;margin:10px auto 22px}.vg-hero path{fill:#8d8d8d}.vg-hero h2{font:900 clamp(22px,6vw,40px) ui-monospace,monospace;letter-spacing:.16em;margin:14px 0;color:#ddd}.vg-warn{text-align:center;background:#1b080a;color:#f0a0a4;border:1px solid #8e3036;padding:14px;line-height:1.8}.vg-warn strong{font-size:15px;letter-spacing:1.6px}.vg-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px}.vg-card{background:#0b0b0b;border:1px solid #383838;padding:13px;margin:12px 0}.vg-metric{font-weight:900;font-size:clamp(19px,5vw,30px);margin-top:8px}.vg-controls{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.vengeance-panel button,.vengeance-panel input{background:#151515;color:#ddd;border:1px solid #555;padding:12px;font:inherit}.vengeance-panel button{cursor:pointer}.vengeance-panel button:disabled{opacity:.5;cursor:default}.vengeance-panel button:focus-visible,.vengeance-panel input:focus-visible{outline:2px solid #f4b4b9;outline-offset:2px}.vengeance-panel .vg-danger{background:#2b080c;border-color:#ac3640;color:#ffb4ba;font-weight:bold;flex:1}.vengeance-panel[data-mode=ELEVATED] .vg-hero path,.vengeance-panel[data-mode=CONTAINED] .vg-hero path{fill:#c42e38;filter:drop-shadow(0 0 12px #9e142855)}.vengeance-panel[data-mode=ELEVATED] .vg-metric,.vengeance-panel[data-mode=CONTAINED] .vg-metric{color:#f26f79}.vg-log{max-height:200px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;color:#d4b2b4}.vg-form{border:1px solid #a13b43;padding:12px;margin-top:12px}.vg-form input{display:block;width:100%;margin:8px 0}.vg-timer{font-size:26px;letter-spacing:4px;text-align:center;color:#ed727a;margin-top:12px}\n</style><div class=\"vg-strip\"></div><div class=\"vg-inner\"><header class=\"vg-top\"><div><strong>VENGEANCE // SECURITY</strong><div class=\"vg-small\">RESTRICTED INFRASTRUCTURE</div></div><button type=\"button\" data-close>CLOSE</button></header>\n<section class=\"vg-hero\"><svg viewBox=\"0 0 804 240\" role=\"img\" aria-label=\"Bat emblem\"><path d=\"M0 105 L3 89 Q75 44 223 1 L227 43 Q228 53 241 64 L292 110 L305 114 L363 150 L370 126 L386 90 L390 132 L401 134 L412 132 L417 90 L433 126 L439 150 L497 114 L510 110 L561 64 Q575 51 575 43 L579 1 Q729 44 800 89 L803 105 Q771 90 760 92 L658 123 L637 170 L520 178 L430 240 L372 240 L282 178 L166 170 L144 123 L42 92 Q30 90 0 105 Z\"/></svg><div class=\"vg-small\">DEFENSIVE CONTAINMENT PROTOCOL</div><h2>VENGEANCE</h2><div data-state role=\"status\" aria-live=\"polite\">ESTABLISHING SECURE STATUS</div></section>\n<div class=\"vg-warn\"><strong>AUTHORIZED OWNER ONLY</strong><br>Failed authentication attempts are recorded.<br>Unauthorized requests are denied.</div>\n<div class=\"vg-grid\"><div class=\"vg-card\"><div class=\"vg-small\">RETAINED REJECTED / LIMITED EVENTS</div><div class=\"vg-metric\" data-count>—</div></div><div class=\"vg-card\"><div class=\"vg-small\">SECURITY CONDITION</div><div class=\"vg-metric\" data-condition>UNKNOWN</div></div></div>\n<section class=\"vg-card\"><div class=\"vg-small\">CONTAINMENT MATRIX</div><div class=\"vg-line\"><span>01 // ALFRED CORE</span><span data-alfred>UNKNOWN</span></div><div class=\"vg-line\"><span>02 // BATCOMPUTER OS</span><span data-bat>UNKNOWN</span></div><div class=\"vg-line\"><span>03 // BROWSER SESSIONS</span><span data-session>UNKNOWN</span></div><div class=\"vg-line\"><span>04 // PERSONAL ARCHIVES</span><span>NO AUTO-ERASURE</span></div><div class=\"vg-timer\" data-timer></div></section>\n<div class=\"vg-controls\"><button type=\"button\" data-setup>CODEWORD SETUP</button><button type=\"button\" data-refresh>REFRESH STATUS</button><button type=\"button\" class=\"vg-danger\" data-lock disabled>INITIATE VENGEANCE PROTOCOL</button></div>\n<form class=\"vg-form\" data-auth hidden><strong>FINAL OWNER AUTHORIZATION</strong><p>Pause new protected requests across both apps for 30 minutes. Earlier browser sessions are invalidated. No data is deleted.</p><label>Private owner credential<input data-credential type=\"password\" autocomplete=\"off\" required maxlength=\"512\"></label><div class=\"vg-controls\"><button class=\"vg-danger\" type=\"submit\">EXECUTE CONTAINMENT</button><button type=\"button\" data-abort>ABORT</button></div></form>\n<section class=\"vg-card\"><div class=\"vg-small\">INCIDENT RECORD / SERVER EVENTS</div><pre class=\"vg-log\" data-events>No confirmed status.</pre></section><p class=\"vg-small\">Suspicious sign-ins are not proof of a breach. Rotate compromised credentials after containment. Existing connections may persist until closed.</p></div><div class=\"vg-strip\"></div>";
  document.body.append(panel);
  const q=s=>panel.querySelector(s),credential=q("[data-credential]"),auth=q("[data-auth]");
  if(app==="batcomputer"){credential.inputMode="numeric";credential.maxLength=7;credential.pattern="[0-9]{7}";}
  let last=null,seen=null,inflight=false,executing=false;
  function draw(state){
   last=model(state);panel.dataset.mode=last.mode;
   q("[data-condition]").textContent=last.mode;q("[data-count]").textContent=last.mode==="UNAVAILABLE"?"—":String(last.count).padStart(3,"0");
   q("[data-state]").textContent=last.locked?"CONTAINMENT CONFIRMED // NEW REQUESTS DENIED":last.mode==="UNAVAILABLE"?"SECURITY STATUS UNAVAILABLE":last.mode==="LOGIN CONTAINMENT"?"NEW SIGN-INS TEMPORARILY PAUSED":last.mode==="ELEVATED"?"SUSPICIOUS ACTIVITY // OWNER REVIEW REQUIRED":"CONTROLLER ONLINE // MONITORING";
   for(const sel of ["[data-alfred]","[data-bat]"])q(sel).textContent=last.locked?"CONTAINMENT ACTIVE":last.mode==="UNAVAILABLE"?"UNKNOWN":"NOT IN LOCKDOWN";
   q("[data-session]").textContent=last.locked?"PRIOR SESSIONS INVALIDATED":last.mode==="UNAVAILABLE"?"UNKNOWN":state?.codewordVersion?"CODEWORD ACTIVE":"CODEWORD NOT ENROLLED";
   q("[data-events]").textContent=last.events.slice().reverse().map(e=>new Date(e.at).toLocaleString()+" // "+labels[e.kind]+" ×"+e.count).join("\n")||(last.mode==="UNAVAILABLE"?"No confirmed incident status.":"No recorded incidents in retained history.");
   q("[data-lock]").disabled=last.locked||last.mode==="UNAVAILABLE"||executing;
   if(last.locked){auth.hidden=true;credential.value="";}
   const newest=last.events.at(-1)?.at||0;if(last.mode!=="UNAVAILABLE"){if(seen!==null&&newest>seen)button.textContent="VENGEANCE // REVIEW ALERT";seen=newest;}
   if(last.mode==="ELEVATED")button.textContent="VENGEANCE // REVIEW ALERT";
   tick();
  }
  function tick(){if(!last?.locked){q("[data-timer]").textContent="";return;}const s=Math.max(0,Math.ceil((last.until-Date.now())/1000));q("[data-timer]").textContent=String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0")+" REMAINING";}
  async function refresh(){
   if(inflight||executing)return;inflight=true;
   try{const r=await fetch("/api/security",{cache:"no-store",signal:AbortSignal.timeout(10000)}),d=await r.json();if(r.status===423&&Number.isFinite(d.lockedUntil)){draw({locked:true,lockedUntil:d.lockedUntil,events:last?.events||[]});return;}if(!r.ok||d.unavailable)throw Error("Unavailable");draw(d);}
   catch{draw(null);}finally{inflight=false;}
  }
  button.onclick=()=>{button.textContent="VENGEANCE // SECURITY";if(!panel.open)panel.showModal();refresh()};
  q("[data-setup]").onclick=()=>location.assign("/codeword/setup");q("[data-close]").onclick=()=>panel.close();q("[data-refresh]").onclick=refresh;
  panel.addEventListener("close",()=>{credential.value="";auth.hidden=true;});
  q("[data-lock]").onclick=()=>{auth.hidden=false;credential.focus();};
  q("[data-abort]").onclick=()=>{credential.value="";auth.hidden=true;};
  auth.addEventListener("submit",async event=>{
   event.preventDefault();if(executing||!last||last.locked||last.mode==="UNAVAILABLE")return;
   const value=credential.value;credential.value="";if(!value)return;
   executing=true;q("[data-lock]").disabled=true;q("[data-state]").textContent="REQUESTING CONTAINMENT // AWAITING SERVER CONFIRMATION";
   try{const options=app==="alfred"?{method:"POST",headers:{Authorization:"Bearer "+value},body:"{}"}:{method:"POST",body:new URLSearchParams({passcode:value})};
    const r=await fetch("/api/security",{...options,signal:AbortSignal.timeout(15000)});const d=await r.json();
    if(!r.ok||d.locked!==true)throw Error("CONTAINMENT NOT CONFIRMED");
    draw(d);if(app==="alfred"){try{localStorage.removeItem("alfred-key");}catch{}}
    location.reload();
   }catch{q("[data-state]").textContent="CONTAINMENT NOT CONFIRMED // REFRESH BEFORE RETRYING";}
   finally{executing=false;q("[data-lock]").disabled=!!last?.locked||last?.mode==="UNAVAILABLE";}
  });
  refresh();setInterval(()=>{if(!document.hidden)refresh()},30000);setInterval(()=>{if(panel.open)tick()},1000);
 }
 return {model,mount};
})();
