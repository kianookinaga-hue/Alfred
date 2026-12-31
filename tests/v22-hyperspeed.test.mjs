import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {currentContext} from "../alfred-core.mjs";
const html=readFileSync("index.html","utf8");
const local=new Function("getTime","getDate",html.slice(html.indexOf("  function previewReadOnly(text)"),html.indexOf("    if (command === \"clear conversation\")"))+"return null;}return localCommand")(()=> "7:15 AM HST",()=> "Wednesday");
test("V22 exact local integer reasoning never interprets an action or ambiguous calculation",()=>{
 for(const [q,a] of [["What is 12 plus 7?","That’s 19, sir."],["Alfred, calculate 8 times 7","That’s 56, sir."],["What is 9 divided by 3?","That’s 3, sir."],["What is -4 minus -8?","That’s 4, sir."],["What is 5 divided by 0?","Division by zero is undefined, sir."]])assert.equal(local(q),a);
 for(const q of ["What is 1 divided by 3?","Calculate 5 plus 2 and add a reminder","What is 5.5 plus 2?","What is 1 plus 2 units of insulin?","calculate 4 times 2 then times 3","Remember 1 plus 2","What is 1 plus 2 feet?"])assert.equal(local(q),null,q);
});
test("V22 cached formatters never cache time or private context",()=>{
 const a=currentContext({now:Date.parse("2026-12-31T09:59:00Z"),state:{goals:["old"]}});
 const b=currentContext({now:Date.parse("2026-12-31T10:01:00Z"),state:{goals:["new"]}});
 assert.match(a.date,/December 30/);assert.match(b.date,/December 31/);
 assert.match(a.time,/11:59 PM/);assert.match(b.time,/12:01 AM/);
 assert.deepEqual(a.goals,["old"]);assert.deepEqual(b.goals,["new"]);
});
function worker(){
 let calls=0,now=0;
 const scope={performance:{now:()=>now},setTimeout,clearTimeout,console:{log(){}},self:{location:{origin:"https://alfred.test"},postMessage(){}},mock:{async condition(input){calls++;return {emb:{dims:[1,1,1024],data:new Float32Array(1024).fill(Number(input.token_ids.data[0]))}}}}};
 vm.createContext(scope);vm.runInContext(readFileSync("inference-worker.js","utf8"),scope);
 vm.runInContext(`runtime={Tensor:class{constructor(type,data,dims){Object.assign(this,{type,data,dims})}}};isGenerating=true;tokenizerProcessor={encodeIds:text=>[text.length]};textConditionerSession={outputNames:["emb"],run:mock.condition};`,scope);
 return {scope,calls:()=>calls,advance:ms=>now+=ms,execute:code=>vm.runInContext(code,scope)};
}
test("V22 text-conditioning cache exact, bounded, short-lived, tied to model session",async()=>{
 const w=worker();
 const a=await w.execute('conditionSpeechText("hello",true)');
 assert.equal(await w.execute('conditionSpeechText("hello",true)'),a);assert.equal(w.calls(),1);
 assert.notEqual(await w.execute('conditionSpeechText("world",true)'),a);assert.equal(w.calls(),2);
 w.advance(60000);await w.execute('conditionSpeechText("world",true)');assert.equal(w.calls(),3);
 w.execute('textConditionerSession={...textConditionerSession}');await w.execute('conditionSpeechText("world",true)');assert.equal(w.calls(),4);
 await w.execute('conditionSpeechText("world",false)');assert.equal(w.calls(),5);
 await w.execute('releaseModels()');assert.equal(w.execute('textEmbeddingCache'),null);
});
test("V22 prefetch overlaps only exact next chunk and stop waits for conditioner",async()=>{
 const w=worker();let release,entered=false,terminal=false;
 w.scope.mock.condition=async input=>{
   const n=Number(input.token_ids.data[0]);
   if(n===6){entered=true;await new Promise(r=>release=r);}
   return {emb:{dims:[1,1,1024],data:new Float32Array(1024).fill(n)}};
 };
 w.execute(`textConditionerSession.run=mock.condition;voiceConditioningCache.set("custom",{});bundleMetadata={flow_lm_state_manifest:[],mimi_state_manifest:[]};flowLmMainSession={run:async()=>{isGenerating=false;return {}}};`);
 const job=w.execute('runGenerationPipeline("custom",["hello","second"],0,true,true,true)').then(()=>terminal=true);
 await new Promise(r=>setImmediate(r));assert.equal(entered,true);assert.equal(terminal,false);
 release();await job;assert.equal(terminal,true);assert.equal(w.execute('textEmbeddingCache'),null);
});
