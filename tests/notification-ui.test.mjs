import test from "node:test";
import assert from "node:assert/strict";
import {Script} from "node:vm";
import {pushAssets} from "../notifications.js";
test("notification setup and worker scripts parse; diagnostics and local test present",async()=>{const page=await pushAssets("/notifications","alfred").text();const code=page.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];assert.doesNotThrow(()=>new Script(code));assert.match(page,/LOCAL DISPLAY TEST/);assert.match(code,/window\.pushManager/);const worker=await pushAssets("/notification-sw.js","alfred").text();assert.doesNotThrow(()=>new Script(worker));assert.match(worker,/d\.notification\|\|d/);});

test("check-in switch loads registered device preferences without re-registration",async()=>{const page=await pushAssets("/notifications","alfred").text();assert.match(page,/id="checkins"/);assert.match(page,/api\("status",sub\.toJSON\(\)\)/);assert.match(page,/registered=d\.registered;checkinsEnabled=d\.checkinsEnabled!==false/);assert.doesNotMatch(page,/api\("checkins-status"/);assert.match(page,/checkins-off/);assert.match(page,/Calendar and report notifications remain enabled/);});
