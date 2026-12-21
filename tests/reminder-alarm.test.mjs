import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
test("workerd SQLite alarm fires without an open UI",async()=>{
 const source=await readFile(new URL("../reminders.js",import.meta.url),"utf8");
 const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"alarmtest",modules:true,compatibilityDate:"2025-01-01",durableObjects:{CENTER:{className:"Center",useSQLite:true}},script:source.replaceAll("export ","")+`
 export class Center {
  constructor(state){this.store=state.storage}
  async fetch(req){
   if(req.method==="POST")return new Response(await change(this.store,parseReminder("remind me in one second to test"),0));
   return Response.json({receipt:await this.store.get("receipt"),alarm:await this.store.getAlarm()});
  }
  async alarm(){
   await dispatch(this.store,Date.now(),async job=>{
    await this.store.put("receipt",job.title);
    return "accepted";
   });
  }
 }
 export default {fetch(req,env){return env.CENTER.get(env.CENTER.idFromName("owner")).fetch(req)}};
 `} ]}));
 try{
  const url="http://localhost/";
  assert.match(await (await mf.dispatchFetch(url,{method:"POST"})).text(),/Queued/);
  const read=async()=>await (await mf.dispatchFetch(url)).json();
  assert.ok((await read()).alarm);
  for(let i=0;i<40;i++){
   await new Promise(resolve=>setTimeout(resolve,125));
   const status=await read();
   if(status.receipt&&status.alarm===null){assert.equal(status.receipt,"test");return}
  }
  assert.fail("Alarm receipt missing");
 }finally{await mf.dispose()}
});
