// Create an authenticated preview Worker bundle without replacing its existing private binary assets.
import {readFileSync} from 'node:fs';
const base=new URL('./',import.meta.url);
const files=['index.html','preview-app.mjs','inference-worker.js','pocket-voice-core.js','prosody-lab.mjs'];
const source=readFileSync(new URL('worker.mjs',base),'utf8');
const overrides=Object.fromEntries(files.map(file=>['/'+file,readFileSync(new URL('public/'+file,base),'utf8')]));
if(!source.includes('const assetOverrides={};'))throw Error('Preview Worker template mismatch');
process.stdout.write(source.replace('const assetOverrides={};',()=>`const assetOverrides=${JSON.stringify(overrides)};`));
