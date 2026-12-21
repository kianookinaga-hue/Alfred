// Experimental bounded self-simulation; no claim of consciousness.
export function evaluateInitiative({observations=[],goals=[],now=Date.now(),lastAction=0}={}){
 const candidates=[];
 for(const goal of goals){
  if(!goal?.id||goal.completed||goal.authorized!==true)continue;
  const evidence=[...new Map(observations.filter(o=>o?.id&&o.goalId===goal.id&&Number.isFinite(o.at)&&o.at<=now&&now-o.at<3600000).map(o=>[o.id,o])).values()];
  if(!evidence.length)continue;
  const score=Math.min(1,Math.max(0,Number(goal.priority)||0))*Math.min(1,evidence.length/2);
  candidates.push({goalId:goal.id,score,evidence:evidence.map(o=>o.id),action:"propose",requiresApproval:true});
 }
 candidates.sort((a,b)=>b.score-a.score||String(a.goalId).localeCompare(String(b.goalId)));
 return {selected:now-lastAction>=60000&&candidates[0]?.score>=0.5?candidates[0]:null,candidates};
}
export function reflectOnOutcome(state={},outcome){
 if(!outcome?.id||!["success","failure","unknown"].includes(outcome.status))throw new Error("Invalid outcome");
 const history=Array.isArray(state.history)?state.history:[];
 if(history.some(x=>x.id===outcome.id))return state;
 return {...state,history:[...history,{id:outcome.id,status:outcome.status,at:outcome.at}].slice(-128)};
}
