import test from "node:test";import assert from "node:assert/strict";import {readFile} from "node:fs/promises";import {ownerGate} from "../owner-access.js";
test("approved icon PNG dimensions, install manifest, and both entry pages agree",async()=>{
 const manifest=JSON.parse(await readFile(new URL("../manifest.webmanifest",import.meta.url),"utf8"));
 assert.equal(manifest.name,"Alfred");assert.equal(manifest.start_url,"/");assert.equal(manifest.display,"standalone");
 const expected=[["alfred-touch-v1.png",180],["alfred-icon-192-v1.png",192],["alfred-icon-512-v1.png",512]];
 for(const [name,size] of expected){const b=await readFile(new URL("../"+name,import.meta.url));assert.equal(b.subarray(0,8).toString("hex"),"89504e470d0a1a0a");assert.equal(b.readUInt32BE(16),size);assert.equal(b.readUInt32BE(20),size);assert.ok(b.length>10000);}
 for(const icon of manifest.icons)assert.equal(icon.src,"/alfred-icon-"+icon.sizes.split("x")[0]+"-v1.png");
 const url=new URL("https://test.invalid/unlock");const login=await ownerGate(new Request(url),{},url);const html=await login.text();
 const index=await readFile(new URL("../index.html",import.meta.url),"utf8");
 for(const s of [html,index]){assert.match(s,/rel="apple-touch-icon" sizes="180x180" href="\/alfred-touch-v1.png"/);assert.match(s,/rel="manifest" href="\/manifest.webmanifest"/);}
 assert.match(login.headers.get("Content-Security-Policy"),/manifest-src 'self'/);
});
