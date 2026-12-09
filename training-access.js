import {lessons,summary,recordProgress,weeklyPlan,skillTree} from "./training-core.js";
const key="training-progress-v1";
export function trainingIntent(text){
 const q=String(text||"").trim();
 if(/\b(?:start|begin|continue|next)\b.*\b(?:training|lesson)\b/i.test(q)||/\b(?:today.s training|next lesson)\b/i.test(q))return "next";
 if(/\b(?:training|academy|skill tree)\b/i.test(q)&&/\b(?:progress|status|report|skills|skill tree|schedule|plan|week)\b/i.test(q))return /\b(?:schedule|plan|week)\b/i.test(q)?"plan":"status";
 return null;
}
export function validateTraining(records){
 if(!Array.isArray(records)||records.length>lessons.length)throw Error("Invalid lesson records.");
 let progress={};const seen=new Set();
 for(const row of records){
  const l=lessons.find(x=>x.id===row?.id);
  if(!l||seen.has(l.id)||typeof row.practice!=="boolean"||!Array.isArray(row.answers)||row.answers.length>l.quiz.length||row.answers.some((a,i)=>a!==null&&(!Number.isInteger(a)||a<0||a>=l.quiz[i].options.length)))throw Error("Invalid lesson assessment.");
  seen.add(l.id);progress=recordProgress(progress,l,row.answers,row.practice,"");
 }
 return progress;
}
export async function saveTraining(memory,records){
 let progress;
 try{progress=validateTraining(records);}catch(e){return {status:400,error:e.message};}
 if(!memory)return {status:503,error:"Training storage unavailable."};
 const s=summary(progress);
 await memory.put(key,JSON.stringify({progress,updated:new Date().toISOString()}));
 return {saved:true,completed:s.completed,total:s.total};
}
export async function readTraining(memory,intent){
 if(!memory)return {handled:true,reply:"Training storage is unavailable."};
 try{
 const data=await memory.get(key,"json");
 const progress=data?.progress||{},s=summary(progress);
 const prefix=data?.updated?"From your last synchronized academy record: ":"No academy progress has been synchronized. Based on the initial curriculum: ";
 let reply=prefix;
 if(intent==="next"){const l=s.next;reply+=l?l.title+". "+l.narration+" "+l.lesson+" Practical assignment: "+l.practice+" Complete the assessment in your Batcomputer Training Academy.":"All study modules are marked complete. Review your skills or pursue recognized courses.";}
 else if(intent==="plan"){reply+="Suggested weekly study plan: "+weeklyPlan(progress).map(d=>d.day+": "+(d.lesson?d.lesson.title+" ("+d.lesson.minutes+" minutes)":"rest or review")).join("; ")+". This is a suggested plan, not calendar bookings.";}
 else reply+=s.completed+" of "+s.total+" study lessons completed. "+skillTree(progress).map(x=>x.track+": "+x.done+"/"+x.total).join("; ")+". "+(s.next?"Next lesson: "+s.next.title+".":"All study lessons completed.")+" These are study results, not professional credentials.";
 return {handled:true,reply};
 }catch{return {handled:true,reply:"I could not retrieve your training record."};}
}
