// Local PCM preparation and benchmark scoring. No network or provider APIs.
// Windowed sinc low-pass before decimation. Cache only filter coefficients,
// never microphone samples. Fractional phases avoid jitter at 44.1 kHz.
let bank;
function lowpass(rate){
 if(bank?.rate===rate)return bank;
 const radius=Math.ceil(rate/1500),cutoff=2*7000/rate;
 const taps=Array.from({length:rate===48000?1:161},(_,phase)=>{
  const row=new Float64Array(2*radius+1);
  let total=0;
  for(let j=-radius;j<=radius;j++){
   const x=j-phase/160;
   if(Math.abs(x)>=radius)continue;
   const window=.5+.5*Math.cos(Math.PI*x/radius);
   const value=window*(x===0?cutoff:Math.sin(Math.PI*x*cutoff)/(Math.PI*x));
   row[j+radius]=value;total+=value;
  }
  for(let i=0;i<row.length;i++)row[i]/=total;
  // Match the existing three-sample average in the speech band.
  if(rate===48000)return row.map((x,i)=>(x+(row[i-1]||0)+(row[i+1]||0))/3);
  return row;
 });
 return bank={rate,radius,taps};
}
// Preserve the existing signal path on clean speech. Third differences
// isolate strong high-frequency interference without estimating pitch.
function interference(samples,rate){
 let power=0,high=0;
 for(let i=3;i<samples.length;i+=5){
  const d=samples[i]-3*samples[i-1]+3*samples[i-2]-samples[i-3];
  high+=d*d;power+=samples[i]*samples[i];
 }
 return power>1e-7&&high>power*(2*Math.sin(Math.PI*6000/rate))**6;
}
export function to16k(samples,rate){
 if(!(samples instanceof Float32Array)||!Number.isFinite(rate)||rate<16000||rate>192000)throw Error("Unsupported microphone audio");
 const n=Math.floor(samples.length*16000/rate),out=new Float32Array(n);
 if(rate>=32000&&samples.length>=256&&interference(samples,rate)){
  const {radius,taps}=lowpass(rate);
  for(let i=0;i<n;i++){
   const at=i*rate/16000+(rate/16000-1)/2,base=Math.floor(at);
   const row=taps[Math.round((at-base)*160)];
   let sum=0;
   for(let k=0;k<row.length;k++){
    const x=samples[Math.max(0,Math.min(samples.length-1,base+k-radius))];
    if(Number.isFinite(x))sum+=row[k]*x;
   }
   out[i]=Math.max(-1,Math.min(1,sum));
  }
  return out;
 }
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
