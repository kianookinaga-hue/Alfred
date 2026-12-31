import {build} from "esbuild";
import {fileURLToPath} from "node:url";

export async function embedVoice(html){
 const marker="<!-- voice-bootstrap -->";
 if(html.split(marker).length!==2)throw Error("Expected one voice bootstrap slot");
 const result=await build({
  stdin:{resolveDir:fileURLToPath(new URL("../",import.meta.url)),contents:`
   export {createLocalRecognizer} from "./auditory-recognizer.mjs";
   export {to16k} from "./whisper-local.js";
   export {createDuplexEngine} from "./duplex-engine.mjs";
   export {createVoiceInitiative} from "./voice-initiative.mjs";`},
  bundle:true,write:false,format:"iife",globalName:"AlfredVoice",
  platform:"browser",target:"safari15",minify:true,legalComments:"inline"
 });
 const source=result.outputFiles[0].text;
 if(/<\/script/i.test(source))throw Error("Unsafe inline voice module");
 return html.replace(marker,()=>'<script id="voice-bootstrap">'+source+'</script>');
}
