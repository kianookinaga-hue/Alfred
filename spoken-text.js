// Shared speech-only preparation. The original answer and memory stay untouched.
(function(root) {
"use strict";
// Speech only. Never modify the stored or displayed research answer.
function spokenText(value) {
  if (typeof value !== "string") return "";
  // Code or exact technical strings may contain significant markup symbols.
  // Do not destructively normalize a response containing code delimiters.
  if (value.includes("`")) return value.trim();
  return value
    // A bibliography footer is display-only, including retrieval timestamps.
    .split(/(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*|__)?(?:sources?(?: used| consulted)?|references|citations|bibliography|further reading)(?:\*\*|__)?\s*(?::|\n|$)/i)[0]
    .replace(/\bSources(?: used| consulted)?:\s+[\s\S]*$/i,"")
    .replace(/\[([^\]\n]+)\]\(\s*https?:\/\/[^\s)]+\s*\)/gi,"$1")
    .replace(/https?:\/\/[^\s<>\])]+/gi,"")
    .replace(/\[(?:\d+(?:\s*[-,–]\s*\d+)*|(?:source|citation)\s+\d+)\]/gi,"")
    .replace(/\(\s*(?:source|citation)\s*:?\s*\d+(?:\s*[,–-]\s*\d+)*\s*\)/gi,"")
    .replace(/【[^】\n]*】/g,"")
    .replace(/(?:^|\n)\s*(?:Cached retrieval|Retrieved|Accessed)\s+\d{4}-\d{2}-\d{2}T[^\n]*/gi,"")
    // Drop only presentation delimiters; keep the actual content and numbers.
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+([^\n]+)$/gm,(_,line)=>/[.!?:;]$/.test(line.trim())?line:line+":")
    .replace(/^[ \t]*[-*+][ \t]+([^\n]+)$/gm,(_,line)=>/[.!?:;]$/.test(line.trim())?line:line+".")
    .replace(/^[ \t]*>[ \t]?/gm,"")
    .replace(/(?<![\w*_])(\*\*|__)(?=\S)([^\n]+?)\1(?![\w*_])/g,"$2")
    .replace(/(?<![\w*])\*(?=\S)([^*\n]+?)\*(?![\w*])/g,"$1")
    .replace(/(?<![\w_])_(?=\S)([^_\n]+?)_(?![\w_])/g,"$1")
    // Explicit performance directions are not words to speak. Keep actual
    // questions, ordinary punctuation, and technical/code strings intact.
    .replace(/\[\s*(?:laughs?|chuckles?|sighs?|gasps?|whispers?|excitedly|angrily|sadly|dramatically)\s*\]|\(\s*(?:laughs?|chuckles?|sighs?|gasps?|whispers?|excitedly|angrily|sadly|dramatically)\s*\)/gi," ")
    .replace(/[!?]{2,}(?=\s|$)/g,marks=>marks.includes("?")?"?":".")
    .replace(/[ \t]+([,.;!?])/g,"$1")
    .replace(/[ \t]{2,}/g," ")
    .trim();
}


root.AlfredSpokenText=spokenText;
})(globalThis);
