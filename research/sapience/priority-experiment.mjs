// Synthetic development comparison; not a benchmark of Siri or consciousness.
import {buildPriorityBrief} from "../../priority-briefing.js";
import {prioritizeTasks} from "../../decision-core.js";
const now=Date.parse("2026-12-17T09:00:00-10:00");
const day="2026-12-17";
const r=(kind,title,date=day,time="",done=false)=>({kind,title,date,time,done});
const fixtures=[
 {name:"Near appointment vs overdue task",rows:[r("event","Appointment",day,"09:20"),r("task","Overdue","2026-12-16")],want:"appointment"},
 {name:"Overlapping calendar entries",rows:[r("event","One",day,"09:20"),r("event","Two",day,"09:20"),r("task","Due")],want:"calendar-conflict"},
 {name:"Overdue work without urgent appointment",rows:[r("task","Overdue","2026-12-16"),r("event","Later",day,"15:00")],want:"task"},
 {name:"No dated priority",rows:[r("task","Later","2026-12-18"),r("task","Complete",day,"",true)],want:"none"},
 {name:"Failed recent diagnostic",rows:[],engineering:{at:new Date(now-1000).toISOString(),ok:false},want:"diagnostic"},
 {name:"Old failure is not a new problem",rows:[],engineering:{at:new Date(now-86400000).toISOString(),ok:false},want:"none"}
];
let integratedPass=0,taskOnlyPass=0;
const out=fixtures.map(f=>{
 const integrated=buildPriorityBrief({rows:f.rows,engineering:f.engineering,now}).priorities[0]?.type??"none";
 const taskOnly=prioritizeTasks(f.rows,new Date(now)).some(x=>x.date&&x.date<=day)?"task":"none";
 integratedPass+=Number(integrated===f.want);taskOnlyPass+=Number(taskOnly===f.want);
 return {scenario:f.name,expected:f.want,integrated,taskOnly};
});
console.table(out);
console.log(JSON.stringify({fixtures:fixtures.length,integratedPass,taskOnlyPass,limitation:"Hand-authored development scenarios. No independent validation."}));
if(integratedPass!==fixtures.length)process.exitCode=1;
