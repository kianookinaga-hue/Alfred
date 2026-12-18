// Foreground conversation clips only; the existing recording and verified-speaker
// endpoints keep their own providers and policies.
const MAX_BYTES = 44 + 21 * 16000 * 2;
const json = (value, status = 200, inferenceMs) => Response.json(value, {status, headers:{"Cache-Control":"no-store",...(Number.isFinite(inferenceMs)?{"Server-Timing":"whisper;dur="+Math.max(0,Math.round(inferenceMs))}:{})}});
const MODEL = "@cf/openai/whisper-large-v3-turbo";
const PROMPT = "Alfred, Batcomputer, BatCalendar, BatNav, BatVision, Honolulu.";
export async function transcribeConversation(request, env) {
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
  // Estimate clip dynamics from 20 ms windows. A short clip with distinct
  // quiet and voiced windows already passed browser VAD; skip a duplicate
  // server VAD pass only for that clear pattern. Noisy/long clips retain it.
  let energy=0,windowEnergy=0,windowSamples=0,windows=0,loud=0,quiet=0,peak=0;
  const finishWindow=()=>{
    const rms=Math.sqrt(windowEnergy/windowSamples);
    windows++;if(rms>=0.018)loud++;if(rms<0.007)quiet++;
    peak=Math.max(peak,rms);windowEnergy=0;windowSamples=0;
  };
  for(let i=44;i<size;i+=2){
    const x=v.getInt16(i,true)/32768,value=x*x;
    energy+=value;windowEnergy+=value;
    if(++windowSamples===320)finishWindow();
  }
  if(windowSamples)finishWindow();
  if(Math.sqrt(energy/((size-44)/2))<0.002)return json({text:""});
  const clearShort=(size-44)<=8*32000&&peak>=0.04&&loud>=10&&loud/windows>=0.24&&quiet>=3&&quiet/windows>=0.08;
  if(!env.AI?.run)return json({error:"Cloudflare Whisper transcription is not configured."},503);
  // Use the existing Workers AI binding, not the rate-limited OpenAI API key.
  // No second provider, no raw audio persistence or chat-history upload.
  let binary="";
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  try {
    const start=performance.now();
    const result=await env.AI.run(MODEL,{
      audio:btoa(binary),task:"transcribe",language:"en",vad_filter:!clearShort,
      beam_size:clearShort?2:3,condition_on_previous_text:false,initial_prompt:PROMPT
    });
    const inferenceMs=performance.now()-start;
    if(typeof result?.text!=="string" || !Array.isArray(result.segments))return json({error:"Invalid transcription response."},502);
    const segments=result.segments.filter(s=>typeof s?.text==="string");
    if(!segments.length)return json({text:""},200,inferenceMs);
    if(segments.every(s=>Number(s.no_speech_prob)>0.6 && Number(s.avg_logprob)<-1))return json({text:""},200,inferenceMs);
    const text=result.text.trim();
    const normalize=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
    if(normalize(text)===normalize(PROMPT))return json({text:""},200,inferenceMs);
    return json({text:text.slice(0,4000)},200,inferenceMs);
  }catch(error){
    const detail=String(error?.message||"");
    const limited=Number(error?.status)===429||Number(error?.code)===429||/\b429\b|\b3036\b|rate.?limit|quota|allocation|neuron limit/i.test(detail);
    return json({error:limited?"Cloudflare Whisper has reached its usage limit.":"Cloudflare Whisper transcription is temporarily unavailable."},503);
  }
}
