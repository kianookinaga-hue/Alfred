import test from "node:test";
import assert from "node:assert/strict";
import {calendarVoice} from "../calendar-app.js";
test("V47.1 personal task questions read the test organizer without confusing events with tasks",async()=>{
 const env={MEMORY:{get:async()=>[{kind:"task",title:"Pending task",date:"",time:"",done:false},{kind:"task",title:"Finished task",date:"",time:"",done:true},{kind:"event",title:"Unrelated appointment",date:"2099-01-01",time:"",done:false}]}};
 const result=await calendarVoice("Alfred, what tasks do I have?",env);
 assert.match(result.reply,/Pending task/);
 assert.doesNotMatch(result.reply,/Finished task|Unrelated appointment/);
});
