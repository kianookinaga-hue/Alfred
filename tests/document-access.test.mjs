import test from "node:test";
import assert from "node:assert/strict";
import {documentIntent,readDocuments,docxText} from "../document-access.js";
import {sharedLibrary} from "../shared-library.js";
import {isWebQuery} from "../conversation-model.js";
const id="11111111-1111-4111-8111-111111111111";
const enc=new TextEncoder();
function storage(files){const m=new Map(files.map(([name,text],i)=>{const bytes=typeof text==="string"?enc.encode(text):text;const key=id.slice(0,-1)+i;return ["shared-library:file:"+key,{metadata:{id:key,name,size:bytes.length},value:bytes}]}));return {list:async()=>({keys:[...m.values()].map(x=>({metadata:x.metadata}))}),getWithMetadata:async k=>m.get(k)||{},put:async(k,v,o)=>m.set(k,{value:v,metadata:o.metadata})};}
test("document routing does not take over notes, file listing, or app launch",()=>{
 assert.deepEqual(documentIntent("Read my document called Project.pdf"),{mode:"read",query:"Project.pdf"});
 assert.deepEqual(documentIntent("Search my documents for Honolulu"),{mode:"search",query:"Honolulu"});
 assert.deepEqual(documentIntent("List my documents"),{mode:"list",query:"documents"});
 for(const q of ["Read my notes","Open file explorer","Open the shared file library","List my files","Delete document Project.pdf"])assert.equal(documentIntent(q),null,q);
});
test("reads actual shared text, searches contents, reports missing files",async()=>{
 const env={MEMORY:storage([["Project.txt","Honolulu workspace"],["Other.txt","Unrelated"]])};
 assert.match((await readDocuments(env,{mode:"read",query:"Project.txt"})).reply,/Honolulu workspace/);
 assert.match((await readDocuments(env,{mode:"search",query:"Honolulu"})).reply,/Project.txt: Honolulu workspace/);
 assert.match((await readDocuments(env,{mode:"read",query:"Missing"})).reply,/No shared document/);
});
test("validates and reads a stored DOCX main document entry",async()=>{
 const name=enc.encode("word/document.xml"),xml=enc.encode('<w:document><w:p><w:r><w:t>Hello &amp; world</w:t></w:r></w:p></w:document>');
 const central=30+name.length+xml.length, end=central+46+name.length;
 const b=new Uint8Array(end+22),v=new DataView(b.buffer);
 v.setUint32(0,0x04034b50,true);v.setUint16(26,name.length,true);b.set(name,30);b.set(xml,30+name.length);
 v.setUint32(central,0x02014b50,true);v.setUint32(central+20,xml.length,true);v.setUint32(central+24,xml.length,true);v.setUint16(central+28,name.length,true);b.set(name,central+46);
 v.setUint32(end,0x06054b50,true);v.setUint16(end+10,1,true);v.setUint32(end+16,central,true);
 assert.equal(await docxText(b),"Hello & world");
 await assert.rejects(docxText(enc.encode("invalid")));
});
test("PDF analysis sends actual bytes to the provider and reports its result",async()=>{
 const env={MEMORY:storage([["Plan.pdf","%PDF-1.7 fake test"]]),GEMINI_API_KEY:"test"};
 const old=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{const body=JSON.parse(opts.body);assert.equal(body.contents[0].parts[1].inlineData.mimeType,"application/pdf");assert.match(atob(body.contents[0].parts[1].inlineData.data),/^%PDF/);return Response.json({candidates:[{content:{parts:[{text:"Test summary"}]}}]});};
 try{assert.match((await readDocuments(env,{mode:"analyze",query:"Plan.pdf"})).reply,/Test summary/);}finally{globalThis.fetch=old;}
});
test("identical file uploads are idempotent",async()=>{
 const memory=storage([]);
 const upload=()=>sharedLibrary(new Request("https://test.invalid/api/shared-library",{method:"POST",headers:{"X-Batcomputer-Filename":"test.txt"},body:"same contents"}),memory);
 const first=await (await upload()).json(),second=await (await upload()).json();
 assert.equal(first.file.id,second.file.id);assert.equal(second.duplicate,true);
});

test("personal recent work reviews do not become live web searches",()=>{
 for(const q of ["Review the recent work I just sent you","Alfred, review my recent work","Analyze the file I just uploaded","Could you review the document I sent you?","Review what I just shared"]){
  assert.equal(documentIntent(q)?.mode,"latest-shared",q);
  assert.equal(isWebQuery(q),false,q);
 }
 assert.equal(isWebQuery("Search the web for recent news"),true);
 assert.equal(isWebQuery("Review recent research about astronomy"),true);
 assert.equal(documentIntent("Review recent research about astronomy"),null);
});
test("recent shared review uses newest upload and not public search",async()=>{
 const memory=storage([["Old.txt","old content"],["New.txt","new content"]]);
 const originalList=memory.list;
 memory.list=async()=>{const r=await originalList();r.keys[0].metadata.created="2026-12-08T00:00:00Z";r.keys[1].metadata.created="2026-12-09T00:00:00Z";return r;};
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{assert.match(String(url),/generativelanguage/);const body=JSON.parse(opts.body);assert.match(body.contents[0].parts[0].text,/new content/);assert.doesNotMatch(body.contents[0].parts[0].text,/old content/);return Response.json({candidates:[{content:{parts:[{text:"New work reviewed"}]}}]});};
 try{assert.match((await readDocuments({MEMORY:memory,GEMINI_API_KEY:"test"},documentIntent("Review the recent work I just sent you"))).reply,/Summary of New.txt:\nNew work reviewed/);}
 finally{globalThis.fetch=originalFetch;}
 assert.match((await readDocuments({MEMORY:storage([])},documentIntent("Review my recent work"))).reply,/not received any files/);
});

test("BatVision HUD images are reviewed as scenes rather than screen readouts",async()=>{
 const image=new Uint8Array([255,216,255,224,0,1]);
 const env={MEMORY:storage([["BATVISION-123-HUD.jpg",image]]),GEMINI_API_KEY:"test"};
 const original=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{const body=JSON.parse(opts.body);assert.match(body.systemInstruction.parts[0].text,/Ignore artificial HUD graphics/);assert.match(body.contents[0].parts[0].text,/central subject/);assert.equal(body.contents[0].parts[1].inlineData.mimeType,"image/jpeg");return Response.json({candidates:[{content:{parts:[{text:"Visible scene reviewed"}]}}]});};
 try{assert.match((await readDocuments(env,{mode:"analyze",query:"BATVISION-123-HUD.jpg"})).reply,/Visible scene reviewed/);}finally{globalThis.fetch=original;}
});
