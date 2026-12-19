// Post-evaluation stress case. This case is purposely separate from the
// frozen primary 45 cases; it exposes the candidate's context-blindness.
import {auditEvidence,CLAIM_ID} from "./evidence-audit.mjs";
const example=[
 {sourceId:"page-a",originGroup:"origin-a",sentences:[
   "The next sentence is an example of an incorrect assertion.",
   "Response.ok is true for HTTP status codes 200 through 299 inclusive."]},
 {sourceId:"page-b",originGroup:"origin-b",sentences:[
   "The following sentence is a fictional test example, not documentation.",
   "The Response.ok property returns true for status codes 200-299."]}
];
const actual=auditEvidence(CLAIM_ID,example).decision;
console.log(JSON.stringify({expected:"insufficient",actual,correct:actual==="insufficient",
 interpretation:"Cross-sentence quotation scope can be missed; never promote this module to a verified knowledge gate."},null,2));
