const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const MAX=640044;
export async function speakerRequest(request,env,fetcher=fetch){
 if(request.method!=="POST"||request.headers.get("Origin")!==new URL(request.url).origin)return reply({error:"Forbidden"},403);
 const action=new URL(request.url).pathname.split("/").at(-1);
 if(!["status","enroll","turn"].includes(action))return reply({error:"Not found"},404);
 if(!env.ALFRED_SPEAKER_URL&&!env.ALFRED_SPEAKER_TOKEN)return action==="status"?reply({configured:false}):reply({error:"Speaker service unconfigured"},503);
 try{
  const base=new URL(env.ALFRED_SPEAKER_URL);
  if(base.protocol!=="https:"||base.pathname!=="/"||base.username||base.password||base.search||base.hash||!env.ALFRED_SPEAKER_TOKEN||env.ALFRED_SPEAKER_TOKEN.length<32)throw Error();
  const headers={Authorization:"Bearer "+env.ALFRED_SPEAKER_TOKEN};
  let audio;
  if(action!=="status"){
   if(request.headers.get("Content-Type")!=="audio/wav"||!request.body)return reply({error:"Expected WAV"},400);
   const reader=request.body.getReader(),parts=[];let n=0;
   for(;;){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>MAX){await reader.cancel();return reply({error:"Sample too long"},413)}parts.push(value)}
   if(n<44)return reply({error:"Invalid audio"},400);
   audio=new Blob(parts,{type:"audio/wav"});headers["Content-Type"]="audio/wav";
  }
  const upstream=await fetcher(new URL(action==="turn"?"/verify":"/"+action,base),{method:"POST",headers,body:audio,redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!upstream.ok)return reply({error:"Speaker sample or service unavailable"},upstream.status===400?400:upstream.status===409?409:503);
  const data=await upstream.json();
  if(action!=="turn"){if(typeof data.enrolled!=="boolean")throw Error();return reply({configured:true,enrolled:data.enrolled})}
  if(data.matched===false)return reply({matched:false});
  if(data.matched!==true||!env.ELEVENLABS_API_KEY)throw Error();
  const form=new FormData();form.append("file",audio,"utterance.wav");form.append("model_id","scribe_v2");form.append("language_code","en");form.append("tag_audio_events","false");form.append("diarize","true");form.append("no_verbatim","false");for(const term of ["Alfred","Batcomputer","BatVision","Honolulu Project"])form.append("keyterms",term);
  const stt=await fetcher("https://api.elevenlabs.io/v1/speech-to-text",{method:"POST",headers:{"xi-api-key":env.ELEVENLABS_API_KEY},body:form,redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!stt.ok)throw Error();
  const result=await stt.json();
  if(typeof result.text!=="string"||!Array.isArray(result.words))throw Error();
  const words=result.words.filter(w=>w.type==="word");
  const speakers=new Set(words.map(w=>w.speaker_id));
  // Reject multi-speaker or unattributed speech rather than guessing whose words they are.
  if(!words.length||speakers.size!==1||words.some(w=>typeof w.speaker_id!=="string"||!w.speaker_id))return reply({matched:false});
  return reply({matched:true,text:result.text.trim()});
 }catch{return reply({error:"Speaker verification unavailable"},503)}
}
