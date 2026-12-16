import test from "node:test";
import assert from "node:assert/strict";
import {runConversation} from "../conversation-model.js";
const options={messages:[{role:"user",content:"Search the web for today's headlines"}],max_tokens:200,temperature:0.1};
test("failed public lookup gives a brief natural answer without diagnostics",async()=>{
 const result=await runConversation({},null,{...options,stream:false});
 assert.equal(result.response,"I couldn’t confirm that through my public research sources.");
 assert.equal(result.grounding,null);
});
test("streaming failed lookup preserves SSE and omits diagnostics",async()=>{
 const stream=await runConversation({},null,{...options,stream:true});
 const data=await new Response(stream).text();
 assert.equal(data,"data: "+JSON.stringify({response:"I couldn’t confirm that through my public research sources."})+"\n\ndata: [DONE]\n\n");
});
