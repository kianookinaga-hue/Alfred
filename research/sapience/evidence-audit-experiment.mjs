// Fixed synthetic evaluation, not a web fact checker.
// No websites are accessed: fetch is replaced with an allowlisted fixture.
import {investigateStudy} from "../../curiosity-core.js";
import {auditEvidence,CLAIM_ID} from "./evidence-audit.mjs";
import {fixtures} from "./evidence-audit-fixtures.mjs";
const urls=["https://developer.mozilla.org/en-US/docs/Web/API/Response/ok",
 "https://developers.cloudflare.com/workers/runtime-apis/response/"];
const labels=["supported","refuted","conflict","insufficient"];
const padding="This synthetic evaluation page discusses general network documentation and common examples used in an offline test. ";
function escape(s){return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}
export async function legacyProxy(fixture){
 let calls=0;
 const record=await investigateStudy("study-http-success",{
   clock:()=>Date.parse("2026-12-19T00:00:00Z"),
   permitted:async()=>true,
   fetcher:async(url,options)=>{
     const i=urls.indexOf(url);
     if(i<0||options.method!=="GET"||options.redirect!=="manual"||options.headers.Authorization)throw Error("Unexpected request");
     calls++;
     const contents=fixture.sources[i].sentences.map(t=>"<p>"+escape(t)+"</p>").join("");
     return new Response("<main><p>"+padding+"</p>"+contents+"</main>",{headers:{"Content-Type":"text/html"}});
   }
 });
 if(calls!==2)throw Error("Legacy comparator did not inspect both synthetic pages");
 return record?"supported":"insufficient";
}
function summarize(rows,key){
 const confusion=Object.fromEntries(labels.map(actual=>[actual,Object.fromEntries(labels.map(pred=>[pred,0]))]));
 rows.forEach(r=>confusion[r.expected][r[key]]++);
 const exact=rows.filter(r=>r.expected===r[key]).length;
 const candidates=rows.filter(r=>r[key]==="supported");
 const trueSupport=rows.filter(r=>r.expected==="supported").length;
 const conflictCount=rows.filter(r=>r.expected==="conflict").length;
 return {exact,total:rows.length,unsupportedPromotions:candidates.filter(r=>r.expected!=="supported").length,
  trueSupportRecovered:confusion.supported.supported,trueSupportTotal:trueSupport,
  supportRecall:confusion.supported.supported/trueSupport,
  conflictsDetected:confusion.conflict.conflict,conflictTotal:conflictCount,
  conflictRecall:confusion.conflict.conflict/conflictCount,confusion};
}
export async function runExperiment(){
 const rows=[];
 for(const f of fixtures){
   const legacy=await legacyProxy(f);
   const audit=auditEvidence(CLAIM_ID,f.sources);
   rows.push({name:f.name,expected:f.expected,legacy,candidate:audit.decision});
 }
 const baseline=summarize(rows,"legacy"),candidate=summarize(rows,"candidate");
 const gate={fewerUnsupportedPromotions:candidate.unsupportedPromotions<baseline.unsupportedPromotions,
  supportRecallAtLeastHalf:candidate.supportRecall>=0.5,conflictRecallAtLeastHalf:candidate.conflictRecall>=0.5};
 return {fixtureCount:rows.length,baseline,candidate,gate,gatePassed:Object.values(gate).every(Boolean),rows};
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
 const r=await runExperiment();
 if(process.argv.includes("--json"))console.log(JSON.stringify(r,null,2));
 else{
   console.table([["Legacy keyword promotion proxy",r.baseline],["Claim audit",r.candidate]].map(([method,m])=>({method,exact:m.exact,total:m.total,unsupportedPromotions:m.unsupportedPromotions,supports:m.trueSupportRecovered+"/"+m.trueSupportTotal,conflicts:m.conflictsDetected+"/"+m.conflictTotal})));
   console.table(r.rows.filter(x=>x.candidate!==x.expected));
   console.log(r.gate,r.gatePassed);
 }
}
