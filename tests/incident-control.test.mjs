import test from "node:test";import assert from "node:assert/strict";import {IncidentControl,incidentDenied} from "../incident-control.js";
test("shared incident store logs suspicious attempts without automatic lockout, then contains both apps on explicit lockdown",async()=>{
 const map=new Map();const tx={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v)};
 const control=new IncidentControl({storage:{transaction:fn=>fn(tx)}});
 const call=(path,body={})=>control.fetch(new Request("https://incident.internal/"+path,{method:"POST",body:JSON.stringify(body)}));
 await call("event",{kind:"alfred-signin-failed"});await call("event",{kind:"batcomputer-rate-limited"});
 let state=await (await call("status")).json();assert.equal(state.locked,false);assert.equal(state.events.length,2);
 assert.equal((await call("event",{kind:"untrusted"})).status,400);
 state=await(await call("lockdown",{source:"batcomputer"})).json();assert.equal(state.locked,true);assert.equal(state.revokedBefore,state.lockedUntil);assert.equal(incidentDenied(state).status,423);
 assert.equal((await(await call("status")).json()).locked,true);
 assert.equal(incidentDenied({unavailable:true}).status,503);
});
