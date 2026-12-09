import test from "node:test";
import assert from "node:assert/strict";
import {PDFDocument,StandardFonts} from "pdf-lib";
import {deflateRawSync} from "node:zlib";
import {DatabaseSync} from "node:sqlite";
import {editDocx,editPdf} from "../document-edit.js";
import {docxText} from "../document-access.js";
import {sharedLibrary} from "../shared-library.js";
import {JournalStore} from "../journal-store.js";
import {workspaceEditIntent,editWorkspace} from "../workspace-edit.js";

const enc=new TextEncoder();
function crc(bytes){let x=0xffffffff;for(const b of bytes){x^=b;for(let i=0;i<8;i++)x=x&1?(x>>>1)^0xedb88320:x>>>1;}return (x^0xffffffff)>>>0;}
function zip(entries){
 let offset=0;const locals=[],centers=[];
 for(const [name,text,compressed] of entries){
  const n=enc.encode(name),raw=enc.encode(text),data=compressed?deflateRawSync(raw):raw,checksum=crc(raw);
  const local=new Uint8Array(30+n.length+data.length),l=new DataView(local.buffer);
  l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(8,compressed?8:0,true);l.setUint32(14,checksum,true);l.setUint32(18,data.length,true);l.setUint32(22,raw.length,true);l.setUint16(26,n.length,true);local.set(n,30);local.set(data,30+n.length);
  const center=new Uint8Array(46+n.length),c=new DataView(center.buffer);c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(10,compressed?8:0,true);c.setUint32(16,checksum,true);c.setUint32(20,data.length,true);c.setUint32(24,raw.length,true);c.setUint16(28,n.length,true);c.setUint32(42,offset,true);center.set(n,46);
  offset+=local.length;locals.push(local);centers.push(center);
 }
 const length=centers.reduce((n,c)=>n+c.length,0),end=new Uint8Array(22),e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,entries.length,true);e.setUint16(10,entries.length,true);e.setUint32(12,length,true);e.setUint32(16,offset,true);
 const out=new Uint8Array(offset+length+22);let p=0;for(const part of [...locals,...centers,end]){out.set(part,p);p+=part.length;}return out;
}
test("DOCX editing preserves package and appends escaped text to the body",async()=>{
 const original=zip([["[Content_Types].xml","types",false],["word/document.xml",'<w:document><w:body><w:p><w:r><w:t>Original</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',true],["word/styles.xml","styles",false]]);
 const updated=await editDocx(original,{mode:"append",content:"New & useful\nSecond line"});
 assert.equal(await docxText(updated),"Original\nNew & useful\nSecond line");
 const replaced=await editDocx(updated,{mode:"replace-text",search:"Original",content:"Revised"});
 assert.equal(await docxText(replaced),"Revised\nNew & useful\nSecond line");
 assert.ok(new TextDecoder().decode(replaced).includes("styles"));
 await assert.rejects(editDocx(original,{mode:"replace-text",search:"Missing",content:"New"}));
 await assert.rejects(editDocx(enc.encode("bad"),{mode:"append",content:"New"}));
});
test("PDF editing keeps original pages and rotates/appends actual pages",async()=>{
 const source=await PDFDocument.create();const font=await source.embedFont(StandardFonts.Helvetica);source.addPage().drawText("Original",{font});const bytes=await source.save();
 const rotated=await PDFDocument.load(await editPdf(bytes,{mode:"rotate-pdf",page:1,angle:90}));
 assert.equal(rotated.getPage(0).getRotation().angle,90);
 const appended=await PDFDocument.load(await editPdf(bytes,{mode:"append",content:"A new page"}));
 assert.equal(appended.getPageCount(),2);
 await assert.rejects(editPdf(bytes,{mode:"rotate-pdf",page:2,angle:90}));
});
test("binary file revision validates digest and format and retains old content",async()=>{
 const id="11111111-1111-4111-8111-111111111111",key="shared-library:file:"+id;
 const old=enc.encode("%PDF-original"),records=new Map([[key,{value:old.buffer,metadata:{id,name:"test.pdf",size:old.length,digest:"old"}}]]);
 const mem={getWithMetadata:async k=>records.get(k)||{},put:async(k,value,opts)=>records.set(k,{value,metadata:opts.metadata})};
 const put=(digest,body)=>sharedLibrary(new Request("https://test.invalid/api/shared-library?id="+id,{method:"PUT",headers:{"If-Match":digest},body}),mem);
 assert.equal((await put("stale","%PDF-new")).status,409);
 assert.equal((await put("old","not pdf")).status,415);
 const saved=await put("old","%PDF-new");assert.equal(saved.status,200);
 assert.equal(new TextDecoder().decode(records.get(key).value),"%PDF-new");
 assert.equal(new TextDecoder().decode(records.get("shared-library:previous:"+id).value),"%PDF-original");
});
test("journal edits are transactional, target unique entries, and keep prior text",async()=>{
 const db=new DatabaseSync(":memory:");
 const sql={exec(statement,...args){const s=db.prepare(statement);if(/^\s*SELECT/i.test(statement)){const rows=s.all(...args);return {toArray:()=>rows,one:()=>rows[0]};}s.run(...args);return {toArray:()=>[]};}};
 const storage={sql,transactionSync(fn){db.exec("BEGIN");try{const x=fn();db.exec("COMMIT");return x;}catch(e){db.exec("ROLLBACK");throw e;}}};
 let ready;const store=new JournalStore({storage,blockConcurrencyWhile(fn){ready=fn();}},{MEMORY:{get:async()=>[]}});
 await ready;
 const call=(body)=>store.fetch(new Request("https://journal.internal",{method:"POST",body:JSON.stringify(body)}));
 try{
  await call({action:"journal-add",content:"Distinctive entry"});
  const intent=workspaceEditIntent("Alfred, edit journal entry containing Distinctive with Revised entry");
  const env={MEMORY:{},JOURNAL_STORE:{getByName:()=>({fetch:(_url,init)=>store.fetch(new Request("https://journal.internal",init))})}};
  assert.match((await editWorkspace(env,intent)).reply,/Saved the journal edit/);
  const list=await (await call({action:"journal-list"})).json();
  assert.equal(list.entries[0].content,"Revised entry");
  assert.equal(db.prepare("SELECT content FROM journal_previous").get().content,"Distinctive entry");
  await call({action:"journal-add",content:"Revised second"});
  assert.equal((await call({action:"journal-edit",query:"Revised",content:"No",mode:"replace"})).status,409);
 }finally{db.close();}
});
