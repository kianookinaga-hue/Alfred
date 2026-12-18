// Pure event reducer. Persistence and authenticated dispatch belong to the host.
const kinds = Object.freeze({diagnostic_failed:"investigate-diagnostic",knowledge_gap:"research-question",task_due:"review-task"});
export function initialState(){return {version:1,seen:[],goals:[],reviews:[]}}
export function advance(state,event){
 if(!event || typeof event.id!=="string" || !event.id || event.id.length>128 || !Number.isSafeInteger(event.at) || event.at<0) throw Error("Invalid event");
 if(state.seen.includes(event.id)) return state;
 const next=structuredClone(state);
 if(event.type==="review"){
  const goal=next.goals.find(g=>g.id===event.goalId);
  if(!goal || goal.status!=="pending" || !["verified","failed","unknown"].includes(event.outcome)) throw Error("Invalid review");
  goal.status=event.outcome==="unknown"?"pending":event.outcome;
  next.reviews.push({goalId:goal.id,outcome:event.outcome,at:event.at});
  next.reviews=next.reviews.slice(-128);
 }else if(Object.hasOwn(kinds,event.type)){
  if(next.goals.filter(g=>g.status==="pending").length>=16) throw Error("Goal capacity reached");
  next.goals.push({id:event.id,kind:kinds[event.type],status:"pending",createdAt:event.at,priority:event.type==="diagnostic_failed"?3:event.type==="task_due"?2:1});
  while(next.goals.length>64){const i=next.goals.findIndex(g=>g.status!=="pending");next.goals.splice(i,1)}
 }else throw Error("Unsupported event");
 next.seen=[...next.seen,event.id].slice(-256);
 return next;
}
export function nextGoal(state){return state.goals.filter(g=>g.status==="pending").sort((a,b)=>b.priority-a.priority||a.createdAt-b.createdAt)[0]??null}
