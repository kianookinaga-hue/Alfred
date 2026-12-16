// Read-only field coaching; no surveillance, no invented observations, no note mutations.
function fieldIntent(input){
 const q=String(input??"").trim().toLowerCase().replace(/^(?:hey )?alfred[,! ]+/,"").replace(/^(?:please |can you |could you )+/,"").replace(/[.!?]+$/,"").trim();
 if(/^(?:review|check|critique|give me feedback on) (?:my |the )?(?:latest |last |most recent )?(?:patrol |field )?note$/.test(q)||/^(?:what am i missing from|what should i add to) (?:my |the )?(?:latest |last )?(?:patrol |field )?note$/.test(q))return "review";
 if(/^(?:give me (?:a |my )?(?:patrol|field|safety) briefing|what should i look out for(?: (?:on|during) (?:my |the )?patrol)?|help me prepare for (?:my |a )?patrol)$/.test(q))return "brief";
 if(/^(?:help me (?:with |write )?(?:my |the |an? )?(?:instagram |patrol |video )?narration|give me (?:an? |my )?(?:instagram |patrol |video )?narration (?:guide|outline|template)|coach my narration)$/.test(q))return "narration";
 return null;
}
function noteFeedback(note){
 const checks=[
 ["when the observation happened",/\b(?:\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm)|morning|afternoon|evening|tonight|yesterday|today|\d{4}-\d{2}-\d{2})\b/i],
 ["a broad public location, without private addresses",/\b(?:location|area|near|at|street|park|sidewalk|crosswalk|road|intersection)\b/i],
 ["what you directly observed",/\b(?:saw|observed|noticed|heard|observation|found)\b/i],
 ["what remains uncertain",/\b(?:uncertain|unknown|unclear|not sure|unconfirmed|could not confirm)\b/i],
 ["what you did or whether no action was needed",/\b(?:reported|called|left|avoided|action|no action|continued|did not approach)\b/i]
 ];
 const text=String(note?.content??"");
 const missing=checks.filter(([,re])=>!re.test(text)).map(([label])=>label);
 return "I reviewed the text of your latest saved note. "+(missing.length?"Consider adding "+missing.join("; ")+".":"The basic prompts appear to be covered; verify that the details are accurate.")+" These are text-based suggestions, not verified observations. Keep assumptions separate from facts, omit identifying details of strangers, and do not investigate or confront anyone. I have not edited the note.";
}
export async function fieldDecision(input,env){
 const intent=fieldIntent(input);
 if(!intent)return null;
 if(intent==="brief")return "Before your walk or ride, check your equipment, weather and a safe return plan. From public places, notice ordinary safety hazards such as damaged sidewalks, poor lighting, blocked crossings or hazards in the road. Stay aware of traffic, do not follow or confront anyone, and do not enter private property. If someone is in immediate danger, move to safety and call emergency services. I cannot see your surroundings or verify live conditions.";
 if(intent==="narration")return "For a short Instagram narration, open with what the outing is about, describe one thing you actually observed, explain what you learned, and close with a brief reflection. Keep it calm and cinematic without implying that you are law enforcement or claiming an incident occurred. Record from a safe stationary place; remove faces, plates, private addresses and live route details before posting. I can help refine a draft you provide.";
 try{
 const rows=await env.MEMORY.get("alfred-cloud-notes-v1","json");
 if(rows==null||(Array.isArray(rows)&&rows.length===0))return "I have no saved shared notes to review. Dictate a note first.";
 if(!Array.isArray(rows))return "I could not read the shared note format. Nothing was changed.";
 const valid=rows.filter(n=>n&&typeof n.content==="string"&&n.content.trim());
 if(!valid.length)return "I found no readable shared notes. Nothing was changed.";
 const newest=[...valid].sort((a,b)=>(Number(b.modified)||0)-(Number(a.modified)||0))[0];
 return noteFeedback(newest);
 }catch{return "I could not retrieve your shared notes. I cannot review them yet, and nothing was changed.";}
}
export { fieldIntent, noteFeedback };
