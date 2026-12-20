// Private, owner-authorized streaming bridge. No paid voice API or provider fallback.
import {spokenAnswer} from "./spoken-answer.js";
const fail=(error,status=503)=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
const PROFILE=/^[a-f0-9]{64}$/;
const MAX_BODY=4096,MAX_TEXT=600;
function configuration(env){
  // Only operator-configured origin, never a URL supplied by the caller.
  const token=env.ALFRED_MOSS_TOKEN?.trim();
  if(!env.ALFRED_MOSS_URL||!token||token.length<32)return null;
  try{
    const url=new URL(env.ALFRED_MOSS_URL);
    if(url.protocol!=="https:"||url.username||url.password||url.pathname!=="/"||url.search||url.hash||url.port||!url.hostname.includes(".")||/^[\d.]+$/.test(url.hostname))return null;
    const headers={"X-Alfred-Voice-Token":token};
    if(env.ALFRED_MOSS_HOST_TOKEN)headers.Authorization="Bearer "+env.ALFRED_MOSS_HOST_TOKEN;
    return {origin:url.origin,headers};
  }catch{return null;}
}
async function readBody(request){
  const reader=request.body?.getReader();
  if(!reader)throw Error("Missing body");
  let length=0;const data=new Uint8Array(MAX_BODY);
  try{
    while(true){const {value,done}=await reader.read();if(done)break;
      if(length+value.byteLength>MAX_BODY){await reader.cancel();return null;}
      data.set(value,length);length+=value.byteLength;}
    return JSON.parse(new TextDecoder().decode(data.subarray(0,length)));
  }finally{reader.releaseLock();}
}
export async function mossSpeech(request,env,{fetcher=fetch,headerTimeoutMs=8000}={}){
  const url=new URL(request.url);
  if(request.method!=="POST")return fail("Method not allowed",405);
  if(request.headers.get("Origin")!==url.origin)return fail("Origin rejected",403);
  if(!env.DIAGNOSTIC_KEY||request.headers.get("Authorization")!=="Bearer "+env.DIAGNOSTIC_KEY)return fail("Unauthorized",401);
  const config=configuration(env);
  if(!config)return fail("Dedicated voice server is not configured. Use the original on-device voice.");
  const health=url.pathname==="/api/moss/status";
  let text;
  if(!health){
    if(request.headers.get("Content-Type")?.split(";")[0].trim()!=="application/json")return fail("Expected JSON",415);
    try{const body=await readBody(request);if(body===null)return fail("Speech request too large",413);
      if(typeof body.text!=="string"||!body.text.trim()||body.text.length>MAX_TEXT)return fail("Speech text must be 1 to 600 characters",400);
      text=spokenAnswer(body.text);if(!text)return fail("No spoken text",400);
    }catch{return fail("Invalid speech request",400);}
  }
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(request.signal?.aborted)abort();else request.signal?.addEventListener("abort",abort,{once:true});
  const timer=setTimeout(abort,headerTimeoutMs);
  try{
    const response=await fetcher(config.origin+(health?"/health":"/speech"),{
      method:health?"GET":"POST",headers:{...config.headers,...(health?{}:{"Content-Type":"application/json"})},
      ...(health?{}:{body:JSON.stringify({text})}),signal:controller.signal,redirect:"error"
    });
    if(!health)clearTimeout(timer);
    if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      return fail(response.status===503?"Dedicated voice is busy or waking. Try again.":"Dedicated voice server rejected the request.",503);
    }
    if(health){
      const result=await response.json();
      if(result?.ready!==true||result.model!=="MOSS-TTS-Nano-ONNX"||result.sample_rate!==48000||!PROFILE.test(result.profile))return fail("Dedicated voice identity could not be verified.");
      return Response.json({ready:true,profile:result.profile,model:result.model,sampleRate:48000},{headers:{"Cache-Control":"no-store"}});
    }
    const profile=response.headers.get("X-Alfred-Voice-Profile")||"";
    if(!response.body||response.headers.get("X-PCM-Format")!=="s16le"||response.headers.get("X-Sample-Rate")!=="48000"||
      response.headers.get("X-Channels")!=="1"||!PROFILE.test(profile)||response.headers.get("Content-Type")?.split(";")[0]!=="application/octet-stream"){
      await response.body?.cancel().catch(()=>{});return fail("Dedicated voice returned an invalid audio format.",502);
    }
    // Pass the actual PCM stream through; do not await the complete waveform.
    return new Response(response.body,{headers:{"Content-Type":"audio/pcm","X-PCM-Format":"s16le","X-Sample-Rate":"48000","X-Channels":"1","X-Alfred-Voice-Profile":profile,"Cache-Control":"no-store"}});
  }catch{return fail("Dedicated voice connection unavailable. Try again or select the original voice.",503);}
  finally{clearTimeout(timer);}
}
