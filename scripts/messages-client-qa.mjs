// Execute the actual browser JavaScript emitted by the bundled Worker, not
// the original function. This catches bundler helper leakage and startup errors.
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
export async function exerciseMessagesClient(html,{fail=false,notification=false}={}){
 const nodes=new Map(),events=new Map(),timers=[],requests=[];
 function element(){
  return {textContent:"",value:"",hidden:true,disabled:true,children:[],scrollTop:0,scrollHeight:0,clientHeight:0,
   get childElementCount(){return this.children.length},classList:{add(){},remove(){}},append(...x){this.children.push(...x)},
   replaceChildren(...x){this.children=x},remove(){},setAttribute(){},focus(){}};
 }
 function get(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)}
 const document={hidden:false,getElementById:get,createElement:element,createDocumentFragment:element,
  addEventListener:(type,fn)=>events.set(type,fn),dispatchEvent:e=>events.get(e.type)?.(e)};
 get("status").textContent="Connecting…";
 const data=html.match(/<script type="application\/json" id="messages-bootstrap"[^>]*>([\s\S]*?)<\/script>/)?.[1];
 assert.ok(data,"missing bootstrap data");get("messages-bootstrap").textContent=fail?"null":data;
 const context={document,navigator:{onLine:true},window:{addEventListener(){}},location:{search:notification?"?history=1":"",replace(){throw Error("Unexpected sign-in")},reload(){}},history:{replaceState(){}},URLSearchParams,
  Event:class{constructor(type){this.type=type}},Intl,AbortSignal,crypto,
  setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length},clearTimeout(){},setInterval(){},requestIdleCallback(){},
  fetch:async(path,options)=>{requests.push({path,body:JSON.parse(options.body)});if(fail)throw Error("offline");throw Error("Unexpected startup request")}};
 const scripts=[...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].filter(x=>!x[1].includes("application/json"));
 assert.equal(scripts.length,2);
 for(const script of scripts)runInNewContext(script[2],context,{timeout:1000});
 if(fail){
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(get("status").textContent,"Unavailable");assert.equal(get("retry").hidden,false);
  assert.equal(requests.length,1);
 }else{
  assert.equal(get("status").textContent,"Online");
  assert.equal(requests.length,0);
  assert.ok(get("feed").children.length>0);
  const textOf=node=>[node.textContent,...node.children.flatMap(child=>textOf(child))].join(" ");
  const prior=JSON.parse(data).rows;
  if(prior.length){
   const last=prior.at(-1).text;
   assert.equal(textOf(get("feed")).includes(last),notification);
   get("history-toggle").onclick();
   assert.equal(textOf(get("feed")).includes(last),!notification);
   get("new-conversation").onclick();
   assert.equal(textOf(get("feed")).includes(last),false);
   assert.match(textOf(get("feed")),/sir. What’s on your mind/);
  }
  assert.equal(get("retry").hidden,true);
  get("message").value="Hello, Alfred";get("message").oninput();
  assert.equal(get("send").disabled,false);
 }
}
