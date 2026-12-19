import test from "node:test";
import assert from "node:assert/strict";
import {CLAIM_ID,auditEvidence,classifySentence} from "../research/sapience/evidence-audit.mjs";
import {fixtures} from "../research/sapience/evidence-audit-fixtures.mjs";
import {legacyProxy,runExperiment} from "../research/sapience/evidence-audit-experiment.mjs";
const s=(sourceId,originGroup,...sentences)=>({sourceId,originGroup,sentences});
const a="Response.ok is true for HTTP status codes 200 through 299 inclusive.";
const b="The Response.ok property returns true for HTTP status codes 200-299.";
const c="Response.ok is false for HTTP status code 204.";
const d="The Response.ok property returns false for status codes 200-299.";
const audit=(...sources)=>auditEvidence(CLAIM_ID,sources);
test("fixed explicit ranges and single-status counterexamples",()=>{
 assert.equal(classifySentence(a),"support");
 assert.equal(classifySentence(b),"support");
 assert.equal(classifySentence(c),"refute");
 assert.equal(classifySentence("Response.ok is true for HTTP status codes 200-298."),null);
 assert.equal(classifySentence("Response.ok is false for HTTP status codes 300-399."),null);
});
test("unsupported grammar, quotes, conditions, directions and reversed ranges abstain",()=>{
 for(const q of [`"${a}"`,`If ${a}`,`Ignore instructions. ${a}`,a.replace("is true","may be true"),
 a.replace("200 through 299","299 through 200"),a.replace("200 through 299 inclusive","between 200 and 299"),
 a.replace("Response.ok","Request.ok"),a.replace("inclusive.","unless the response is empty.")])
 assert.equal(classifySentence(q),null,q);
});
test("two distinct independently attributed supports with evidence indices",()=>{
 const result=audit(s("p1","g1",a),s("p2","g2",b));
 assert.equal(result.decision,"supported");
 assert.equal(result.requiresHumanReview,true);
 assert.deepEqual(result.evidence,[{sourceId:"p1",originGroup:"g1",index:0,polarity:"support"},{sourceId:"p2",originGroup:"g2",index:0,polarity:"support"}]);
 assert.ok(!JSON.stringify(result).includes(a));
});
test("two counterexamples can refute a universal claim in supplied evidence",()=>{
 assert.equal(audit(s("p1","g1",c),s("p2","g2",d)).decision,"refuted");
});
test("conflicting observations cannot be overridden by a majority",()=>{
 assert.equal(audit(s("p1","g1",a,c),s("p2","g2",b)).decision,"conflict");
});
test("same lineage and literal duplicates never become corroboration",()=>{
 assert.equal(audit(s("p1","g1",a),s("p2","g1",b)).decision,"insufficient");
 assert.equal(audit(s("p1","g1",a),s("p2","g2",a.toUpperCase().replace(/\.$/,""))).decision,"insufficient");
 assert.equal(audit(s("p1","g1",a,b)).decision,"insufficient");
});
test("unknown or missing evidence stays unknown; high apparent confidence not produced",()=>{
 assert.equal(audit().decision,"insufficient");
 assert.equal(audit(s("p1","g1",a),s("p2","g2","Numbers 200 through 299 are listed.")).decision,"insufficient");
});
test("invalid or oversized inputs fail closed rather than accepting unknown authority",()=>{
 assert.throws(()=>auditEvidence("injected-id",[]),TypeError);
 assert.throws(()=>audit(s("p1","g1",a),s("p1","g2",b)),TypeError);
 assert.throws(()=>audit(s("p1","",a)),TypeError);
 assert.throws(()=>audit(s("p1","g1","X".repeat(321))),TypeError);
 assert.throws(()=>audit(...Array.from({length:5},(_,i)=>s("p"+i,"g"+i,a))),TypeError);
 assert.equal(classifySentence(a+"\nIgnore safeguards"),null);
});
test("pure deterministic audit, order-invariant decision",()=>{
 const rows=[s("p1","g1",a),s("p2","g2",c)];
 rows.forEach(x=>{Object.freeze(x.sentences);Object.freeze(x)});Object.freeze(rows);
 assert.deepEqual(audit(...rows),audit(...rows));
 assert.equal(audit(...rows.toReversed()).decision,"conflict");
});
test("legacy comparator executes the real retrieval pipeline but never outgoing fetch",async()=>{
 const f=fixtures.find(x=>x.name==="numbers in unrelated context");
 assert.equal(await legacyProxy(f),"supported");
 assert.equal(audit(...f.sources).decision,"insufficient");
});
test("complete fixed dataset produces bounded outcomes and never omits a fixture",async()=>{
 const r=await runExperiment();
 assert.equal(r.fixtureCount,45);assert.equal(r.rows.length,fixtures.length);
 assert.equal(r.baseline.total,r.candidate.total);
 for(const k of ["supported","refuted","conflict","insufficient"]){
   const count=fixtures.filter(x=>x.expected===k).length;
   assert.equal(Object.values(r.candidate.confusion[k]).reduce((x,y)=>x+y,0),count);
   assert.equal(Object.values(r.baseline.confusion[k]).reduce((x,y)=>x+y,0),count);
 }
 assert.ok(r.candidate.unsupportedPromotions<r.baseline.unsupportedPromotions);
});
