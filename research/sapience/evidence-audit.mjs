// Offline, research-only evidence audit for ONE fixed practical proposition.
// No fetch, tools, model calls, user records or autonomous action.
export const CLAIM_ID = "response-ok-success-range";
export const CLAIM = "Fetch Response.ok is true for every HTTP status code from 200 through 299 inclusive.";
const LIMIT_SOURCES=4, LIMIT_SENTENCES=16, LIMIT_LENGTH=320;
const id = x => typeof x==="string" && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(x);
function normalize(x) {
  return x.toLowerCase().replace(/[–—]/g,"-").replace(/\s+/g," ").trim();
}
// A narrow, fully anchored grammar for explicit statements about the property.
// Quoted, hypothetical, multi-clause, conditional and unknown language abstains.
// We do not try to infer arbitrary claims from the presence of status numbers.
const subject= "(?:the )?response\\.ok(?: property)? (?:is|returns|evaluates to) (true|false) (?:for|when) (?:all |every |the )?(?:http )?status(?: codes?)?(?: (?:is|are|falls within|fall within|in))? ";
const ordinaryRange=new RegExp("^"+subject+"(?:(?:in )?(?:the )?range(?: of)? |from )?(\\d{3})\\s*(?:-|to|through)\\s*(\\d{3})(?: inclusive)?\\.?$");
const inclusiveBetween=new RegExp("^"+subject+"between (\\d{3}) and (\\d{3}) inclusive\\.?$");
const single=new RegExp("^"+subject+"(\\d{3})\\.?$");

export function classifySentence(raw) {
  if(typeof raw!=="string"||!raw.trim()||raw.length>LIMIT_LENGTH||/[\u0000-\u001f\u007f]/.test(raw))return null;
  const sentence=normalize(raw);
  const m=ordinaryRange.exec(sentence)||inclusiveBetween.exec(sentence)||single.exec(sentence);
  if(!m)return null;
  const truth=m[1]==="true",lo=Number(m[2]),hi=m[3]===undefined?lo:Number(m[3]);
  if(lo<100||hi>599||lo>hi)return null;
  if(truth&&lo<=200&&hi>=299)return "support";
  if(!truth&&lo<=299&&hi>=200)return "refute";
  return null;
}
function safeSource(s) {
  if(!s||!id(s.sourceId)||!id(s.originGroup)||
      !Array.isArray(s.sentences)||s.sentences.length>LIMIT_SENTENCES||
      s.sentences.some(x=>typeof x!=="string"||x.length>LIMIT_LENGTH))throw TypeError("Invalid bounded source");
}
const fingerprint = x => normalize(x).replace(/\s*-\s*/g,"-").replace(/\.$/,"");
function hasIndependentPair(hits) {
  return hits.some((a,i)=>hits.slice(i+1).some(b=>
    a.sourceId!==b.sourceId&&a.originGroup!==b.originGroup&&a.fingerprint!==b.fingerprint));
}

// The caller must supply independently verified origin groups: hostnames alone
// do not prove independence. Exact duplicate sentences count only once, even
// if different origin groups were asserted. Paraphrased copying is not detected.
// This is an audit of evidence as presented, not verification of actual truth.
export function auditEvidence(claimId,sources) {
  if(claimId!==CLAIM_ID)throw TypeError("Unknown research claim");
  if(!Array.isArray(sources)||sources.length>LIMIT_SOURCES)throw TypeError("Invalid source count");
  const seen=new Set(),hits=[];
  for(const source of sources){
    safeSource(source);
    if(seen.has(source.sourceId))throw TypeError("Duplicate source identity");
    seen.add(source.sourceId);
    source.sentences.forEach((sentence,index)=>{
      const polarity=classifySentence(sentence);
      if(polarity)hits.push({sourceId:source.sourceId,originGroup:source.originGroup,index,
        polarity,fingerprint:fingerprint(sentence)});
    });
  }
  const supports=hits.filter(x=>x.polarity==="support"),refutes=hits.filter(x=>x.polarity==="refute");
  let decision="insufficient";
  if(supports.length&&refutes.length)decision="conflict";
  else if(hasIndependentPair(supports))decision="supported";
  else if(hasIndependentPair(refutes))decision="refuted";
  return {
    claimId,decision,
    evidence:hits.map(({sourceId,originGroup,index,polarity})=>({sourceId,originGroup,index,polarity})),
    requiresHumanReview:true,
    scope:"synthetic research evidence only; not fact verification"
  };
}
