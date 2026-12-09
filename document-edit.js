import { PDFDocument, StandardFonts, PDFSignature, degrees } from "pdf-lib";
const maxBytes=8*1024*1024, xmlLimit=2*1024*1024, encoder=new TextEncoder();
const decoder=new TextDecoder("utf-8",{fatal:true});
const bad=()=>{throw Error("Unsupported, signed, encrypted, or damaged Word document.");};
const crcTable=Uint32Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=(n&1)?(0xedb88320^(n>>>1)):n>>>1;return n>>>0;});
function crc32(bytes){let n=0xffffffff;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return (n^0xffffffff)>>>0;}
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const combine=parts=>{const size=parts.reduce((n,b)=>n+b.length,0);if(size>maxBytes)throw Error("Edited file exceeds 8 MiB.");const out=new Uint8Array(size);let p=0;for(const b of parts){out.set(b,p);p+=b.length;}return out;};
function xmlEscape(s){if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s))throw Error("Text contains invalid XML control characters.");return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
async function inflateBounded(bytes,size){
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  let total=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>size||total>xmlLimit){await reader.cancel();bad();}chunks.push(value);}}finally{reader.releaseLock();}
  if(total!==size)bad();return combine(chunks);
}
// Rewrite just word/document.xml in a bounded, ordinary non-ZIP64 OOXML package.
// All unrelated local records and central records are preserved byte-for-byte except offsets.
export async function editDocx(bytes,intent){
 if(bytes.length>maxBytes||bytes.length<22)bad();
 const v=view(bytes);let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===bytes.length){end=i;break;}
 if(end<0||v.getUint16(end+4,true)||v.getUint16(end+6,true))bad();
 const count=v.getUint16(end+10,true), start=v.getUint32(end+16,true), size=v.getUint32(end+12,true);
 if(!count||count>4096||v.getUint16(end+8,true)!==count||start+size!==end)bad();
 let p=start, target=null;const records=[],names=new Set();
 for(let i=0;i<count;i++){
   if(p+46>end||v.getUint32(p,true)!==0x02014b50)bad();
   const flags=v.getUint16(p+8,true), method=v.getUint16(p+10,true), packed=v.getUint32(p+20,true), expanded=v.getUint32(p+24,true);
   const n=v.getUint16(p+28,true), extra=v.getUint16(p+30,true), comment=v.getUint16(p+32,true), offset=v.getUint32(p+42,true), next=p+46+n+extra+comment;
   if(next>end||offset+30>start||v.getUint16(p+34,true)||flags&1||packed===0xffffffff||expanded===0xffffffff||offset===0xffffffff||v.getUint32(offset,true)!==0x04034b50)bad();
   const name=decoder.decode(bytes.subarray(p+46,p+46+n));
   if(names.has(name)||name.startsWith("_xmlsignatures/")||/vbaProject\.bin$/i.test(name))bad();names.add(name);
   const ln=v.getUint16(offset+26,true),le=v.getUint16(offset+28,true), data=offset+30+ln+le;
   if(data+packed>start||data>start||decoder.decode(bytes.subarray(offset+30,offset+30+ln))!==name||v.getUint16(offset+8,true)!==method)bad();
   const rec={name,offset,data,packed,expanded,method,flags,central:bytes.slice(p,next),nameBytes:bytes.slice(p+46,p+46+n)};
   records.push(rec);if(name==="word/document.xml")target=rec;p=next;
 }
 if(p!==end||!target||!names.has("[Content_Types].xml")||target.expanded>xmlLimit)bad();
 const ordered=[...records].sort((a,b)=>a.offset-b.offset);
 if(ordered[0].offset!==0)bad();
 for(let i=0;i<ordered.length;i++){const a=ordered[i],stop=ordered[i+1]?.offset??start;if(a.data+a.packed>stop||a.offset>=stop)bad();a.stop=stop;}
 const raw=bytes.subarray(target.data,target.data+target.packed);
 const xmlBytes=target.method===0?(target.packed===target.expanded?raw:bad()):target.method===8?await inflateBounded(raw,target.expanded):bad();
 if(crc32(xmlBytes)!==view(target.central).getUint32(16,true))bad();
 let xml=decoder.decode(xmlBytes);
 if(/<!DOCTYPE|<!ENTITY|<w:documentProtection\b/i.test(xml)||!/<w:body(?:\s[^>]*)?>[\s\S]*<\/w:body>/.test(xml))bad();
 if(intent.mode==="append"){
   const paragraphs=intent.content.split(/\r?\n/).map(line=>'<w:p><w:r><w:t xml:space="preserve">'+xmlEscape(line)+'</w:t></w:r></w:p>').join("");
   const pos=xml.lastIndexOf("</w:body>");const before=xml.slice(0,pos),section=before.match(/<w:sectPr(?:\s[^>]*)?>(?:(?!<w:sectPr\b)[\s\S])*<\/w:sectPr>\s*$/)||before.match(/<w:sectPr(?:\s[^>]*)?\s*\/>\s*$/);
   const insert=section?section.index:pos;xml=xml.slice(0,insert)+paragraphs+xml.slice(insert);
 } else if(intent.mode==="replace-text"){
   const search=xmlEscape(intent.search), replacement=xmlEscape(intent.content);
   let hits=0;const result=xml.replace(/(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g,(all,open,text,close)=>{
     const occurrences=text.split(search).length-1;hits+=occurrences;return occurrences?open+text.split(search).join(replacement)+close:all;
   });
   if(hits!==1)throw Error("The exact phrase must occur once within one Word text run. Nothing was changed.");xml=result;
 }else throw Error("Use append or replace exact text in a Word document.");
 const payload=encoder.encode(xml);if(payload.length>xmlLimit)throw Error("Edited document XML exceeds 2 MiB.");
 const crc=crc32(payload),localParts=[],offsets=new Map();let offset=0;
 for(const rec of ordered){
   offsets.set(rec.name,offset);let part;
   if(rec!==target)part=bytes.slice(rec.offset,rec.stop);
   else{
     const h=new Uint8Array(30+rec.nameBytes.length),dv=view(h);
     h.set(bytes.subarray(rec.offset,rec.offset+30));h.set(rec.nameBytes,30);
     dv.setUint16(6,rec.flags&0x800,true);dv.setUint16(8,0,true);dv.setUint32(14,crc,true);dv.setUint32(18,payload.length,true);dv.setUint32(22,payload.length,true);dv.setUint16(26,rec.nameBytes.length,true);dv.setUint16(28,0,true);
     part=combine([h,payload]);
   }
   localParts.push(part);offset+=part.length;
 }
 const centralParts=records.map(rec=>{
   let c=rec.central.slice();
   if(rec===target){
     c=c.slice(0,46+rec.nameBytes.length);const dv=view(c);dv.setUint16(8,rec.flags&0x800,true);dv.setUint16(10,0,true);dv.setUint32(16,crc,true);dv.setUint32(20,payload.length,true);dv.setUint32(24,payload.length,true);dv.setUint16(30,0,true);dv.setUint16(32,0,true);
   }
   view(c).setUint32(42,offsets.get(rec.name),true);return c;
 });
 const newEnd=bytes.slice(end);const e=view(newEnd);e.setUint32(12,centralParts.reduce((n,c)=>n+c.length,0),true);e.setUint32(16,offset,true);
 return combine([...localParts,...centralParts,newEnd]);
}
export async function editPdf(bytes,intent){
 if(bytes.length>maxBytes)throw Error("PDF exceeds 8 MiB.");
 const pdf=await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true});
 if(pdf.isEncrypted||pdf.getPageCount()>200||pdf.getForm().getFields().some(field=>field instanceof PDFSignature))throw Error("Encrypted, signed, or oversized PDF is unsupported.");
 if(intent.mode==="rotate-pdf"){
   if(!Number.isInteger(intent.page)||intent.page<1||intent.page>pdf.getPageCount()||![90,-90,180].includes(intent.angle))throw Error("Invalid PDF page or rotation.");
   const page=pdf.getPage(intent.page-1);page.setRotation(degrees((page.getRotation().angle+intent.angle+360)%360));
 }else if(intent.mode==="append"){
   const font=await pdf.embedFont(StandardFonts.Helvetica),size=11;
   let page,y;
   function newPage(){page=pdf.addPage([612,792]);y=744;}
   newPage();
   for(const paragraph of intent.content.split(/\r?\n/)){
     let line="";
     for(const word of paragraph.split(/\s+/)){
       const next=line?line+" "+word:word;
       if(font.widthOfTextAtSize(next,size)>516&&line){if(y<48)newPage();page.drawText(line,{x:48,y,size,font});y-=16;line=word;}
       else line=next;
       if(font.widthOfTextAtSize(line,size)>516)throw Error("A word is too long for a PDF page.");
     }
     if(y<48)newPage();if(line)page.drawText(line,{x:48,y,size,font});y-=16;
   }
 }else throw Error("Use append text or rotate a page for a PDF. Existing PDF text is not rewritten.");
 const out=await pdf.save();if(out.length>maxBytes)throw Error("Edited PDF exceeds 8 MiB.");return out;
}
