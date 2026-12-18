// Foreground conversation clips only; the existing recording and verified-speaker
// endpoints keep their own providers and policies.
const MAX_BYTES = 44 + 21 * 16000 * 2;
const json = (value, status = 200) => Response.json(value, {status, headers:{"Cache-Control":"no-store"}});
const PROMPT = "Conversation in English. Alfred, Batcomputer, BatCalendar, BatNav, BatVision, Honolulu.";
export async function transcribeConversation(request, env, fetcher = fetch) {
  if (request.method !== "POST") return json({error:"Method not allowed."},405);
  if (request.headers.get("Origin") !== new URL(request.url).origin) return json({error:"Origin rejected."},403);
  if (env.ALFRED_SPEAKER_URL || env.ALFRED_SPEAKER_TOKEN) return json({error:"Use the owner-verified voice route."},409);
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "audio/wav") return json({error:"Expected WAV audio."},415);
  if (Number(request.headers.get("Content-Length")) > MAX_BYTES) return json({error:"Voice clip too long."},413);
  const reader = request.body?.getReader();
  if (!reader) return json({error:"Missing voice clip."},400);
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {await reader.cancel();return json({error:"Voice clip too long."},413);}
      chunks.push(value);
    }
  } catch {return json({error:"Invalid audio stream."},400);}
  if (size < 44 + 3200 || (size - 44) % 2 !== 0) return json({error:"Invalid voice clip."},400);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk,offset);offset += chunk.length;}
  const v = new DataView(bytes.buffer);
  const tag = (o,s) => [...s].every((c,i)=>v.getUint8(o+i)===c.charCodeAt(0));
  if (!tag(0,"RIFF") || !tag(8,"WAVE") || !tag(12,"fmt ") || !tag(36,"data") ||
      v.getUint32(4,true)!==size-8 || v.getUint32(16,true)!==16 || v.getUint16(20,true)!==1 ||
      v.getUint16(22,true)!==1 || v.getUint32(24,true)!==16000 || v.getUint32(28,true)!==32000 ||
      v.getUint16(32,true)!==2 || v.getUint16(34,true)!==16 || v.getUint32(40,true)!==size-44)
    return json({error:"Expected 16 kHz mono PCM WAV."},400);
  // Digital silence and extremely quiet clips should never generate words.
  let energy=0;
  for(let i=44;i<size;i+=2){const x=v.getInt16(i,true)/32768;energy+=x*x;}
  if(Math.sqrt(energy/((size-44)/2))<0.002)return json({text:""});
  const key=env.OPENAI_API_KEY?.trim();
  if(!key)return json({error:"Whisper transcription is not configured."},503);
  const body=new FormData();
  body.append("file",new Blob([bytes],{type:"audio/wav"}),"voice.wav");
  body.append("model","whisper-1");
  body.append("language","en");
  body.append("temperature","0");
  body.append("response_format","verbose_json");
  body.append("prompt",PROMPT);
  try {
    const response=await fetcher("https://api.openai.com/v1/audio/transcriptions",{
      method:"POST",headers:{Authorization:"Bearer "+key},body,redirect:"manual",
      signal:AbortSignal.timeout(15000)
    });
    if(!response.ok)return json({error:response.status===429?"Whisper is rate limited. Please try again.":"Whisper transcription is temporarily unavailable."},503);
    const result=await response.json();
    if(typeof result.text!=="string" || !Array.isArray(result.segments))return json({error:"Invalid transcription response."},502);
    const segments=result.segments.filter(s=>typeof s?.text==="string");
    if(!segments.length)return json({text:""});
    if(segments.every(s=>Number(s.no_speech_prob)>0.6 && Number(s.avg_logprob)<-1))return json({text:""});
    const text=result.text.trim();
    const normalize=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
    if(normalize(text)===normalize(PROMPT))return json({text:""});
    return json({text:text.slice(0,4000)});
  }catch{return json({error:"Whisper transcription is temporarily unavailable."},503);}
}
