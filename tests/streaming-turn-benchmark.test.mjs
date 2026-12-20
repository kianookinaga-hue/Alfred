import test from "node:test";
import assert from "node:assert/strict";
import "../speech-queue.js";

// Deterministic synthetic model token arrivals, not phone/network measurements.
// The reference emulates the previous policy: release one sentence, then
// block until EOF. The candidate uses the actual incremental speech queue.
function runTrace(index,incremental){
 const first="Certainly, sir.";
 const second="I checked the system and verified that all of the requested components are reachable.";
 const third="Your next step is ready.";
 const timings=[100+index%5*25,650+(index*37)%280,1600+(index*53)%600];
 let now=0;const sent=[];
 const queue=new globalThis.AlfredEarlySpeech(text=>{sent.push({text,ms:now});return true;});
 now=timings[0];queue.update(first+" ");
 now=timings[1];if(incremental)queue.update(first+" "+second+" ");
 now=timings[2];const completion=queue.finish(first+" "+second+" "+third);
 return completion.then(ok=>{assert.equal(ok,true);assert.equal(sent.map(x=>x.text).join(" "),first+" "+second+" "+third);return {wait:sent[1].ms-sent[0].ms,first:sent[0].ms};});
}
const percentile=(a,p)=>[...a].sort((x,y)=>x-y)[Math.ceil(p*a.length)-1];
test("50 synthetic streams: incremental text reaches synthesis earlier with identical words",async()=>{
 const before=[],after=[];
 for(let i=0;i<50;i++){
  const [b,a]=await Promise.all([runTrace(i,false),runTrace(i,true)]);
  assert.equal(a.first,b.first);assert.ok(a.wait<b.wait);
  before.push(b.wait);after.push(a.wait);
 }
 const result={runs:50,baseline:{p50:percentile(before,.5),p95:percentile(before,.95)},incremental:{p50:percentile(after,.5),p95:percentile(after,.95)}};
 console.log("synthetic second-batch dispatch delay ms",JSON.stringify(result));
 assert.ok(result.incremental.p95<result.baseline.p50);
});

test("50 synthetic streams: stable first-clause handoff reduces initial dispatch delay without losing words",async()=>{
 const before=[],after=[];
 for(let i=0;i<50;i++){
  let now=0;const sent=[];
  const first="I have checked the connection to every registered device,";
  const full=first+" and all systems are responding normally.";
  const q=new globalThis.AlfredEarlySpeech(text=>{sent.push({text,ms:now});return true;});
  const clauseAt=200+i%10*17, sentenceAt=clauseAt+350+(i*37)%450;
  now=clauseAt;q.update(first+" and all");
  now=sentenceAt;q.update(full+" ");
  assert.equal(await q.finish(full),true);
  assert.equal(sent.map(x=>x.text).join(" "),full);
  assert.equal(sent[0].text,first);
  before.push(sentenceAt);after.push(sent[0].ms);
 }
 const result={runs:50,baseline:{p50:percentile(before,.5),p95:percentile(before,.95)},candidate:{p50:percentile(after,.5),p95:percentile(after,.95)}};
 console.log("synthetic first-clause dispatch ms",JSON.stringify(result));
 assert.ok(result.candidate.p95<result.baseline.p50);
});
