export function translateGeminiStream(body) {
 if(!body) throw Error("Gemini returned no response stream.");
 let pending="";
 const extract=x=>(x.candidates?.[0]?.content?.parts||[]).filter(p=>!p.thought).map(p=>p.text||"").join("");
 function line(raw,c) {
   if(!raw.startsWith("data:"))return;
   const data=raw.slice(5).trim();
   if(!data||data==="[DONE]")return;
   const event=JSON.parse(data);
   if(event.error)throw Error("Gemini response stream failed.");
   const text=extract(event);
   if(text)c.enqueue("data: "+JSON.stringify({response:text})+"\n\n");
 }
 return body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
   transform(chunk,c){pending+=chunk;const rows=pending.split("\n");pending=rows.pop();for(const row of rows)line(row,c);},
   flush(c){if(pending.trim())line(pending,c);c.enqueue("data: [DONE]\n\n");}
 })).pipeThrough(new TextEncoderStream());
}
