import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { localDecision } from "../decision-core.js";
import { extendedDecision } from "../executive-core.js";

const SYSTEM="You are Alfred, a composed British personal assistant and technical adviser. Be accurate, supportive and independent. Respect autonomy and real-world relationships. Never claim to be conscious or to have executed an action without confirmation. Do not invent live information or access to sensors. You are operating offline without tools; distinguish fact from uncertainty. Do not assist harm or privacy invasion.";

export async function localModelReply(model,messages,fetcher=fetch) {
  if(typeof model!=="string"||!/^[a-zA-Z0-9_.:/-]{1,100}$/.test(model)||/cloud/i.test(model)) throw Error("Choose an installed local model");
  const response=await fetcher("http://127.0.0.1:11434/api/chat",{
    method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({model,messages,stream:false,options:{num_predict:500}}),
    signal:AbortSignal.timeout(120000)
  });
  if(!response.ok) throw Error("Local model unavailable");
  const data=await response.json();
  if(data.done!==true||typeof data.message?.content!=="string"||!data.message.content.trim()) throw Error("Incomplete local response");
  return data.message.content.trim();
}

export async function fileMemory(path) {
  let data={};
  try {data=JSON.parse(await readFile(path,"utf8"));}
  catch(error){if(error.code!=="ENOENT")throw error;}
  if(!data||typeof data!=="object"||Array.isArray(data))throw Error("Invalid local memory");
  const persist=async next=>{
    await mkdir(dirname(path),{recursive:true,mode:0o700});
    const temporary=path+"."+randomUUID()+".tmp";
    await writeFile(temporary,JSON.stringify(next),{mode:0o600,flag:"wx"});
    await rename(temporary,path);
    data=next;
  };
  return {
    async get(key,type){const value=Object.hasOwn(data,key)?data[key]:null;return type==="json"&&value!==null?JSON.parse(value):value;},
    async put(key,value){await persist({...data,[key]:value});},
    async delete(key){const next={...data};delete next[key];await persist(next);},
    async list({prefix,limit=50}){const keys=Object.keys(data).filter(k=>k.startsWith(prefix)).sort();return {keys:keys.slice(0,limit).map(name=>({name})),list_complete:keys.length<=limit};}
  };
}

async function main(){
  const args=process.argv.slice(2);
  const memory=await fileMemory(join(homedir(),".alfred-local","memory.json"));
  if(args.length){
    if(args.length!==2||args[0]!=="--import-organizer")throw Error("Usage: node scripts/alfred-local.mjs [--import-organizer organizer.json]");
    const rows=JSON.parse(await readFile(args[1],"utf8"));
    if(!Array.isArray(rows)||rows.length>500)throw Error("Expected an organizer JSON array with at most 500 entries");
    await memory.put("alfred-organizer-v1",JSON.stringify(rows));
    console.log("Imported organizer into the separate local store.");
  }
  const env={MEMORY:memory};
  const history=[];
  const rl=createInterface({input:process.stdin,output:process.stdout});
  console.log("Alfred local text console. Separate local memory; no cloud synchronization. Type /exit to leave.");
  try{
    while(true){
      const question=(await rl.question("You: ")).trim();
      if(question==="/exit")break;
      if(!question||question.length>2000)continue;
      let reply=(await extendedDecision(question,env))??(await localDecision(question,env));
      if(reply===null){
        try {
          reply=await localModelReply(process.env.ALFRED_LOCAL_MODEL,[{role:"system",content:SYSTEM},...history.slice(-12),{role:"user",content:question}]);
          history.push({role:"user",content:question},{role:"assistant",content:reply});
          if(history.length>12)history.splice(0,history.length-12);
        }catch{reply="My local language model is unavailable. Start Ollama with cloud features disabled and configure an installed local model. My saved-fact and planning commands still work.";}
      }
      console.log("Alfred: "+reply);
    }
  }finally{rl.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error("Alfred local console could not start.");process.exitCode=1;});
