import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const context=vm.createContext({});
vm.runInContext(await readFile(new URL("../voice-capture.js",import.meta.url),"utf8"),context);
const cases=[
  [
    "Alfred, read my notes",
    {
      "protectedPlayback": true
    },
    "submit",
    "Alfred, read my notes"
  ],
  [
    "wait, make a note: charge the Batphone",
    {
      "protectedPlayback": true
    },
    "submit",
    "make a note: charge the Batphone"
  ],
  [
    "Actually, tell me the time",
    {
      "protectedPlayback": true
    },
    "submit",
    "tell me the time"
  ],
  [
    "yes",
    {
      "protectedPlayback": true
    },
    "ignore"
  ],
  [
    "someone is talking",
    {
      "protectedPlayback": true
    },
    "ignore"
  ],
  [
    "Alfred, read my notes",
    {
      "protectedPlayback": true,
      "spoken": [
        "You can say Alfred, read my notes to retrieve them."
      ]
    },
    "ignore"
  ],
  [
    "hold on Alfred",
    {
      "protectedPlayback": true
    },
    "pause"
  ],
  [
    "continue Alfred",
    {
      "holding": true
    },
    "resume"
  ],
  [
    "Alfred, read my notes",
    {
      "holding": true
    },
    "submit",
    "Alfred, read my notes"
  ],
  [
    "read my notes",
    {
      "holding": true
    },
    "ignore"
  ],
  [
    "read my notes",
    {},
    "submit",
    "read my notes"
  ],
  [
    "Alfred, okay",
    {
      "protectedPlayback": true
    },
    "ignore"
  ],
  [
    "",
    {
      "protectedPlayback": true
    },
    "ignore"
  ],
  [
    "123",
    {},
    "submit",
    "123"
  ]
];
for(const [input,options,action,expectedText] of cases)test("barge-in: "+JSON.stringify(input)+" "+JSON.stringify(options),()=>{const actual=context.classifyAlfredTurn(input,options);assert.equal(actual.action,action);if(expectedText!==undefined)assert.equal(actual.text,expectedText);});
