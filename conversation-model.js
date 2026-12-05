const ENDPOINT="https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
export async function runConversation(env,workersModel,options){
 const key=env.GEMINI_API_KEY?.trim();
 if(!key)throw Error("Gemini API key missing");
 const catalog=await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",{headers:{"x-goog-api-key":key}});
 if(!catalog.ok)throw Error("Gemini model discovery HTTP "+catalog.status);
 const models=(await catalog.json()).models||[];
 const available=models.filter(m=>m.supportedGenerationMethods?.some(x=>x.toLowerCase()==="bidigeneratecontent")&&!/transcrib|tts/i.test(m.name));
 const selected=available.find(m=>m.name==="models/"+env.GEMINI_LIVE_MODEL)||available.sort((a,b)=>Number(/gemini-4/.test(b.name))-Number(/gemini-4/.test(a.name))||Number(/native-audio/.test(b.name))-Number(/native-audio/.test(a.name)))[0];
 if(!selected)throw Error("No Gemini Live conversation model available for this API key");
 const model=selected.name.replace(/^models\//,"");
 const response=await fetch(ENDPOINT,{headers:{Upgrade:"websocket","x-goog-api-key":key}});
 const ws=response.webSocket;
 if(!ws)throw Error("Gemini Live connection HTTP "+response.status);
 ws.accept();
 const system=options.messages.filter(m=>m.role==="system").map(m=>m.content).join("\n");
 const conversation=options.messages.filter(m=>["user","assistant"].includes(m.role)).map(m=>({role:m.role==="assistant"?"model":"user",parts:[{text:m.content}]}));
 const encoder=new TextEncoder();
 const stream=new ReadableStream({start(controller){
 let ended=false,hasText=false;
 const timer=setTimeout(()=>finish(Error("Gemini Live timed out")),35000);
 function finish(error){if(ended)return;ended=true;clearTimeout(timer);try{ws.close(1000)}catch{}if(error)controller.error(error);else{controller.enqueue(encoder.encode("data: [DONE]\n\n"));controller.close();}}
 ws.addEventListener("message",({data})=>{if(ended)return;try{
 const event=JSON.parse(typeof data==="string"?data:new TextDecoder().decode(data));
 if(event.setupComplete){ws.send(JSON.stringify({clientContent:{turns:conversation,turnComplete:true}}));return;}
 if(event.error){finish(Error("Gemini Live request failed"));return;}
 const c=event.serverContent;
 const delta=c?.outputTranscription?.text||c?.modelTurn?.parts?.filter(p=>!p.thought&&typeof p.text==="string").map(p=>p.text).join("")||"";
 if(delta){hasText=true;controller.enqueue(encoder.encode("data: "+JSON.stringify({response:delta})+"\n\n"));}
 if(c?.turnComplete)finish(hasText?null:Error("Gemini Live returned no transcript"));
 }catch(e){finish(e)}});
 ws.addEventListener("close",()=>finish(Error("Gemini Live disconnected")));
 ws.addEventListener("error",()=>finish(Error("Gemini Live connection failed")));
 ws.send(JSON.stringify({setup:{model:"models/"+model,generationConfig:{responseModalities:["AUDIO"]},systemInstruction:{parts:[{text:system}]},outputAudioTranscription:{}}}));
 },cancel(){try{ws.close(1000)}catch{}}});
 if(options.stream)return stream;
 const raw=await new Response(stream).text();
 const reply=raw.split("\n").filter(l=>l.startsWith("data: {")).map(l=>JSON.parse(l.slice(6)).response).join("");
 return {response:reply,model};
}
