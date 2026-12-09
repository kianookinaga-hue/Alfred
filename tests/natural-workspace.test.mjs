import test from "node:test";
import assert from "node:assert/strict";
import {naturalWorkspaceCandidate,explicitWorkspaceMutation,validateNaturalWorkspace,naturalWorkspaceContext,executeNaturalWorkspace} from "../natural-workspace.js";

test("ordinary spoken workspace requests route to native tools",()=>{
 for(const text of ["Could you move my appointment to tomorrow afternoon?","I want you to put this in my notes","Can you look at my PDF?","Can you rotate my photo to the right?","Actually, change it to Friday","Can you show my desktop screen?"])assert.equal(naturalWorkspaceCandidate(text),true,text);
 for(const text of ["How are you?","I'm feeling sad today","Search the web for weather","I like the new Batman movie"])assert.equal(naturalWorkspaceCandidate(text),false,text);
});
test("explicit mutations require a current request, not a question or old authorization",()=>{
 for(const text of ["Could you move my appointment to tomorrow?","I want you to change my note","Actually, change it to Friday"])assert.equal(explicitWorkspaceMutation(text),true,text);
 for(const text of ["How do I change my note?","Could you tell me how to edit my note?","What if I change my calendar?","Do not change my note","Could you show my note without editing it?","I edited my note yesterday"])assert.equal(explicitWorkspaceMutation(text),false,text);
 const args={operation:"replace_note",target:"Plan",content:"New"};
 assert.equal(validateNaturalWorkspace(args,"Could you tell me how to edit my note?"),null);
 assert.equal(validateNaturalWorkspace(args,"Thanks"),null);
 assert.deepEqual(validateNaturalWorkspace(args,"Could you change my note Plan to New?"),{kind:"note",mode:"replace",target:"Plan",content:"New"});
});
test("validated structured parameters include natural dates and image geometry",()=>{
 assert.deepEqual(validateNaturalWorkspace({operation:"reschedule_event",target:"Training",date:"2026-12-11",time:"15:00"},"Move that appointment to Friday at three"),{kind:"organizer",mode:"reschedule",entryKind:"event",target:"Training",date:"2026-12-11",time:"15:00"});
 assert.equal(validateNaturalWorkspace({operation:"reschedule_event",target:"Training",date:"2026-02-30"},"Move that appointment"),null);
 assert.equal(validateNaturalWorkspace({operation:"crop_photo",target:"photo.png",x:0,y:0,width:-5,height:100},"Crop my photo"),null);
 assert.equal(validateNaturalWorkspace({operation:"run_shell",content:"anything"},"Run it"),null);
});
test("natural tool reads and edits real shared storage, preserving the existing guards",async()=>{
 const key="alfred-cloud-notes-v1", map=new Map([[key,[{id:"n",title:"Training",content:"Old"}]]]);
 const env={MEMORY:{get:async k=>map.get(k)||null,put:async(k,v)=>map.set(k,JSON.parse(v)),list:async()=>({keys:[]})}};
 const context=await naturalWorkspaceContext(env);assert.deepEqual(context.noteTitles,["Training"]);
 const read=await executeNaturalWorkspace(env,{operation:"read_note",target:"Training"},"Could you read my training note?");assert.match(read.reply,/Old/);
 const changed=await executeNaturalWorkspace(env,{operation:"append_note",target:"Training",content:"Run tomorrow"},"Can you add run tomorrow to my training note?");
 assert.match(changed.reply,/Saved/);assert.equal(map.get(key)[0].content,"Old\nRun tomorrow");
 const refused=await executeNaturalWorkspace(env,{operation:"replace_note",target:"Training",content:"Wrong"},"What if I edit my note?");
 assert.match(refused.reply,/Nothing was changed/);assert.equal(map.get(key)[0].content,"Old\nRun tomorrow");
});
