// Isolated local training worker; no audio, weights, or metrics leave the device.
import {HEARING_MODEL} from "./hearing-model-v1.js";
import {fitPersonalHead} from "./speech-lab-core.js";
self.onmessage=({data})=>{try{if(data?.type!=="train")return;self.postMessage({type:"result",result:fitPersonalHead(HEARING_MODEL,data.examples)});}catch(e){self.postMessage({type:"error",message:String(e.message||e)});}};
