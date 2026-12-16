import test from "node:test";
import assert from "node:assert/strict";
import { dedicatedRequested, dedicatedReply } from "../dedicated-model.js";
const env={ALFRED_INFERENCE_MODE:"dedicated",ALFRED_INFERENCE_URL:"https://inference.example.com/api/chat",ALFRED_INFERENCE_TOKEN:"synthetic-token",ALFRED_INFERENCE_MODEL:"local-model"};
const options={messages:[{role:"user",content:"Hello"}],max_tokens:100,temperature:0.2};
test("dedicated mode is explicitly selected",()=>{assert.equal(dedicatedRequested(env),true);assert.equal(dedicatedRequested({}),false);});
test("owner endpoint and authentication are fixed, with no redirects",async()=>{const r=await dedicatedReply(env,options,async(url,req)=>{assert.equal(url,env.ALFRED_INFERENCE_URL);assert.equal(req.redirect,"error");assert.equal(req.headers.Authorization,"Bearer synthetic-token");assert.equal(JSON.parse(req.body).stream,false);return {ok:true,json:async()=>({done:true,message:{content:"Hello."}})};});assert.equal(r.response,"Hello.");});
test("invalid configuration never sends private context",async()=>{for(const patch of [{ALFRED_INFERENCE_URL:"http://example.com/api/chat"},{ALFRED_INFERENCE_URL:"https://user:pass@example.com/api/chat"},{ALFRED_INFERENCE_TOKEN:""},{ALFRED_INFERENCE_MODEL:"test:cloud"}])await assert.rejects(dedicatedReply({...env,...patch},options,()=>assert.fail("must not fetch")));});
test("provider failure and partial response are rejected",async()=>{await assert.rejects(dedicatedReply(env,options,async()=>({ok:false})),/unavailable/);await assert.rejects(dedicatedReply(env,options,async()=>({ok:true,json:async()=>({done:false,message:{content:"partial"}})})),/Invalid/);});
