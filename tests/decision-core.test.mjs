import test from "node:test";
import assert from "node:assert/strict";
import { priorityIntent, prioritizeTasks, localDecision } from "../decision-core.js";
const now = new Date("2026-12-16T03:00:00Z"); // Dec 15 in Honolulu.
const task = (title,date="",time="",done=false) => ({kind:"task",title,date,time,done});
test("recognizes task planning but does not intercept ordinary conversation", () => {
  assert.equal(priorityIntent("Hey Alfred, prioritize my tasks!"),true);
  assert.equal(priorityIntent("What are my priorities?"),true);
  assert.equal(priorityIntent("What should I do about my relationship?"),false);
  assert.equal(priorityIntent("Delete my tasks"),false);
});
test("ranks by confirmed deadlines in Honolulu, excludes completed tasks and appointments", () => {
  const rows=[task("Unscheduled"),task("Tomorrow","2026-12-16"),task("Today later","2026-12-15","12:00"),task("Overdue","2026-12-14"),task("Today earlier","2026-12-15","09:00"),task("Done","2026-12-01","",true),{...task("Appointment","2026-12-15"),kind:"event"}];
  const ranked=prioritizeTasks(rows,now);
  assert.deepEqual(ranked.map(x=>x.title),["Overdue","Today earlier","Today later","Tomorrow","Unscheduled"]);
  assert.deepEqual(ranked.map(x=>x.reason),["overdue","due today","due today","due 2026-12-16","no due date"]);
});
test("invalid dates are unscheduled and same-deadline ordering is stable", () => {
  assert.deepEqual(prioritizeTasks([task("Invalid","2026-02-30"),task("First","2026-12-15"),task("Second","2026-12-15")],now).map(x=>x.title),["First","Second","Invalid"]);
});
test("local reasoning requires no model or external call", async () => {
  const env={MEMORY:{get:async(key,type)=>{assert.equal(key,"alfred-organizer-v1");assert.equal(type,"json");return [task("Finish report","2026-12-15")];}}};
  assert.match(await localDecision("Prioritize my tasks",env,now),/Finish report \(due today\)/);
  assert.equal(await localDecision("Hello",{},now),null);
});
test("empty organizer and read failure are distinguished", async () => {
  assert.match(await localDecision("What are my priorities",{MEMORY:{get:async()=>null}},now),/no saved unfinished tasks/);
  assert.match(await localDecision("What are my priorities",{MEMORY:{get:async()=>{throw Error("offline")}}},now),/could not read/);
  assert.match(await localDecision("What are my priorities",{MEMORY:{get:async()=>({})}},now),/could not read/);
});
