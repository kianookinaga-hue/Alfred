// Acoustic diagnostics for a short, local, generated speech sample.
// Pitch estimates are not speaker verification or a naturalness score.
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const percentile=(a,q)=>{if(!a.length)return null;const i=(a.length-1)*q;return a[Math.floor(i)]*(1-i%1)+a[Math.ceil(i)]*(i%1);};
export const AUDITION_LINE='Of course, Kiano. I am right here.';
export const QUESTION_LINE='Well, Kiano, what do you think?';
export const AUDITION_SEED=20261220;
export function joinPCM(chunks,maxSamples=24_000*30){
  let n=0;
  for(const a of chunks){if(!(a instanceof Float32Array)||n+a.length>maxSamples)return null;n+=a.length;}
  if(!n)return null;
  const result=new Float32Array(n);let offset=0;
  for(const a of chunks){result.set(a,offset);offset+=a.length;}
  return result;
}
export function analyseProsody(pcm,rate=24000){
 if(!(pcm instanceof Float32Array)||!Number.isFinite(rate)||rate<8000||pcm.length<rate*.2)return null;
 const stride=Math.max(1,Math.round(rate/8000)),sr=rate/stride;
 const samples=new Float32Array(Math.floor(Math.min(pcm.length,rate*30)/stride));
 for(let i=0;i<samples.length;i++){let sum=0;for(let j=0;j<stride;j++){const v=pcm[i*stride+j];if(!Number.isFinite(v))return null;sum+=v;}samples[i]=sum/stride;}
 const size=Math.round(sr*.04),hop=Math.round(sr*.02),frames=[];
 for(let off=0;off+size<=samples.length;off+=hop){let energy=0,mean=0;for(let j=0;j<size;j++){const v=samples[off+j];energy+=v*v;mean+=v;}frames.push({off,rms:Math.sqrt(energy/size),mean:mean/size});}
 if(!frames.length)return null;
 const sorted=frames.map(f=>f.rms).sort((a,b)=>a-b),p90=percentile(sorted,.90);
 if(p90<1e-5)return null;
 const quietThreshold=Math.max(.0005,p90*.10),pitchThreshold=Math.max(.001,p90*.14);
 const pitches=[],active=[],corrEnergy=[];
 const minLag=Math.floor(sr/330),maxLag=Math.ceil(sr/60);
 let quiet=0;
 for(const frame of frames){
   if(frame.rms<quietThreshold){quiet++;continue;}active.push(frame.rms);
   if(frame.rms<pitchThreshold)continue;
   const cor=new Float64Array(maxLag+1);
   for(let lag=minLag;lag<=maxLag;lag++){
      let ab=0,aa=0,bb=0;
      for(let j=0;j<size-lag;j++){const a=samples[frame.off+j]-frame.mean,b=samples[frame.off+j+lag]-frame.mean;ab+=a*b;aa+=a*a;bb+=b*b;}
      cor[lag]=ab/Math.sqrt(aa*bb+1e-16);
   }
   let best=0;
   for(let lag=minLag+1;lag<maxLag;lag++)if(cor[lag]>=cor[lag-1]&&cor[lag]>cor[lag+1])best=Math.max(best,cor[lag]);
   if(best<.67)continue;
   // Prefer the shortest sufficiently periodic lag to reduce octave-down errors.
   for(let lag=minLag+1;lag<maxLag;lag++)if(cor[lag]>=Math.max(.67,best*.90)&&cor[lag]>=cor[lag-1]&&cor[lag]>cor[lag+1]){
      const a=cor[lag-1],b=cor[lag],c=cor[lag+1],den=a-2*b+c;
      const fractional=den?clamp(.5*(a-c)/den,-.5,.5):0;const hz=sr/(lag+fractional);
      if(hz>=60&&hz<=330){pitches.push(hz);corrEnergy.push(b);}break;
   }
 }
 pitches.sort((a,b)=>a-b);active.sort((a,b)=>a-b);
 const p10=percentile(pitches,.1),p50=percentile(pitches,.5),p90hz=percentile(pitches,.9);
 return {duration:pcm.length/rate,medianHz:pitches.length>=5?p50:null,pitchRangeST:pitches.length>=5?12*Math.log2(p90hz/p10):null,voicedFraction:pitches.length/frames.length,quietFraction:quiet/frames.length,energyRangeDB:active.length>=5?20*Math.log10(percentile(active,.9)/percentile(active,.1)):null};
}
