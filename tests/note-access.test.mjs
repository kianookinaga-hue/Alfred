import test from "node:test";
import assert from "node:assert/strict";
import {noteReadIntent,readSavedNotes} from "../note-access.js";
test("read requests route directly while mutations and ordinary chat do not",()=>{
 for(const q of ["Read my notes","Can you access my local notes?","What is in my notes?","Show the note called Shopping"])assert.ok(noteReadIntent(q),q);
 for(const q of ["Create a note about shopping","Delete my notes","Write a note","Hello"])assert.equal(noteReadIntent(q),null,q);
});
test("reads cloud and synchronized desktop content and supports title matching",async()=>{
 const memory={get:async k=>k==="alfred-cloud-notes-v1"?[{title:"Shopping",content:"Milk"}]:[{title:"Build plan",content:"Test microphone"}]};
 assert.match((await readSavedNotes(memory,noteReadIntent("Read my notes"))).reply,/Milk[\s\S]*Test microphone/);
 const reply=(await readSavedNotes(memory,noteReadIntent("Read the note called Shopping"))).reply;
 assert.match(reply,/Milk/);assert.doesNotMatch(reply,/Test microphone/);
});
test("empty, unsynchronized and failed storage produce different truthful results",async()=>{
 assert.match((await readSavedNotes({get:async()=>null},{title:""})).reply,/has not synchronized/);
 assert.match((await readSavedNotes({get:async()=>[]},{title:""})).reply,/no saved notes/);
 assert.match((await readSavedNotes({get:async()=>{throw Error()}},{title:""})).reply,/could not be read/);
});
