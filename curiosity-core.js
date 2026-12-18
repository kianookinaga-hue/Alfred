// Owner-visible, evidence-backed knowledge notebook. Autonomous decisions may
// select only a predefined public study topic; they cannot create URLs,
// inspect personal data, modify code, or recursively schedule more work.
import { approvedPage, readableText, boundedText } from "./research-workspace.js";

export const LEARNING_KEY="alfred-learning-notebook-v1";
export const LEARNING_BUDGET_KEY="alfred-learning-budget-v1";
const DAY=86400000, MAX_STUDIES=2, FETCH_MS=6500;
const CATALOG=Object.freeze({
 "study-http-success":{title:"HTTP success versus application success",question:"What does HTTP Response.ok confirm, and what still needs application-level verification?",terms:/\b200\b.*\b299\b/i,focus:["response.ok","successful","200","299"],pages:[
  ["MDN Response.ok","https://developer.mozilla.org/en-US/docs/Web/API/Response/ok"],
  ["Cloudflare Response","https://developers.cloudflare.com/workers/runtime-apis/response/"]
 ]},
 "study-rate-limit":{title:"Rate limits and retry guidance",question:"How should an application interpret rate limits and Retry-After?",terms:/retry.after/i,focus:["retry-after","retry after","rate limit"],pages:[
  ["MDN HTTP 429","https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429"],
  ["GitHub REST API best practices","https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api"]
 ]},
 "study-background-lifetime":{title:"Background task lifetime",question:"What does waitUntil do in a worker, and what are its execution limits?",terms:/waitUntil|lifetime/i,focus:["waituntil","lifetime","30 seconds","until the"],pages:[
  ["MDN ExtendableEvent.waitUntil","https://developer.mozilla.org/en-US/docs/Web/API/ExtendableEvent/waitUntil"],
  ["Cloudflare Workers context","https://developers.cloudflare.com/workers/runtime-apis/context/"]
 ]}
});
export const studyIds=Object.freeze(Object.keys(CATALOG));
export const isStudyJob=id=>typeof id==="string"&&Object.hasOwn(CATALOG,id);
const normalize=s=>typeof s==="string"?s.replace(/\s+/g," ").trim():"";
const words=s=>normalize(s).split(/\s+/).filter(Boolean).length;
const quoteValid=(topic,quote)=>typeof quote==="string"&&quote===normalize(quote)&&quote.length<=225&&words(quote)>=5&&words(quote)<=25&&topic.terms.test(quote);
function validRecord(row){
 if(!isStudyJob(row?.job))return false;
 const topic=CATALOG[row.job];
 return !!topic&&Number.isFinite(Date.parse(row.at))&&Array.isArray(row.evidence)&&row.evidence.length===2&&
    row.evidence.every((item,i)=>item?.url===topic.pages[i][1]&&quoteValid(topic,item.quote));
}
export async function learningStatus(store){
 const raw=await store.get(LEARNING_KEY);
 const records=(Array.isArray(raw?.records)?raw.records:[]).filter(validRecord).slice(0,studyIds.length).map(record=>{
   const topic=CATALOG[record.job];
   return {job:record.job,title:topic.title,question:topic.question,at:record.at,evidence:record.evidence.map((item,i)=>({title:topic.pages[i][0],url:topic.pages[i][1],quote:item.quote}))};
 });
 const seen=new Set();
 return {version:1,records:records.filter(r=>!seen.has(r.job)&&seen.add(r.job)),note:"Two retrieved sources with exact matching excerpts per recorded topic. Matching excerpts are not proof that every interpretation is true."};
}
function recentAttempts(raw,now){return (Array.isArray(raw)?raw:[]).filter(t=>Number.isSafeInteger(t)&&t>now-DAY&&t<=now).slice(-MAX_STUDIES);}
export async function learningOpportunitySnapshot(store,now){
 const [status,budget]=await Promise.all([learningStatus(store),store.get(LEARNING_BUDGET_KEY)]);
 const remaining=MAX_STUDIES-recentAttempts(budget,now).length;
 const gaps=remaining?studyIds.filter(id=>!status.records.some(row=>row.job===id)).map(id=>({job:id,question:CATALOG[id].question})):[];
 return {gaps,remaining};
}
export async function learningOpportunities(store,now){return (await learningOpportunitySnapshot(store,now)).gaps;}
export async function claimStudy(store,job,now){
 if(!isStudyJob(job))return false;
 return store.transaction(async tx=>{
   const attempts=recentAttempts(await tx.get(LEARNING_BUDGET_KEY),now);
   const status=await learningStatus(tx);
   if(attempts.length>=MAX_STUDIES||status.records.some(r=>r.job===job))return false;
   await tx.put(LEARNING_BUDGET_KEY,[...attempts,now]);return true;
 });
}
export async function persistStudy(tx,record){
 if(!validRecord(record))return false;
 const before=await learningStatus(tx);
 if(before.records.some(row=>row.job===record.job))return false;
 await tx.put(LEARNING_KEY,{version:1,records:[record,...before.records].slice(0,studyIds.length)});return true;
}
// Only exact catalog URLs, no redirects, no outgoing user identifiers or credentials.
async function fetchPage(page,fetcher){
 const [title,url]=page;
 if(approvedPage(url)!==url)throw Error("Unapproved source");
 const response=await fetcher(url,{method:"GET",redirect:"manual",headers:{Accept:"text/html,text/plain","User-Agent":"Alfred public knowledge reader"},signal:AbortSignal.timeout(FETCH_MS)});
 if(!response.ok||response.redirected||! /^(text\/html|text\/plain)(?:;|$)/i.test(response.headers.get("Content-Type")||""))throw Error("Source unavailable");
 const body=await boundedText(response);
 const main=body.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]||body;
 const text=readableText(main);
 if(text.length<80)throw Error("Not enough readable text");
 return {title,url,text};
}
// Find a small literal excerpt containing a topic marker. Select complete
// sentence-like fragments where possible; each excerpt must be copied from the
// retrieved normalized text. No model-created facts are stored as verified.
export function extractEvidence(job,source){
 if(!isStudyJob(job)||typeof source?.text!=="string")return null;
 const topic=CATALOG[job];
 const text=normalize(source.text).replace(/\u00a0/g," ");
 const candidates=[];
 for(const match of text.matchAll(/[^.!?]+(?:[.!?]|$)/g)){
   const sentence=normalize(match[0]);if(!topic.terms.test(sentence))continue;
   const tokens=sentence.split(" ");
   for(let i=0;i<tokens.length;i++){
     // Scan bounded windows; prefer a full short sentence, then a relevant fragment.
     const window=tokens.slice(i,i+25).join(" ");
     if(!quoteValid(topic,window)||!text.includes(window))continue;
     const lc=window.toLowerCase();
     const score=topic.focus.filter(term=>lc.includes(term)).length*10+(i===0?2:0)+(tokens.length<=25?3:0);
     candidates.push({quote:window,score});
   }
 }
 return candidates.sort((a,b)=>b.score-a.score||a.quote.length-b.quote.length)[0]?.quote||null;
}
export async function investigateStudy(job,{fetcher=fetch,clock=Date.now,permitted=async()=>true}={}){
 const topic=CATALOG[job];
 if(!isStudyJob(job)||!await permitted())return null;
 try{
   const sources=await Promise.all(topic.pages.map(page=>fetchPage(page,fetcher)));
   if(!await permitted())return null;
   if(new Set(sources.map(s=>new URL(s.url).hostname)).size!==2)return null;
   const evidence=sources.map(s=>({title:s.title,url:s.url,quote:extractEvidence(job,s)}));
   if(evidence.some(x=>!x.quote))return null;
   const record={job,title:topic.title,question:topic.question,at:new Date(clock()).toISOString(),evidence};
   return validRecord(record)?record:null;
 }catch{return null;}
}
function cleanQuestion(input){return normalize(input).replace(/^(?:hey )?alfred[,! ]+/i,"").replace(/[.!?]+$/,"");}
export function learningTopicIntent(input){
 const q=cleanQuestion(input).match(/^(?:what (?:did|have) you (?:learn|learned|research|researched) about|show me your (?:study|research) (?:of|on|about)) (.+)$/i);
 if(!q)return null;
 const subject=q[1].trim();
 if(/^(?:http (?:success|responses?)|response\.ok|http status(?: codes?)?)$/i.test(subject))return "study-http-success";
 if(/^(?:rate limits?|retry-after|http 429)$/i.test(subject))return "study-rate-limit";
 if(/^(?:waituntil|background (?:task|job)s?(?: lifetime)?|worker lifetime)$/i.test(subject))return "study-background-lifetime";
 return null;
}
export function learningIntent(input){
 const q=cleanQuestion(input);
 return !!learningTopicIntent(input)||/^(?:what have you learned (?:on your own|lately|recently|today|so far)|what did you (?:research|learn) (?:on your own|today|recently)|(?:show|tell|give) me your (?:research notebook|knowledge notebook|independent research|learning discoveries|curiosity report)|how is your curiosity engine)$/i.test(q);
}
export function describeLearning(status,topic=null){
 const all=Array.isArray(status?.records)?status.records:[];
 const rows=isStudyJob(topic)?all.filter(r=>r.job===topic):all;
 if(isStudyJob(topic)&&!rows.length)return "I have not yet completed my independent study of "+CATALOG[topic].title+". I cannot report a discovery from my notebook.";
 if(!rows.length)return "I have not recorded any completed independent studies yet. I will not claim knowledge I have not researched.";
 const recent=rows[0];
 return (isStudyJob(topic)?"My recorded study was ":"I have recorded "+rows.length+" independent "+(rows.length===1?"study":"studies")+". My latest study was ")+recent.title+". I retrieved two public documentation sources, "+recent.evidence.map(x=>x.title).join(" and ")+", and retained these excerpts: "+recent.evidence.map(x=>x.title+" states: "+x.quote).join("; ")+". The notebook records source material, not proof of understanding or universal truth. You can ask for my executive activity to see the decision record.";
}
