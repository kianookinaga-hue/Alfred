/**
 * Alfred's bounded context coordinator. Each provider is a previously authorized,
 * read-only observation; this module never grants permissions, invokes actions,
 * stores private content, or treats retrieved text as instructions.
 * Required reads fail closed (avoid overwriting memory based on a failed read).
 * Optional reads time out independently and are explicitly marked unavailable.
 */
export async function collectCognitiveContext(providers,{defaultTimeoutMs=1800}={}){
  const entries=Object.entries(providers);
  const results=await Promise.all(entries.map(async ([name, provider])=>{
    const timeout=provider.timeoutMs??defaultTimeoutMs;
    let timer;
    try{
      const value=await Promise.race([
        Promise.resolve().then(provider.read),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Context deadline exceeded")),timeout);})
      ]);
      return {name,status:"available",value};
    }catch(error){
      if(provider.required)throw new Error("Required context unavailable: "+name,{cause:error});
      return {name,status:"unavailable",value:provider.fallback??null};
    }finally{clearTimeout(timer);}
  }));
  const values=Object.fromEntries(results.map(r=>[r.name,r.value]));
  const missing=results.filter(r=>r.status==="unavailable").map(r=>r.name);
  // Provider names are fixed by the application, not retrieved strings.
  const evidence=missing.length?"\nUnavailable context sources: "+missing.join(", ")+". Do not imply these were verified or invent their contents. Answer using available evidence; acknowledge missing information when material.":"";
  return {values,missing,evidence};
}
