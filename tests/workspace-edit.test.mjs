import test from "node:test";
import assert from "node:assert/strict";
import {workspaceEditIntent,editWorkspace} from "../workspace-edit.js";

function fixture(initial={},files=[]){
 const map=new Map(Object.entries(initial)), binary=new Map(files.map(f=>[f.key,f]));
 const MEMORY={
 async get(k){return map.get(k)??null;},
 async put(k,v,options){if(options)binary.set(k,{key:k,bytes:new Uint8Array(v),meta:options.metadata});else map.set(k,JSON.parse(v));},
 async list({prefix}){return {keys:[...binary.values()].filter(f=>f.key.startsWith(prefix)).map(f=>({name:f.key,metadata:f.meta}))};},
 async getWithMetadata(k){const f=binary.get(k);return f?{value:f.bytes.buffer,metadata:f.meta}:{value:null};}
 };
 return {env:{MEMORY},map,binary};
}
test("explicit commands only, with exact targets",()=>{
 assert.equal(workspaceEditIntent("Can you edit my notes?"),null);
 assert.equal(workspaceEditIntent("Tell me how to edit note Plans with text"),null);
 assert.deepEqual(workspaceEditIntent("Alfred, edit note Plans with Take a break."),{kind:"note",mode:"replace",target:"Plans",content:"Take a break."});
 assert.equal(workspaceEditIntent('replace file config.json with "hello"').content,'"hello"');
});
test("replace and append shared note; preserve identity and reject ambiguous/local notes",async()=>{
 const key="alfred-cloud-notes-v1", local="batcomputer-bridge-notes-v1";
 const {env,map}=fixture({[key]:[{id:"n",title:"Plans",content:"old"}],[local]:[{id:"x",title:"Local",content:"keep"}]});
 assert.match((await editWorkspace(env,workspaceEditIntent("edit note Plans with new"))).reply,/Saved/);
 assert.match((await editWorkspace(env,workspaceEditIntent("append more to note Plans"))).reply,/Saved/);
 assert.equal(map.get(key)[0].content,"new\nmore");
 assert.equal(map.get(key)[0].id,"n");
 assert.match((await editWorkspace(env,workspaceEditIntent("edit note Local with new"))).reply,/Nothing was changed/);
 map.set(local,[{title:"Plans",content:"other"}]);
 assert.match((await editWorkspace(env,workspaceEditIntent("edit note Plans with wrong"))).reply,/Nothing was changed/);
 assert.equal(map.get(key)[0].content,"new\nmore");
});
test("reschedule and rename entries; reject impossible dates",async()=>{
 const k="alfred-organizer-v1";
 const {env,map}=fixture({[k]:[{id:"t",kind:"event",title:"Meeting",date:"2026-12-09",time:"12:00",done:false}]});
 assert.match((await editWorkspace(env,workspaceEditIntent("reschedule event Meeting to 2026-02-30"))).reply,/Invalid date/);
 assert.match((await editWorkspace(env,workspaceEditIntent("reschedule event Meeting to 2026-12-10 at 14:30"))).reply,/Saved/);
 assert.match((await editWorkspace(env,workspaceEditIntent("rename event Meeting to Planning"))).reply,/Saved/);
 assert.deepEqual(map.get(k)[0],{id:"t",kind:"event",title:"Planning",date:"2026-12-10",time:"14:30",done:false});
});
test("edit shared text file and retain previous content; reject invalid JSON",async()=>{
 const bytes=new TextEncoder().encode('{"a":1}'),key="shared-library:file:test";
 const {env,binary}=fixture({},[{key,bytes,meta:{name:"config.json",id:"test",size:bytes.length,digest:"old"}}]);
 assert.match((await editWorkspace(env,workspaceEditIntent("replace file config.json with not JSON"))).reply,/invalid JSON/);
 assert.match((await editWorkspace(env,workspaceEditIntent('replace file config.json with {"a":2}'))).reply,/Saved/);
 assert.equal(new TextDecoder().decode(binary.get(key).bytes),'{"a":2}');
 assert.equal(new TextDecoder().decode(binary.get("shared-library:previous:test").bytes),'{"a":1}');
});
