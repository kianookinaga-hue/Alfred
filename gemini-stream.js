export function translateGeminiStream(body) {
 if(!body) throw Error("Gemini returned no response stream.");
 let pending="";
 const decoder=new TextDecoder(),encoder=new TextEncoder();
 const extract=x=>(x.candidates?.[0]?.content?.parts||[]).filter(p=>!p.thought).map(p=>p.text||"").join("");
 function line(raw,c) {
   if(!raw.startsWith("data:"))return;
   const data=raw.slice(5).trim();
   if(!data||data==="[DONE]")return;
   const event=JSON.parse(data);
   if(event.error)throw Error("Gemini response stream failed.");
   const text=extract(event);
   if(text)c.enqueue(encoder.encode("data: "+JSON.stringify({response:text})+"\n\n"));
 }
 return body.pipeThrough(new TransformStream({
   transform(chunk,c){pending+=decoder.decode(chunk,{stream:true});const rows=pending.split("\n");pending=rows.pop();for(const row of rows)line(row,c);},
   flush(c){pending+=decoder.decode();if(pending.trim())line(pending,c);c.enqueue(encoder.encode("data: [DONE]\n\n"));}
 }));
}
