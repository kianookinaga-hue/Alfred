import {embedVoice} from "./voice-bootstrap.mjs";
import {writeFile} from "node:fs/promises";
import {readFile, mkdir, copyFile, rm} from "node:fs/promises";
import {resolve} from "node:path";
// The existing explicit browser-file list is the source of truth.
// Keep Worker code, local secrets, tests and dependencies out of the asset upload.
const rules=(await readFile(".assetsignore","utf8")).split(/\r?\n/);
const files=rules.filter(x=>x.startsWith("!/")).map(x=>x.slice(2));
if (!files.includes("index.html")) throw Error("Missing application entry point in .assetsignore");
for(const file of files) if(!/^[A-Za-z0-9_.-]+$/.test(file)) throw Error("Unsupported asset name: "+file);
await rm(".public",{recursive:true,force:true});
await mkdir(".public",{recursive:true});
for(const file of files) await copyFile(resolve(file),resolve(".public",file));
await writeFile(".public/index.html",await embedVoice(await readFile("index.html","utf8")));
console.log("Prepared "+files.length+" browser assets.");
