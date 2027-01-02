import test from "node:test";
import assert from "node:assert/strict";
import {messageOperation,proactiveCandidate,reserveProactive,appendProactive} from "../messages-store.mjs";
import {messagesPublic,messagesPage} from "../messages-ui.mjs";
import {mergeSharedHistory} from "../conversation-continuity.js";
const store=()=>{const m=new Map();return {get:async k=>structuredClone(m.get(k)),put:async(k,v)=>m.set(k,structuredClone(v)),transaction:async fn=>fn({get:async k=>structuredClone(m.get(k)),put:async(k,v)=>m.set(k,structuredClone(v))})}};
const now=Date.parse("2027-01-01T12:00:00-10:00"),id=crypto.randomUUID();
test("message ledger claims once, persists read receipt and rejects duplicate execution",async()=>{
 const s=store(),op=(action,extra={})=>messageOperation(s,{action,epoch:0,id,...extra},now);
 assert.equal((await op("messages-begin",{text:"Hello"})).claimed,true);
 assert.equal((await op("messages-begin",{text:"Hello"})).duplicate,true);
 assert.equal((await op("messages-begin",{id:crypto.randomUUID(),text:"Other"})).status,409);
 const result=await op("messages-finish",{reply:"Hello, sir."});
 assert.equal(result.rows[0].state,"read");assert.equal(result.rows[1].text,"Hello, sir.");
 assert.equal((await op("messages-begin",{text:"Hello"})).duplicate,true);
 assert.equal((await messageOperation(s,{action:"messages-list",epoch:1},now)).rows.length,0);
});
test("expired pending turn cannot be executed again or marked read",async()=>{
 const s=store();await messageOperation(s,{action:"messages-begin",epoch:0,id,text:"Hello"},now);
 const r=await messageOperation(s,{action:"messages-begin",epoch:0,id,text:"Hello"},now+130000);
 assert.equal(r.duplicate,true);assert.equal(r.rows[0].state,"uncertain");assert.equal(r.pending,false);
});
test("fresh proactive evidence respects quiet hours, duplicates and cooldown",async()=>{
 const s=store(),v={unified:{current:true,at:now,evidence:{organizer:{status:"recorded",tasks:1,conflicts:1}}}};
 const c=proactiveCandidate(v,now);assert.match(c.text,/overlapping/);assert.match(proactiveCandidate(v,now,[c.key]).text,/task priorities/);
 assert.equal(proactiveCandidate(v,now+1000000),null);
 assert.equal(proactiveCandidate({unified:{...v.unified,at:now+10*3600000}},now+10*3600000),null);
 assert.equal(await reserveProactive(s,0,c,now),true);
 assert.equal(await reserveProactive(s,0,c,now+3600000),false);
 assert.equal(await reserveProactive(s,0,{...c,key:"2027-01-01:tasks"},now+60000),false);
 await appendProactive(s,0,c.text,now,"event");await appendProactive(s,0,c.text,now,"event");
 assert.equal((await messageOperation(s,{action:"messages-list",epoch:0},now)).rows.length,1);
});
test("PWA is separately scoped and service worker deep links only to messages",async()=>{
 const m=await messagesPublic("/messages/manifest.webmanifest").json();assert.equal(m.id,"/messages/");assert.equal(m.scope,m.id);
 assert.match(await messagesPublic("/messages/sw.js").text(),/openWindow\('\/messages\/\?history=1'\)/);
 const icon=await messagesPublic("/messages/icon.png").arrayBuffer();assert.equal(new Uint8Array(icon)[0],137);
 const page=await messagesPage().text();assert.match(page,/#42171c/);assert.match(page,/IMG_5336.jpeg/);assert.match(page,/Alfred is typing/);assert.doesNotMatch(page,/innerHTML/);
});
test("shared text history supersedes stale overlapping voice transcript",()=>{
 const local=[{role:"user",content:"Voice"},{role:"assistant",content:"Voice reply"}],shared=[...local,{role:"user",content:"Text"},{role:"assistant",content:"Text reply"}];
 assert.deepEqual(mergeSharedHistory(shared,local),shared);
});
test("V42.1 sends the approved shell before the private history resolves, then escapes bootstrap data",async()=>{
 let release;
 const history=new Promise(resolve=>{release=resolve});
 const page=messagesPage(()=>history);
 assert.match(page.headers.get("Cache-Control"),/no-store/);
 const reader=page.body.getReader(),decoder=new TextDecoder();
 const shell=decoder.decode((await reader.read()).value);
 assert.match(shell,/Alfred is typing/);
 assert.match(shell,/Message Alfred/);
 assert.doesNotMatch(shell,/<script type="application\/json" id="messages-bootstrap"[^>]*>/);
 const text="</script><img src=x onerror=alert(1)> & private";
 const data={rows:[{id:"test",text,role:"assistant",at:now}],pending:false};
 release(data);
 const suffix=decoder.decode((await reader.read()).value);
 const json=suffix.match(/id="messages-bootstrap"[^>]*>([\s\S]*?)<\/script>/)[1];
 assert.deepEqual(JSON.parse(json),data);
 assert.doesNotMatch(json,/<[a-z/]/i);
 assert.equal((await reader.read()).done,true);
});
test("V42.1 bootstrap failure still returns the shell and a null fallback, without leaking errors",async()=>{
 const page=messagesPage(async()=>{throw Error("private secret")});
 const html=await page.text();
 assert.match(html,/id="messages-bootstrap"[^>]*>null<\/script>/);
 assert.doesNotMatch(html,/private secret/);
 assert.match(html,/bootTimeout=setTimeout/);
 assert.match(html,/if\(!menu.hidden\)setup\(\)/);
 assert.doesNotMatch(html,/setInterval\(refresh,10000\);refresh\(\);setup\(\)/);
});
test("V42.1 a cancelled navigation does not write a stale streamed history",async()=>{
 let release;const history=new Promise(resolve=>{release=resolve});
 const reader=messagesPage(()=>history).body.getReader();
 await reader.read();await reader.cancel();release({rows:[],pending:false});await Promise.resolve();
});

import {makeConversationOptions} from "../alfred-core.mjs";
test("fresh conversation preserves old memory as archived reference rather than active dialogue",()=>{
 const history=[{role:"user",content:"Earlier task"},{role:"assistant",content:"Earlier reply"}];
 const turn={history,profile:{facts:[]},context:{}};
 const fresh=makeConversationOptions({message:"Hello",turn,persona:"Alfred",freshConversation:true,sessionPolicy:true});
 assert.equal(fresh.messages.length,2);assert.match(fresh.messages[0].content,/Earlier task/);assert.match(fresh.messages[0].content,/archived reference data/);
 assert.equal(fresh.messages[1].content,"Hello");
 const resumed=makeConversationOptions({message:"Continue",turn,persona:"Alfred",sessionPolicy:true});
 assert.equal(resumed.messages[1].content,"Earlier task");assert.equal(resumed.messages[2].content,"Earlier reply");
});
