import test from "node:test";
import assert from "node:assert/strict";
import {workspaceReadIntent,readWorkspace} from "../workspace-access.js";
test("read-only routing excludes mutations and ordinary conversation",()=>{
 assert.equal(workspaceReadIntent("Show my equipment"),"equipment");
 assert.equal(workspaceReadIntent("List my files"),"files");
 assert.equal(workspaceReadIntent("Check Batcomputer status"),"status");
 assert.equal(workspaceReadIntent("Read system diagnostics"),"engineering");
 assert.equal(workspaceReadIntent("List shared files"),"shared-files");
 assert.equal(workspaceReadIntent("Delete my files"),null);
 assert.equal(workspaceReadIntent("Open my files"),null);
 assert.equal(workspaceReadIntent("Hello"),null);
});
test("reads actual equipment and distinguishes failure",async()=>{
 const env={MEMORY:{},JOURNAL_STORE:{getByName:()=>({fetch:async()=>Response.json({records:[{equipment:"Test kit",kind:"Maintenance",due:"2026-12-20",details:"Inspect"}]})})}};
 assert.match((await readWorkspace(env,"equipment")).reply,/Test kit.*Inspect/);
 assert.match((await readWorkspace({MEMORY:{}},"equipment")).reply,/unavailable/);
});
test("distinguishes shared and desktop filenames and never claims local bytes",async()=>{
 const env={MEMORY:{list:async()=>({keys:[{metadata:{name:"shared.txt"}}]}),get:async k=>k.endsWith("files-v1")?[{name:"desktop.txt"}]:null}};
 const r=await readWorkspace(env,"files");
 assert.match(r.reply,/desktop.txt/); assert.match(r.reply,/shared.txt/); assert.match(r.reply,/contents are not synchronized/);
});
test("stale heartbeat and missing reports are reported accurately",async()=>{
 const env={MEMORY:{get:async k=>k.endsWith("status-v1")?{updated:Date.now()-60000,openApps:[]}:null}};
 assert.match((await readWorkspace(env,"status")).reply,/stale/);
 assert.match((await readWorkspace(env,"engineering")).reply,/No engineering reports/);
});
