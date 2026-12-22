import {evaluateInitiative,reflectOnOutcome} from "./japan-cognitive-core.mjs";
export function advanceCognition(previous={},event,goals=[]){
 if(!event||typeof event.id!=="string"||!event.id||!Number.isFinite(event.at)||!["observation","outcome","tick"].includes(event.type))throw new Error("Invalid cognitive event");
 const seen=previous.seen||[];
 if(seen.includes(event.id))return previous;
 if(event.at<(previous.at??-Infinity))throw new Error("Out-of-order cognitive event");
 let observations=(previous.observations||[]).filter(o=>event.at-o.at<3600000&&goals.some(g=>g.id===o.goalId&&g.authorized===true));
 let reflection=previous.reflection||{};
 let predictions={...(previous.predictions||{})};
 if(event.type==="observation"&&goals.some(g=>g.id===event.goalId&&g.authorized===true)){
 observations=[...observations,{id:event.id,goalId:event.goalId,at:event.at}].slice(-128);
 }
 if(event.type==="outcome"){
 reflection=reflectOnOutcome(reflection,event);
 if(typeof event.goalId==="string"&&goals.some(g=>g.id===event.goalId&&g.authorized===true)&&event.status!=="unknown"){
 const p=Object.hasOwn(predictions,event.goalId)?predictions[event.goalId]:{success:1,failure:1};
 predictions={...predictions,[event.goalId]:{success:p.success+Number(event.status==="success"),failure:p.failure+Number(event.status==="failure")}};
 }
 }
 predictions=Object.fromEntries(Object.entries(predictions).filter(([id])=>goals.some(g=>g.id===id&&g.authorized===true)));
 const assessment=evaluateInitiative({observations,goals,now:event.at,lastAction:previous.lastAction||0});
 return {at:event.at,seen:[...seen,event.id].slice(-256),observations,reflection,predictions,assessment,lastAction:previous.lastAction||0};
}
