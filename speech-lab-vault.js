// IndexedDB is private to this browser origin. No network or implicit saving.
import {validateExample,MAX_SAMPLES} from "./speech-lab-core.js";
const DB="alfred-private-speech-lab-v1";
function db(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore("examples",{keyPath:"id"});r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result);});}
async function action(mode,run){const d=await db();try{return await new Promise((resolve,reject)=>{let value;const tx=d.transaction("examples",mode);tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error("Storage canceled"));try{run(tx.objectStore("examples"),v=>value=v,tx);}catch(e){tx.abort();reject(e);}});}finally{d.close();}}
export const listSamples=()=>action("readonly",(s,done)=>{const r=s.getAll();r.onsuccess=()=>done(r.result);});
export const storeSample=e=>action("readwrite",(s,done,tx)=>{const v=validateExample(e);const r=s.count();r.onsuccess=()=>{if(r.result>=MAX_SAMPLES){tx.abort();return;}const q=s.add(v);q.onsuccess=()=>done(v.id);};});
export const removeSample=id=>action("readwrite",(s,done)=>{const r=s.delete(id);r.onsuccess=()=>done(true);});
export const clearSamples=()=>action("readwrite",(s,done)=>{const r=s.clear();r.onsuccess=()=>done(true);});
