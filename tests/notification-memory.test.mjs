import test from "node:test";
import assert from "node:assert/strict";
import {beginNotification,finishNotification,notificationHistory,notificationContext,describeNotifications,notificationIntent,readNotificationHistory,NOTIFICATION_LEDGER} from "../notification-memory.js";
import {PushCenter,generateVapid,b64,pushApi} from "../notifications.js";
function fixture(){
 const data=new Map();let queue=Promise.resolve();
 const store={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),delete:async k=>data.delete(k),list:async({prefix,limit=100})=>new Map([...data].filter(([k])=>k.startsWith(prefix)).slice(0,limit)),transaction:fn=>{const p=queue.then(()=>fn(store));queue=p.catch(()=>{});return p}};
 let security={revokedBefore:7};const center=Object.create(PushCenter.prototype);center.state={storage:store};center.checkinSecurity=async()=>security;
 const env={INCIDENT_CONTROL:{getByName:()=>({fetch:async()=>Response.json(security)})},PUSH_CENTER:{idFromName:()=>1,get:()=>({fetch:(url,init)=>center.fetch(new Request(url,init))})}};
 center.env=env;
 return {data,store,center,env,lock:()=>{security={locked:true,revokedBefore:8}}};
}
test("actual transport records intent before push, exact content and acceptance after push, separating applications",async()=>{
 const f=fixture(),pair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const subscription={endpoint:"https://web.push.apple.com/test",keys:{p256dh:b64(await crypto.subtle.exportKey("raw",pair.publicKey)),auth:b64(crypto.getRandomValues(new Uint8Array(16)))}};
 f.center.keys=await generateVapid();let checks=0;const before=globalThis.fetch;
 globalThis.fetch=async()=>{
  const history=await readNotificationHistory(f.env);
  assert.equal(history.records[0].status,"sending");
  assert.equal(history.records[0].body,checks===0?"Research finished.":"Calendar reminder.");
  return new Response(null,{status:checks++===0?201:503});
 };
 try{
  assert.equal(await f.center.deliver("sub:alfred:1",{app:"alfred",subscription},"runtime-research","Research finished."),true);
  assert.equal(await f.center.deliver("sub:batcomputer:1",{app:"batcomputer",subscription},"calendar","Calendar reminder."),false);
  const history=await readNotificationHistory(f.env);
  const alfred=history.records.find(x=>x.app==="alfred"),bat=history.records.find(x=>x.app==="batcomputer");
  assert.equal(alfred.status,"accepted");assert.equal(alfred.reason,"verified public research references were collected");
  assert.equal(bat.status,"failed");assert.equal(bat.body,"Calendar reminder.");
  const reply=describeNotifications(history,notificationIntent("Did you send me a notification?"));
  assert.match(reply,/Research finished/);assert.match(reply,/accepted/);assert.match(reply,/cannot yet confirm/);assert.doesNotMatch(reply,/Calendar reminder/);
  assert.match(describeNotifications(history,notificationIntent("What notification did the Batcomputer send?")),/delivery attempt failed/);
  assert.match(notificationContext(history),/phone display or reading is never confirmed/);
  assert.doesNotMatch(JSON.stringify(history),/web.push.apple.com|p256dh|sub:alfred|notificationId/);
  assert.equal((await f.store.get("delivery:sub:alfred:1")).accepted,true);
 }finally{globalThis.fetch=before}
});
test("legacy receipts are preserved without inventing text; writes are concurrent and bounded per app",async()=>{
 const f=fixture();
 await f.store.put("sub:alfred:old",{app:"alfred",epoch:7});
 await f.store.put("delivery:sub:alfred:old",{at:Date.now()-1000,tag:"awareness-review",accepted:true});
 let history=await notificationHistory(f.store);
 assert.equal(history.records[0].body,null);assert.equal(history.records[0].legacy,true);
 assert.match(describeNotifications(history,{app:"alfred"}),/exact message text wasn't saved/);
 const ids=await Promise.all(Array.from({length:40},(_,i)=>beginNotification(f.store,"batcomputer","test","test "+i)));
 await Promise.all(ids.map((id,i)=>finishNotification(f.store,id,"device"+i,"test",{ok:true})));
 history=await notificationHistory(f.store);
 assert.equal(history.records.filter(x=>x.app==="batcomputer").length,32);
 assert.equal(history.records.filter(x=>x.app==="alfred").length,1);
 assert.ok(history.records.every(r=>r.status==="accepted"));
 assert.equal((await f.store.get(NOTIFICATION_LEDGER)).records.length,33);
});
test("history is internal, rejects stale epoch, and refuses access during lockdown",async()=>{
 const f=fixture();await beginNotification(f.store,"alfred","test","Private content");
 const internal=body=>f.center.fetch(new Request("https://push.internal/",{method:"POST",body:JSON.stringify(body)}));
 assert.equal((await internal({app:"alfred",action:"notification-history",epoch:6})).status,403);
 assert.equal((await internal({app:"batcomputer",action:"notification-history",epoch:7})).status,400);
 const publicRequest=new Request("https://alfred.test/api/notifications",{method:"POST",headers:{Origin:"https://alfred.test"},body:JSON.stringify({action:"notification-history"})});
 assert.equal((await pushApi(publicRequest,f.env,"alfred",7)).status,400);
 f.lock();assert.equal(await readNotificationHistory(f.env),null);
 assert.equal((await internal({app:"alfred",action:"notification-history",epoch:8})).status,403);
});
test("natural recall routes bypass generation without hijacking unrelated commands",()=>{
 for(const s of ["Did you just send me a notification?","Why did you send me that notification?","What was your last notification?","What did the Batcomputer send me in the notification?","List my notifications","Do you remember the notification you sent?"])assert.ok(notificationIntent(s),s);
 for(const s of ["Send me a notification","Please send me a notification","How do I enable notifications?","What is a push notification?","Write a note about notifications","What did you tell me about bikes?"]) {
  assert.equal(notificationIntent(s),null,s);
 }
 assert.equal(notificationIntent("List my notifications").app,"all");
 assert.equal(notificationIntent("What did the Batcomputer send me in the notification?").app,"batcomputer");
});
