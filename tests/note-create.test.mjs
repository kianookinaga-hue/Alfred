import test from 'node:test';
import assert from 'node:assert/strict';
import {noteCreateIntent,createSavedNote,dictateNote} from '../note-create.mjs';
const kv=(initial=null)=>({data:initial,async get(){return this.data},async put(k,v){this.data=JSON.parse(v)}});
test('literal voice commands and negative or hypothetical requests',()=>{
  for (const q of ['Alfred, make a note: check the battery','Create a note saying check the battery','Could you write a note that check the battery']) assert.equal(noteCreateIntent(q)?.content,'check the battery');
  for (const q of ['How do I create a note: check the battery','Do not create a note: check the battery','Read my notes','Create a note about batteries']) assert.equal(noteCreateIntent(q),null);
});
test('save and retrieve exact content, preserve previous notes',async()=>{
  const mem=kv([{id:'old',content:'old'}]);
  const receipt=await dictateNote(mem,noteCreateIntent('Make a note: do not forget the battery'));
  assert.equal(receipt.reply,'Saved your shared note.');
  assert.equal(mem.data.length,2);assert.equal(mem.data[0].id,'old');assert.equal(mem.data[1].content,'do not forget the battery');
});
test('reject invalid, full or corrupt storage without mutation',async()=>{
  assert.equal((await createSavedNote(kv(),' ')).status,400);
  assert.equal((await createSavedNote(kv(),'x'.repeat(10001))).status,400);
  const full=kv(Array(100).fill({}));assert.equal((await createSavedNote(full,'x')).status,409);assert.equal(full.data.length,100);
  const corrupt=kv({bad:true});assert.equal((await createSavedNote(corrupt,'x')).status,503);assert.deepEqual(corrupt.data,{bad:true});
});
test('failed storage does not claim success',async()=>{
  const mem=kv();mem.put=async()=>{throw Error('unavailable')};
  assert.match((await dictateNote(mem,{content:'test'})).reply,/could not be confirmed/);
  assert.equal((await createSavedNote(null,'test')).status,503);
});
