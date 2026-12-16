import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const context=vm.createContext({});
vm.runInContext(await readFile(new URL("../voice-capture.js",import.meta.url),"utf8"),context);
const cases=[
  [
    "Alfred, focus mode",
    {},
    "focus-on"
  ],
  [
    "Hey Alfred, enter focus mode",
    {},
    "focus-on"
  ],
  [
    "Alfred, normal conversation",
    {
      "focused": true
    },
    "focus-off"
  ],
  [
    "focus mode",
    {},
    "pass"
  ],
  [
    "read my notes",
    {
      "focused": true
    },
    "ignore"
  ],
  [
    "Alfred, read my notes",
    {
      "focused": true
    },
    "pass"
  ],
  [
    "Alfred",
    {
      "focused": true
    },
    "ignore"
  ],
  [
    "Alfred, stop",
    {
      "focused": true
    },
    "pass"
  ],
  [
    "I told Alfred to read my notes",
    {
      "focused": true
    },
    "ignore"
  ],
  [
    "read my notes",
    {},
    "pass"
  ],
  [
    "Alfred, normal conversation",
    {
      "focused": true,
      "spoken": [
        "Say Alfred, normal conversation to exit."
      ]
    },
    "ignore"
  ],
  [
    "Alfred, read my notes",
    {
      "focused": true,
      "spoken": [
        "Alfred, read my notes"
      ]
    },
    "ignore"
  ],
  [
    "Alfredian read my notes",
    {
      "focused": true
    },
    "ignore"
  ],
  [
    "",
    {},
    "ignore"
  ]
];
for(const [input,options,expected] of cases)test("focus gate: "+JSON.stringify(input)+" "+JSON.stringify(options),()=>assert.equal(context.classifyAlfredFocus(input,options).action,expected));
