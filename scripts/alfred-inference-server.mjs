import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { localModelReply } from "./alfred-local.mjs";

export function inferenceServer({token,model,infer=localModelReply}) {
  if(typeof token!=="string"||token.length<32||typeof model!=="string"||!/^[a-zA-Z0-9_.:/-]{1,100}$/.test(model)||/cloud/i.test(model))throw Error("Set a strong token and an installed local model");
  const expected=Buffer.from("Bearer "+token);
  let busy=false;
  return createServer(async(req,res)=>{
    const send=(status,body)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(body));};
    const auth=Buffer.from(req.headers.authorization||"");
    if(auth.length!==expected.length||!timingSafeEqual(auth,expected))return send(401,{error:"Unauthorized"});
    if(req.url!=="/api/chat"||req.method!=="POST")return send(404,{error:"Not found"});
    if(busy)return send(429,{error:"Inference busy"});
    busy=true;
    try{
      let bytes=0;const chunks=[];
      for await(const chunk of req){bytes+=chunk.length;if(bytes>120000){send(413,{error:"Request too large"});return;}chunks.push(chunk);}
      let body;try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{return send(400,{error:"Invalid JSON"});}
      if(!body||body.model!==model||body.stream!==false||!Array.isArray(body.messages)||body.messages.length>64||!body.messages.length||!body.messages.every(m=>m&&["system","user","assistant"].includes(m.role)&&typeof m.content==="string")||body.messages.at(-1).role!=="user")return send(400,{error:"Invalid inference request"});
      const content=await infer(model,body.messages);
      if(typeof content!=="string"||!content.trim()||content.length>30000)throw Error("Invalid response");
      send(200,{done:true,message:{role:"assistant",content}});
    }catch{if(!res.headersSent)send(503,{error:"Local model unavailable"});}
    finally{busy=false;}
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{const server=inferenceServer({token:process.env.ALFRED_INFERENCE_TOKEN,model:process.env.ALFRED_LOCAL_MODEL});server.listen(8788,"127.0.0.1",()=>console.log("Alfred inference gateway listening on loopback port 8788."));}catch{console.error("Configure a strong inference token and local model before starting.");process.exitCode=1;}
}
