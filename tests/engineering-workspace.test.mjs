import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const load = async name => {
  let source = await readFile(new URL("../" + name, import.meta.url), "utf8");
  // The repository's Worker modules use ESM .js; use a data URL for standalone modules.
  return import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
};
const {engineeringReadiness} = await load("engineering-readiness.js");
const {equipmentRequest,validServiceDate} = await load("workspace-equipment.js");
const {optimizationReport} = await load("optimization-core.js");

test("engineering observations remain bounded and propose review instead of deployment", () => {
  const diag={at:"2026-12-07T02:00:00Z",ok:false,checks:[]};
  const history=Array.from({length:100},(_,i)=>({at:new Date(1700000000000+i*1000).toISOString(),ok:false,ms:300}));
  const report=engineeringReadiness(diag,{measurements:[{operation:"cognitive-state-kv-read",elapsedMs:300}]},history);
  assert.equal(report.history.length,96);
  assert.equal(report.p95Ms,300);
  assert.ok(report.proposals.some(x=>x.kind==="reliability"));
  assert.ok(report.proposals.some(x=>x.kind==="performance"));
  assert.equal(report.release.automaticDeployment,false);
  assert.equal(report.release.productionApprovalRequired,true);
});
test("optimization distinguishes missing, fast and slow measurements",()=>{
  const make=elapsedMs=>({at:"2026-12-07",checks:[{name:"memory-read",ok:true,elapsedMs}]});
  assert.equal(optimizationReport({at:"2026-12-07",checks:[]}).status,"insufficient-data");
  assert.equal(optimizationReport(make(10)).status,"within-budget");
  assert.equal(optimizationReport(make(300)).status,"review-suggested");
});
test("shared equipment supports CRUD, validates dates and prevents stale edits",async()=>{
  let rows,seq=0;
  const storage={get:async()=>rows,put:async(k,v)=>{rows=v},transaction:async f=>f(storage)};
  const call=body=>equipmentRequest(storage,body,()=>String(++seq),()=>"2026-12-06T00:00:00Z");
  const original={equipment:"Laptop",kind:"Maintenance",due:"2027-01-01",details:"Test"};
  const a=await call({action:"equipment-save",record:original});
  const b=await call({action:"equipment-save",record:{...a.record,details:"Updated"}});
  assert.equal(b.record.details,"Updated");
  assert.equal((await call({action:"equipment-save",record:a.record})).status,409);
  assert.equal((await call({action:"equipment-list"})).records.length,1);
  assert.equal((await call({action:"equipment-remove",id:a.record.id})).removed,true);
  assert.equal((await call({action:"equipment-list"})).records.length,0);
  assert.equal(validServiceDate("2027-02-30"),false);
});
test("journal batches reject duplicate IDs and invalid dates", async()=>{
  const source=await readFile(new URL("../journal-store.js",import.meta.url),"utf8");
  const validator=source.slice(source.indexOf("export function validateJournalBatch"),source.indexOf("const legacyKey"));
  const {validateJournalBatch}=await import("data:text/javascript;base64,"+Buffer.from(validator).toString("base64"));
  const entry={id:"test",content:"Journal entry",created:"2026-12-06T00:00:00Z"};
  assert.equal(validateJournalBatch([entry]),true);
  assert.equal(validateJournalBatch([entry,entry]),false);
  assert.equal(validateJournalBatch([{...entry,created:"bad"}]),false);
  assert.equal(validateJournalBatch([{...entry,content:"x".repeat(8001)}]),false);
});
