import test from "node:test";
import assert from "node:assert/strict";
import {isWebQuery} from "../conversation-model.js";
import {naturalWorkspaceCandidate,explicitWorkspaceMutation} from "../natural-workspace.js";

test("everyday conversation and calendar requests do not become public searches",()=>{
 for(const text of ["I went to work today.","I have an appointment tonight.","I am going to buy a bike tomorrow.","Could you put my dentist appointment on my Batcomputer calendar tomorrow at 3 PM?","Can you look up my calendar?","I have a dentist appointment tomorrow; could you put it on my calendar?"])
  assert.equal(isWebQuery(text),false,text);
 for(const text of ["What's the weather in Honolulu today?","Look up the latest news."])
  assert.equal(isWebQuery(text),true,text);
});

test("natural calendar requests are authorized without a prescribed voice command",()=>{
 for(const text of ["I have a dentist appointment tomorrow; could you put it on my calendar?","Could you please add my appointment to the calendar?","I’d like you to put this on my calendar"]){
  assert.equal(naturalWorkspaceCandidate(text),true,text);
  assert.equal(explicitWorkspaceMutation(text),true,text);
 }
 for(const text of ["I have a dentist appointment tomorrow.","What if I change my calendar?","Do not add that to my calendar."])
  assert.equal(explicitWorkspaceMutation(text),false,text);
});
