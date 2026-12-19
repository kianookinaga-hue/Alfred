// Speech only. Never modify the stored or displayed research answer.
export function spokenAnswer(value) {
  if (typeof value !== "string") return "";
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
    .replace(/(?:^|\n)\s*#{1,6}\s+/g,"\n")
    .replace(/(?:^|\n)\s*[-*•]\s+/g,"\n")
    .replace(/\*\*([^*\n]+)\*\*/g,"$1")
    .replace(/__([^_\n]+)__/g,"$1")
    .replace(/[ \t]+([,.;!?])/g,"$1")
    .replace(/[ \t]{2,}/g," ")
    .trim();
}
