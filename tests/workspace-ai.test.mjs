import test from "node:test";
import assert from "node:assert/strict";
import {selectWorkspace,validateSelection,workspaceAIRequest,confirmationIntent,reserveWorkspaceBudget,workspaceProposal,DAILY_LIMIT,SELECTOR_MODEL} from "../workspace-ai.mjs";
const store=()=>{const m=new Map();let q=Promise.resolve();const s={get:async k=>structuredClone(m.get(k)),put:async(k,v)=>m.set(k,structuredClone(v)),transaction:f=>{const p=q.then(()=>f(s));q=p.catch(()=>{});return p}};return s};
test("selector maps model output to fixed reads and never interprets returned commands",async()=>{
 const args=[];const ai={run:async (...a)=>{args.push(a);return {choices:[{message:{content:'{"op":"apps"}'}}]}}};
 assert.deepEqual(await selectWorkspace(ai,"Could you see which of my applications are connected?"),{kind:"read",command:"review my apps"});
 assert.equal(args[0][0],SELECTOR_MODEL);assert.equal(args[0][1].max_tokens,192);
 assert.equal(validateSelection({op:"exec",target:"production"},"please open"),null);
 assert.equal(validateSelection({op:"apps",command:"delete files"},"review apps"),null);
 assert.equal(validateSelection({op:"create_task",target:"x"},"what tasks do I have?"),null);
 assert.equal(validateSelection({op:"create_task",target:"x"},"do not create a task"),null);
 assert.equal(validateSelection({op:"create_task",target:"x tomorrow"},"create a task"),null);
 assert.deepEqual(validateSelection({op:"create_task",target:"Test build"},"put Test build on my tasks"),{kind:"write",op:"create_task",target:"Test build"});
 assert.equal(await selectWorkspace({run:async()=>{throw Error("quota")}},"check my apps"),null);
 assert.equal(await selectWorkspace({run:()=>new Promise(()=>{})},"check my apps",{timeout:5}),null);
});
test("authorization confirmation is exact, one-use, expired or revoked proposals fail",async()=>{
 const s=store(),p=validateSelection({op:"create_task",target:"Test build"},"put Test build on my tasks");
 const a=await workspaceProposal(s,0,{op:"save",proposal:p},0);
 assert.equal(confirmationIntent("confirm workspace action "+a.id).id,a.id);
 assert.equal(await workspaceProposal(s,1,{op:"confirm",id:a.id},1),null);
 const r=await Promise.all([workspaceProposal(s,0,{op:"confirm",id:a.id},1),workspaceProposal(s,0,{op:"confirm",id:a.id},1)]);
 assert.equal(r.filter(Boolean).length,1);
 const b=await workspaceProposal(s,0,{op:"save",proposal:p},2);
 assert.equal(await workspaceProposal(s,0,{op:"confirm",id:b.id},300002),null);
});
test("atomic daily cap survives concurrency and resets UTC",async()=>{
 const s=store();
 const a=await Promise.all(Array.from({length:DAILY_LIMIT+3},()=>reserveWorkspaceBudget(s,0)));
 assert.equal(a.filter(Boolean).length,DAILY_LIMIT);
 assert.equal(await reserveWorkspaceBudget(s,86400000),true);
 assert.equal(workspaceAIRequest("Can you tell which apps are linked?"),true);
 assert.equal(workspaceAIRequest("Search the web for apps"),false);
 assert.equal(workspaceAIRequest("How are you?"),false);
});
