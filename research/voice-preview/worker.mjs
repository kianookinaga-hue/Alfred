const assetOverrides={}; // Filled from public/ at preview deployment when retaining existing binary assets.
const MODEL='@cf/meta/llama-3.1-8b-instruct-fp8-fast';
const login=`<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><title>Alfred private preview</title><style>html{color-scheme:dark;background:#101012;color:#ece8e6;font:17px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif}main{max-width:390px;margin:12vh auto;padding:24px}input,button{font:inherit;width:100%;box-sizing:border-box;border:1px solid #6b4246;border-radius:10px;padding:14px;margin:10px 0;background:#181719;color:white}button{background:#63252b;font-weight:bold}p{color:#b9acad}</style><main><h1>ALFRED</h1><p>Private voice preview. Enter the preview access code.</p><form action=/login method=post><label for=code>Preview code</label><input id=code name=code type=password required autocomplete=current-password maxlength=64><button>Unlock preview</button></form></main></html>`;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','Permissions-Policy':'microphone=(self), camera=(), geolocation=()', 'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Resource-Policy':'same-origin'};
const respond=(body,status=200,h={})=>new Response(body,{status,headers:{...headers,...h}});
const json=(v,status=200)=>respond(JSON.stringify(v),status,{'Content-Type':'application/json; charset=utf-8'});
const html=(v,status=200)=>respond(v,status,{'Content-Type':'text/html; charset=utf-8'});
const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
async function valid(code,env){if(!/^[A-Za-z0-9_-]{24}$/.test(code||'')||!env.PREVIEW_DIGEST)return false;const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code));return equal(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join(''),env.PREVIEW_DIGEST);}
function cookie(request){return request.headers.get('Cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('__Host-alfred-preview='))?.split('=')[1]||'';}
function redirect(to,extra={}){return respond(null,303,{Location:to,...extra});}
function sanitizeHistory(value){return Array.isArray(value)?value.slice(-8).filter(x=>['user','assistant'].includes(x?.role)&&typeof x.content==='string'&&x.content.length<=1200).map(x=>({role:x.role,content:x.content})):[];}
export default {async fetch(request,env){const url=new URL(request.url), path=url.pathname;
 if(path==='/login'&&request.method==='POST'){
  if(request.headers.get('Origin')!==url.origin)return html('Origin rejected',403);
  if(Number(request.headers.get('Content-Length')||0)>1024)return html('Invalid code',400);
  try{const f=await request.formData(),code=String(f.get('code')||'');if(await valid(code,env))return redirect('/',{'Set-Cookie':`__Host-alfred-preview=${code}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`});}catch{}
  return html(login.replace('Enter the preview access code.','Incorrect preview code. Try again.'),401);
 }
 if(!await valid(cookie(request),env))return path==='/'?html(login):respond('Preview sign-in required',401);
 if(path==='/logout'&&request.method==='POST')return redirect('/',{'Set-Cookie':'__Host-alfred-preview=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
 if(path==='/api/chat'){
  if(request.method!=='POST'||request.headers.get('Origin')!==url.origin)return json({error:'Forbidden'},403);
  if(Number(request.headers.get('Content-Length')||0)>16000)return json({error:'Request too large'},413);
  try{const raw=await request.text();if(raw.length>16000)return json({error:'Request too large'},413);const body=JSON.parse(raw);if(typeof body.message!=='string'||!body.message.trim()||body.message.length>600)return json({error:'Enter a short message'},400);
  const messages=[{role:'system',content:'You are Alfred, Kiano’s composed, warm and witty British digital butler. You are in an isolated speech preview, with no access to live memory or applications. Speak naturally and directly, without saying you are ready to assist unless asked. Use a short first sentence, typically 4 to 9 words. For simple turns answer in one sentence; add detail when needed. No filler, markdown or stage directions. Never claim you have executed actions or accessed information you cannot access.'+(body.rapid===true?' For this low-latency conversation, speak as a real person would: acknowledge simple presence checks and greetings in roughly 2–6 words, give direct answers first, avoid repeated salutations, readiness announcements and unnecessary formal filler. Use longer replies when the request genuinely requires detail. Do not force a canned phrase.':'')+(body.expressive===true?' Speak with warm, understated British conversational rhythm. Prefer natural contractions, ordinary punctuation, and variable sentence length appropriate to the moment. Let genuine questions sound like questions; avoid repetitive titles, mechanical stock phrases, written lists and repeated intensifiers. Use dry wit sparingly and only when context fits. Do not include performance instructions or impersonate a real person.':'')},...sanitizeHistory(body.history),{role:'user',content:body.message.trim()}];
  const result=await env.AI.run(MODEL,{messages,max_tokens:body.stream===true?80:100,temperature:.65,...(body.stream===true?{stream:true}:{})});if(result instanceof ReadableStream)return respond(result,200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'private, no-store'});const text=String(result?.response||'').trim();if(!text)return json({error:'The conversation model returned no text'},502);return json({text:text.slice(0,1000)});
  }catch(e){return json({error:'The preview conversation model could not reply. Try again.'},502);}
 }
 if(path.startsWith('/runtime/onnx/')){
  if(!['GET','HEAD'].includes(request.method))return respond('Method not allowed',405);
  const file=path.slice('/runtime/onnx/'.length);
  if(!/^ort(?:[a-z0-9._-]*)\.(?:js|mjs|wasm)$/.test(file))return respond('Invalid runtime path',400);
  try{const upstream=await fetch('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/'+file,{method:request.method,redirect:'follow'});
  const h=new Headers(upstream.headers);for(const [k,v] of Object.entries(headers))h.set(k,v);h.delete('set-cookie');h.set('Cache-Control','private, max-age=86400');h.set('Content-Type',file.endsWith('.wasm')?'application/wasm':'text/javascript; charset=utf-8');return new Response(upstream.body,{status:upstream.status,headers:h});}catch{return respond('Runtime download failed',502);}
 }
 if(path.startsWith('/models-fidelity/')){
  if(!['GET','HEAD'].includes(request.method))return respond('Method not allowed',405);
  const p=path.slice('/models-fidelity/'.length);
  if(!/^onnx\/english_2026-04\/(?:mimi_encoder|text_conditioner|flow_lm_flow|mimi_decoder|flow_lm_main)\.onnx$/.test(p))return respond('Invalid fidelity model path',400);
  const h=new Headers();if(request.headers.has('Range'))h.set('Range',request.headers.get('Range'));
  try{const upstream=await fetch('https://huggingface.co/KevinAHM/pocket-tts-onnx/resolve/58a6d00/'+p,{method:request.method,headers:h,redirect:'follow'});const out=new Headers(upstream.headers);for(const k of ['set-cookie','access-control-allow-origin','access-control-allow-credentials'])out.delete(k);for(const [k,v] of Object.entries(headers))out.set(k,v);out.set('Cache-Control','private, max-age=86400');return new Response(upstream.body,{status:upstream.status,headers:out});}catch{return respond('Fidelity model download failed',502);}
 }
 if(path.startsWith('/models/')){
  if(!['GET','HEAD'].includes(request.method))return respond('Method not allowed',405);
  const p=path.slice(8);if(!p||!/^[-a-zA-Z0-9_./]+$/.test(p)||p.split('/').includes('..'))return respond('Invalid model path',400);
  const h=new Headers();if(request.headers.has('Range'))h.set('Range',request.headers.get('Range'));
  try{const upstream=await fetch('https://huggingface.co/spaces/KevinAHM/pocket-tts-web/resolve/main/'+p,{method:request.method,headers:h,redirect:'follow'});const out=new Headers(upstream.headers);for(const k of ['set-cookie','access-control-allow-origin','access-control-allow-credentials'])out.delete(k);for(const [k,v] of Object.entries(headers))out.set(k,v);out.set('Cache-Control','private, max-age=86400');return new Response(upstream.body,{status:upstream.status,headers:out});}catch{return respond('Model download failed',502)}
 }
 if(path==='/sentencepiece.js'&&['GET','HEAD'].includes(request.method)){
  const parts=await Promise.all([0,1].map(i=>env.ASSETS.fetch(new Request(new URL('/sentencepiece-part-'+i+'.bin',url),{method:request.method}))));
  if(parts.some(p=>!p.ok))return respond('Tokenizer unavailable',502);
  const content=request.method==='HEAD'?null:new Blob(await Promise.all(parts.map(p=>p.arrayBuffer())),{type:'text/javascript'});
  return respond(content,200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'private, max-age=86400'});
 }
 if(!['GET','HEAD'].includes(request.method))return respond('Method not allowed',405);
 const override=assetOverrides[path==='/'?'/index.html':path];
 if(override)return respond(request.method==='HEAD'?null:override,200,{'Content-Type':path==='/'||path.endsWith('.html')?'text/html; charset=utf-8':'text/javascript; charset=utf-8'});
 const asset=await env.ASSETS.fetch(path==='/'?new Request(new URL('/index.html',url),request):request);const out=new Headers(asset.headers);for(const [key,value] of Object.entries(headers))out.set(key,value);return new Response(asset.body,{status:asset.status,headers:out});
}};
