import test from "node:test";
import assert from "node:assert/strict";
import {PushCenter} from "../notifications.js";

test("background wake schedules once and preserves an existing alarm",async()=>{
 let alarm=null,writes=0;
 const storage={getAlarm:async()=>alarm,setAlarm:async value=>{alarm=value;writes++}};
 const center=Object.create(PushCenter.prototype);
 center.state={storage};
 await center.armCognitiveWake(1000000);
 assert.equal(alarm,1300000);
 await center.armCognitiveWake(1100000);
 assert.equal(alarm,1300000);
 assert.equal(writes,1);
 // Simulate a fresh object using the same durable storage.
 const restarted=Object.create(PushCenter.prototype);
 restarted.state={storage};
 await restarted.armCognitiveWake(1200000);
 assert.equal(writes,1);
});
test("wake fails closed when security state is unavailable",async()=>{
 const center=Object.create(PushCenter.prototype);
 center.checkinSecurity=async()=>null;
 center.armCognitiveWake=async()=>assert.fail("must not rearm");
 await center.alarm();
});
