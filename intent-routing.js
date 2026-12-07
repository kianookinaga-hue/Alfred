// Route only requests that plausibly need personal tools to the tool model.
export function needsPersonalTools(text) {
 const q=String(text||"");
 return /\b(?:batcomputer|calendar|schedule|appointments?|tasks?|to-do|todo|notes?|files?|organizer|diagnostics|duties|journal|remind(?:er)?s?|desktop|system (?:status|health)|equipment|maintenance)\b/i.test(q)
   || /^(?:(?:hey )?alfred[, ]+)?(?:please )?(?:remember|open|launch|save|record|log|mark|complete|delete|remove|add|create|set|check|review|show|list|read|find|search)\b/i.test(q);
}
