import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileMemory,localModelReply} from "../scripts/alfred-local.mjs";
test("local model adapter never targets a remote URL and requests nonstreaming output",async()=>{
 const reply=await localModelReply("test-model",[{role:"user",content:"Hello"}],async(url,opts)=>{
  assert.equal(url,"http://127.0.0.1:11434/api/chat");
  assert.equal(opts.redirect,"error");
  assert.equal(JSON.parse(opts.body).stream,false);
  return {ok:true,json:async()=>({done:true,message:{content:"Hello."}})};
 });
 assert.equal(reply,"Hello.");
});
test("cloud model identifiers and incomplete replies fail without a fallback",async()=>{
 await assert.rejects(localModelReply("example:cloud",[],async()=>{throw Error("must not fetch")}),/installed local model/);
 await assert.rejects(localModelReply("test",[],async()=>({ok:true,json:async()=>({done:false,message:{content:"Partial"}})})),/Incomplete/);
});
test("local memory persists across sessions and supports deletion",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"alfred-test-"));
 try{
  const path=join(directory,"memory.json");
  let memory=await fileMemory(path);
  await memory.put("fact:a",JSON.stringify({value:"A"}));
  memory=await fileMemory(path);
  assert.deepEqual(await memory.get("fact:a","json"),{value:"A"});
  assert.equal((await memory.list({prefix:"fact:"})).keys.length,1);
  await memory.delete("fact:a");
  assert.equal(await (await fileMemory(path)).get("fact:a","json"),null);
 }finally{await rm(directory,{recursive:true,force:true});}
});
