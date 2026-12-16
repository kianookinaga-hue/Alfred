import test from "node:test";
import assert from "node:assert/strict";
import { inferenceServer } from "../scripts/alfred-inference-server.mjs";
const token="synthetic-test-token-at-least-32-characters",model="test-local";
test("gateway rejects weak token and cloud model",()=>{assert.throws(()=>inferenceServer({token:"weak",model}));assert.throws(()=>inferenceServer({token,model:"example:cloud"}));});
test("loopback gateway authenticates and restricts model and endpoint",async()=>{
 let calls=0;const server=inferenceServer({token,model,infer:async(m,messages)=>{calls++;assert.equal(m,model);assert.equal(messages.at(-1).content,"Hello");return "Hello.";}});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port+"/api/chat";
 const body={model,stream:false,messages:[{role:"user",content:"Hello"}]};
 const request=(b=body,key=token)=>fetch(url,{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(b)});
 try{assert.equal((await request(body,"wrong")).status,401);assert.equal((await request({...body,model:"other"})).status,400);assert.equal((await request({...body,stream:true})).status,400);const r=await request();assert.equal(r.status,200);assert.equal((await r.json()).message.content,"Hello.");assert.equal(calls,1);}finally{await new Promise(resolve=>server.close(resolve));}
});
