// Codewords are never stored in plaintext. The shared incident object stores a salted verifier.
const encoder=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const decode=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16));
export const validWord=s=>typeof s==="string"&&s.length>=5&&s.length<=128&&s.trim()===s&&encoder.encode(s).length<=512;
async function derive(word,salt){
 const key=await crypto.subtle.importKey("raw",encoder.encode(word),"PBKDF2",false,["deriveBits"]);
 return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:decode(salt),iterations:100000},key,256));
}
export async function makeVerifier(word){
 const salt=hex(crypto.getRandomValues(new Uint8Array(32)));
 return {salt,hash:await derive(word,salt),version:hex(crypto.getRandomValues(new Uint8Array(16)))};
}
export async function verifyWord(word,record){
 if(!validWord(word)||!record)return false;
 const actual=await derive(word,record.salt);
 let diff=0;for(let i=0;i<64;i++)diff|=actual.charCodeAt(i)^record.hash.charCodeAt(i);
 return diff===0;
}
export function wordField(required=true){
 return '<label for="codeword">Secret codeword / passphrase</label><input id="codeword" name="codeword" type="password" autocomplete="off" maxlength="128" '+(required?'required':'')+'>';
}
export async function readBoundedForm(request){
 if(request.headers.get("Content-Type")?.split(";")[0]!=="application/x-www-form-urlencoded")return null;
 const reader=request.body?.getReader();if(!reader)return null;
 const parts=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return null;}parts.push(value);}}
 finally{reader.releaseLock();}
 return new URLSearchParams(await new Blob(parts).text());
}
export function setupPage(enabled,message="",status=200){
 const body='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Codeword verification</title><style>html{color-scheme:dark}body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#050505;color:#ddd;font:15px system-ui}main{box-sizing:border-box;width:min(440px,94vw);border:1px solid #8b3039;background:#101010;padding:24px}h1{font:700 23px monospace;letter-spacing:2px;color:#ef858c}label,input,button{display:block;width:100%;box-sizing:border-box;margin:10px 0}input,button{padding:13px;background:#181818;border:1px solid #555;color:#eee;font:inherit}button{background:#321015;border-color:#a64149;font-weight:bold}p{line-height:1.6}a{color:#ddd}</style><main><h1>CODEWORD // AUTHORIZATION</h1><p>'+ (enabled?'Change your existing shared codeword.':'Create a private codeword for both applications.') +'</p><p>A codeword can be 5 to 128 characters. A longer private passphrase is safer. Your existing access credential is still required. Keep a recovery copy in your password manager. This is a second knowledge check, not biometric authentication.</p>'+(message?'<p role="alert">'+message+'</p>':'')+'<form method="post" action="/codeword/setup"><label for="key">Current Alfred access key</label><input id="key" name="key" type="password" required maxlength="512" autocomplete="off">'+(enabled?'<label for="old">Current codeword</label><input id="old" name="old" type="password" required maxlength="128" autocomplete="off">':'')+'<label for="next">New codeword</label><input id="next" name="next" type="password" minlength="5" maxlength="128" required autocomplete="new-password"><label for="confirm">Confirm new codeword</label><input id="confirm" name="confirm" type="password" minlength="5" maxlength="128" required autocomplete="new-password"><p>Saving invalidates previous sessions. Sign in again on both devices. If you forget the codeword, administrator recovery is required.</p><button type="submit">SAVE PRIVATE CODEWORD</button></form><a href="/">Cancel</a></main></html>';
 return new Response(body,{status,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"private, no-store","X-Robots-Tag":"noindex,nofollow,noarchive","X-Frame-Options":"DENY","Referrer-Policy":"same-origin","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}});
}
