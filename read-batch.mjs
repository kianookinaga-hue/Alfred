// Native Workers KV multi-get on read-only snapshots. Each key still counts as
// a KV read. Never cache across turns, users, authorization epochs or writes.
const nativeBulk=memory=>typeof memory?.getWithMetadata==="function"&&typeof memory?.get==="function";
const one=async(memory,key)=>{try{return {ok:true,value:await memory.get(key,"json")};}catch(error){return {ok:false,value:null,error};}};
export async function readJsonBatch(memory,keys){
 const unique=[...new Set(keys)];
 if(unique.length>1&&unique.length<=100&&nativeBulk(memory)){
  try{
   const result=await memory.get(unique,"json");
   if(result instanceof Map){
    const pairs=await Promise.all(unique.map(async k=>[k,result.has(k)?{ok:true,value:result.get(k)}:await one(memory,k)]));
    return new Map(pairs);
   }
  }catch{} // Fall back per key; malformed values must not hide healthy keys.
 }
 return new Map(await Promise.all(unique.map(async k=>[k,await one(memory,k)])));
}
// One ephemeral scope per conversation context preparation. Simultaneous
// independent modules retain their existing error semantics and use one batch.
export function jsonReadScope(memory){
 const pending=new Map(),issued=new Map();let scheduled=false;
 async function flush(){
  scheduled=false;const batch=[...pending];pending.clear();
  const values=await readJsonBatch(memory,batch.map(([k])=>k));
  for(const [k,entry] of batch){const result=values.get(k);if(result?.ok)entry.resolve(result.value);else entry.reject(result?.error||Error("KV read unavailable"));}
 }
 return {get(key,type){
  if(typeof key!=="string"||type!=="json")return memory.get(key,type);
  if(issued.has(key))return issued.get(key);
  const p=new Promise((resolve,reject)=>pending.set(key,{resolve,reject}));issued.set(key,p);
  if(!scheduled){scheduled=true;queueMicrotask(()=>void flush());}
  return p;
 }};
}
