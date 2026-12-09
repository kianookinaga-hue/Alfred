import test from "node:test";
import assert from "node:assert/strict";
import {spokenAnswer} from "../spoken-answer.js";
test("spoken answers omit references while the original written answer retains them",()=>{
 const answer="Rain is expected tonight [1].\nSources: National Weather Service. Retrieved 2026-12-09T03:00:00Z.";
 assert.equal(spokenAnswer(answer),"Rain is expected tonight.");
 assert.match(answer,/National Weather Service/);
});
test("markdown citations, URLs, numbered references and footers are silent",()=>{
 assert.equal(spokenAnswer("The forecast is [available](https://example.com/forecast) [1, 2].\n## References\n- https://example.com"),"The forecast is available.");
 assert.equal(spokenAnswer("**Sources**:\nExample"),"");
 assert.equal(spokenAnswer("Sources: Example website."),"");
 assert.equal(spokenAnswer("The weather is clear. Sources: Example website."),"The weather is clear.");
});
test("normal spoken facts and numbers remain unchanged",()=>{
 assert.equal(spokenAnswer("It's 72 degrees, sir. Your appointment is at 3:30 PM."),"It's 72 degrees, sir. Your appointment is at 3:30 PM.");
});
