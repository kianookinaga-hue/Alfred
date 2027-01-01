import {evaluateInitiative,reflectOnOutcome} from "./cognitive-core.mjs";
import {createPredictiveSelfModel,stepPredictiveModel,summarizeSelfModel} from "./predictive-self-model.mjs";
import {createChaoticAgency} from "./chaotic-agency.mjs";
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
export function advancePredictiveCognition(previous={},event,goals=[]){
 if(!event||typeof event.id!=="string"||!event.id||!Number.isFinite(event.at)||!["observation","outcome","tick"].includes(event.type))throw new Error("Invalid cognitive event");
 const seen=previous.seen||[];
 if(seen.includes(event.id))return previous;
 if(event.at<(previous.at??-Infinity))throw new Error("Out-of-order cognitive event");
 const base=advanceCognition(previous,event,goals);
 const authorizedGoals=Array.isArray(goals)?goals:[];
 const authorized=authorizedGoals.some(goal=>goal.id===event.goalId&&goal.authorized===true);
 const domain=typeof event.domain==="string"&&event.domain.trim()
  ?event.domain.trim().slice(0,64)
  :authorized&&typeof event.goalId==="string"?event.goalId
  :event.type==="observation"?"speech":"metacognition";
 const predictedProb=Number.isFinite(event.predictedProb)?event.predictedProb:undefined;
 const outcome=typeof event.outcome==="boolean"?event.outcome
  :event.status==="success"?true:event.status==="failure"?false:undefined;
 const vector=Array.isArray(event.vector)?event.vector:[
  event.type==="observation"?1:0,
  event.type==="outcome"&&event.status==="success"?1:0,
  event.type==="outcome"&&event.status==="failure"?1:0,
  authorized?1:0,
  event.type==="tick"?1:0,
  Math.min(1,Math.max(0,(event.durationMs||0)/60000))
 ];
 const state=previous.predictiveModel?.version===1
  ?previous.predictiveModel
  :createPredictiveSelfModel();
 const predictiveModel=stepPredictiveModel(state,{
  id:event.id,
  domain,
  vector,
  at:event.at,
  predictedProb,
  outcome
 });
 const agency=createChaoticAgency({
  seed:previous.chaos?.x??0.3719,
  r:previous.chaos?.r??3.87
 });
 const readiness=agency.next({
  freeEnergy:predictiveModel.lastFreeEnergy,
  quiet:event.type==="tick",
  listening:event.type==="observation"
 });
 return {
  ...base,
  predictiveModel,
  selfModel:summarizeSelfModel(predictiveModel),
  readiness,
  chaos:agency.state
 };
}
