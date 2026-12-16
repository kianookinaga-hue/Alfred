// Local PCM preparation and benchmark scoring. No network or provider APIs.
export function to16k(samples,rate){
 if(!(samples instanceof Float32Array)||!Number.isFinite(rate)||rate<16000||rate>192000)throw Error("Unsupported microphone audio");
 const n=Math.floor(samples.length*16000/rate),out=new Float32Array(n);
 for(let i=0;i<n;i++){const a=Math.floor(i*rate/16000),b=Math.min(samples.length,Math.floor((i+1)*rate/16000));let sum=0;for(let j=a;j<b;j++)sum+=Number.isFinite(samples[j])?samples[j]:0;out[i]=Math.max(-1,Math.min(1,sum/Math.max(1,b-a)));}
 return out;
}
export function wordError(expected,actual){
 const words=x=>String(x).toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)||[];
 const a=words(expected),b=words(actual);if(!a.length)return null;
 let p=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){let q=[i];for(let j=1;j<=b.length;j++)q[j]=Math.min(p[j]+1,q[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));p=q;}
 return p[b.length]/a.length;
}
export function hasSpeech(samples){if(!samples.length)return false;let e=0;for(const x of samples)e+=x*x;return Math.sqrt(e/samples.length)>=0.003;}
