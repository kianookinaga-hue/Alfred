// Owner-only Web Push transport. Keys and subscriptions live in a private Durable Object.
const enc=new TextEncoder(), u8=x=>new Uint8Array(x);
const concat=(...parts)=>{const a=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){a.set(p,i);i+=p.length}return a};
export const b64=x=>btoa(String.fromCharCode(...u8(x))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
export const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const json=(x,status=200)=>Response.json(x,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const named=app=>app==="batcomputer"?"Batcomputer":"Alfred";
const icon=app=>app==="batcomputer"?"/batcomputer-192.png":"/alfred-icon-192-v2.png";
const validApp=a=>a==="alfred"||a==="batcomputer";
export function validSubscription(s){
 try{if(!s||typeof s.endpoint!=="string"||s.endpoint.length>2000)return false;
 const u=new URL(s.endpoint),h=u.hostname;
 if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash||!((h==="web.push.apple.com"||h.endsWith(".push.apple.com"))||h==="fcm.googleapis.com"||h==="updates.push.services.mozilla.com"))return false;
 if(!/^[A-Za-z0-9_-]+$/.test(s.keys?.p256dh)||!/^[A-Za-z0-9_-]+$/.test(s.keys?.auth))return false;
 const p=unb64(s.keys.p256dh);return p.length===65&&p[0]===4&&unb64(s.keys.auth).length===16;
 }catch{return false}
}
async function hkdf(input,salt,info,n){
 const key=await crypto.subtle.importKey("raw",input,"HKDF",false,["deriveBits"]);
 return u8(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},key,n*8));
}
export async function encryptPush(subscription,payload){
 const receiver=unb64(subscription.keys.p256dh),auth=unb64(subscription.keys.auth);
 const remote=await crypto.subtle.importKey("raw",receiver,{name:"ECDH",namedCurve:"P-256"},false,[]);
 const pair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const sender=u8(await crypto.subtle.exportKey("raw",pair.publicKey));
 const secret=u8(await crypto.subtle.deriveBits({name:"ECDH",public:remote},pair.privateKey,256));
 const ikm=await hkdf(secret,auth,concat(enc.encode("WebPush: info\0"),receiver,sender),32);
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const key=await hkdf(ikm,salt,enc.encode("Content-Encoding: aes128gcm\0"),16);
 const nonce=await hkdf(ikm,salt,enc.encode("Content-Encoding: nonce\0"),12);
 const aes=await crypto.subtle.importKey("raw",key,"AES-GCM",false,["encrypt"]);
 const data=concat(enc.encode(JSON.stringify(payload)),Uint8Array.of(2));
 if(data.length+16>4096)throw Error("Notification too long");
 const cipher=u8(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce},aes,data));
 return concat(salt,Uint8Array.of(0,0,16,0,65),sender,cipher);
}
export async function generateVapid(){
 const p=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
 return {privateJwk:await crypto.subtle.exportKey("jwk",p.privateKey),publicKey:b64(await crypto.subtle.exportKey("raw",p.publicKey))};
}
async function send(s,payload,keys){
 const key=await crypto.subtle.importKey("jwk",keys.privateJwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
 const aud=new URL(s.endpoint).origin;
 const message=b64(enc.encode(JSON.stringify({typ:"JWT",alg:"ES256"})))+"."+b64(enc.encode(JSON.stringify({aud,exp:Math.floor(Date.now()/1000)+3600,sub:"https://alfred.kianookinaga.workers.dev"})));
 const sig=b64(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,enc.encode(message)));
 const body=await encryptPush(s,payload);
 return fetch(s.endpoint,{method:"POST",redirect:"error",headers:{"Authorization":"vapid t="+message+"."+sig+", k="+keys.publicKey,"TTL":"900","Urgency":"normal","Content-Type":"application/octet-stream","Content-Encoding":"aes128gcm"},body,signal:AbortSignal.timeout(8000)});
}
const keyFor=async(app,endpoint)=>"sub:"+app+":"+b64(await crypto.subtle.digest("SHA-256",enc.encode(endpoint)));
export function dueReminders(rows,now){
 return (Array.isArray(rows)?rows:[]).filter(x=>x&&!x.done&&typeof x.id==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&/^\d{2}:\d{2}$/.test(x.time)).map(x=>({id:x.id,at:Date.parse(x.date+"T"+x.time+":00-10:00")})).filter(x=>x.at>now&&x.at<=now+3600000);
}
export class PushCenter {
 constructor(state,env){this.state=state;this.env=env;this.keys=null;state.blockConcurrencyWhile(async()=>{this.keys=await state.storage.get("vapid");if(!this.keys){this.keys=await generateVapid();await state.storage.put("vapid",this.keys)}})}
 async fetch(request){
  try{
   if(request.method!=="POST")return json({error:"Method not allowed"},405);
   const b=await request.json(),app=b.app;
   if(b.action==="scheduled"){await this.run(b.now,b.reportCount,b.epoch);return json({ok:true})}
   if(!validApp(app))return json({error:"Invalid app"},400);
   if(b.action==="key")return json({publicKey:this.keys.publicKey});
   if(!validSubscription(b.subscription))return json({error:"Invalid subscription"},400);
   const id=await keyFor(app,b.subscription.endpoint),store=this.state.storage,existing=await store.get(id);
   if(b.action==="disable"){await store.delete(id);return json({ok:true})}
   if(b.action==="enable"){
    if(!existing&&(await store.list({prefix:"sub:",limit:13})).size>=12)return json({error:"Device limit reached"},409);
    await store.put(id,{app,subscription:b.subscription,epoch:b.epoch||0,lastTest:existing?.lastTest||0,sent:existing?.epoch===b.epoch?existing.sent||{}:{}});return json({ok:true})
   }
   if(b.action==="test"){
    if(!existing||existing.epoch!==(b.epoch||0))return json({error:"Enable notifications first"},409);
    if(Date.now()-existing.lastTest<30000)return json({error:"Test limited to once every 30 seconds"},429);
    existing.lastTest=Date.now();await store.put(id,existing);
    const result=await this.deliver(id,existing,"test","Notification test received. All systems operational.");
    return result?json({ok:true,accepted:true}):json({error:"Push service did not accept notification"},502)
   }
   return json({error:"Unknown action"},400)
  }catch{return json({error:"Notification service unavailable"},503)}
 }
 async deliver(id,row,tag,body){
  try{const response=await send(row.subscription,{title:named(row.app),body,tag,icon:icon(row.app)},this.keys);
   if(response.status===404||response.status===410){await this.state.storage.delete(id);return false}
   return response.ok;
  }catch{return false}
 }
 async run(now,reportCount,epoch){
  const rows=await this.env.MEMORY.get("alfred-organizer-v1","json");
  const reminders=dueReminders(rows,now),store=this.state.storage,subs=await store.list({prefix:"sub:",limit:12});
  for(const [id,row] of subs){
   if(row.epoch!==(epoch||0)){await store.delete(id);continue}
   const sent=Object.fromEntries(Object.entries(row.sent||{}).filter(([,t])=>t>now-86400000));
   const due=reminders.filter(x=>!sent[x.id+":"+x.at]);
   let changed=false;
   if(due.length&&await this.deliver(id,row,"calendar","Upcoming calendar entry. Open the app to review your schedule.")){for(const x of due)sent[x.id+":"+x.at]=now;changed=true}
   if(reportCount>0&&await this.deliver(id,row,"report","Scheduled report is ready. Open the app to review."))changed=true;
   if(changed&&await store.get(id))await store.put(id,{...row,sent});
  }
 }
}
export function centerCall(env,body){
 if(!env.PUSH_CENTER)return Promise.resolve(json({error:"Notification service not configured"},503));
 return env.PUSH_CENTER.get(env.PUSH_CENTER.idFromName("owner")).fetch("https://push.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
}
export async function pushApi(request,env,app,epoch){
 if(request.method!=="POST"||request.headers.get("Origin")!==new URL(request.url).origin)return json({error:"Forbidden"},403);
 const raw=await request.text();if(raw.length>6000)return json({error:"Request too large"},413);
 let b;try{b=JSON.parse(raw)}catch{return json({error:"Invalid JSON"},400)}
 return centerCall(env,{action:b?.action==="scheduled"?"invalid":b?.action,subscription:b?.subscription,app,epoch:epoch||0});
}
export function pushAssets(path,app){
 if(path==="/notification-sw.js")return new Response("self.addEventListener('push',e=>{let d={};try{d=e.data?.json()||{}}catch{}e.waitUntil(self.registration.showNotification("+JSON.stringify(named(app))+",{body:typeof d.body==='string'?d.body:'New notification. Open the app to review.',icon:"+JSON.stringify(icon(app))+",tag:typeof d.tag==='string'?d.tag:'notice',data:{url:'/'}}))});self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil((async()=>{const list=await clients.matchAll({type:'window',includeUncontrolled:true});for(const c of list){if(new URL(c.url).origin===self.location.origin){await c.focus();return}}await clients.openWindow('/')})())});",{headers:{"Content-Type":"application/javascript; charset=utf-8","Cache-Control":"no-cache","Service-Worker-Allowed":"/","X-Content-Type-Options":"nosniff"}});
 if(path!=="/notifications")return null;
 const nonce=crypto.randomUUID();
 const page='<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>'+named(app)+' Notifications</title><style>body{background:#090a0c;color:#dedede;font:16px system-ui;margin:0;padding:24px}main{max-width:480px;margin:auto}h1{font-size:22px;letter-spacing:2px;color:#d08b8d}button,a{display:block;box-sizing:border-box;width:100%;margin:12px 0;padding:14px;color:#eee;background:#1a1719;border:1px solid #74383c;text-align:center;font:inherit}button:disabled{opacity:.45}p{line-height:1.6;color:#bcbcbc}</style><main><h1>'+named(app).toUpperCase()+' // NOTIFICATIONS</h1><p>Private previews. Calendar and report reminders only after you enable this device.</p><button id="enable" disabled>ENABLE NOTIFICATIONS</button><button id="test" disabled>SEND TEST NOTIFICATION</button><button id="disable" disabled>DISABLE THIS DEVICE</button><p id="status" role="status">Connecting…</p><a href="/">RETURN TO SYSTEM</a></main><script nonce="'+nonce+'">('+"function client(){\n const $=id=>document.getElementById(id),status=s=>$(\"status\").textContent=s;\n let reg,key,sub;\n const api=async(action,subscription)=>{const r=await fetch(\"/api/notifications\",{method:\"POST\",headers:{\"Content-Type\":\"application/json\"},body:JSON.stringify({action,subscription}),credentials:\"same-origin\"});const d=await r.json();if(!r.ok)throw Error(d.error||\"Request failed\");return d};\n const buttons=()=>{$(\"enable\").disabled=!reg||!key;$(\"test\").disabled=!sub;$(\"disable\").disabled=!sub};\n const guard=fn=>async()=>{for(const b of document.querySelectorAll(\"button\"))b.disabled=true;try{await fn()}catch(e){status(e.message||\"Notification request failed\")}finally{buttons()}};\n $(\"enable\").onclick=guard(async()=>{if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(atob(key.replace(/-/g,\"+\").replace(/_/g,\"/\")),c=>c.charCodeAt(0))});await api(\"enable\",sub.toJSON());status(\"Notifications enabled. Send a test and lock your phone.\")});\n $(\"test\").onclick=guard(async()=>{await api(\"test\",sub.toJSON());status(\"Push service accepted the test. Check Notification Center.\")});\n $(\"disable\").onclick=guard(async()=>{await api(\"disable\",sub.toJSON());await sub.unsubscribe();sub=null;status(\"Notifications disabled on this device.\")});\n (async()=>{try{if(!(\"serviceWorker\" in navigator)||!(\"PushManager\" in window))throw Error(\"Install this app on your Home Screen, then reopen it.\");await navigator.serviceWorker.register(\"/notification-sw.js\");reg=await navigator.serviceWorker.ready;key=(await api(\"key\")).publicKey;sub=await reg.pushManager.getSubscription();status(sub?\"Subscription found. Enable again to confirm registration.\":\"Ready. Tap Enable Notifications.\")}catch(e){status(e.message)}finally{buttons()}})();\n}"+')()</script></html>';
 return new Response(page,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'; connect-src 'self'; worker-src 'self'; base-uri 'none'; frame-ancestors 'none'","X-Content-Type-Options":"nosniff"}});
}
