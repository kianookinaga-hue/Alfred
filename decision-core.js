// Alfred-owned, read-only reasoning over confirmed organizer data.
export function priorityIntent(message) {
  const q = String(message ?? "").trim().toLowerCase().replace(/^(?:hey )?alfred[,! ]+/, "").replace(/[.!?]+$/, "").trim();
  return /^(?:what are my (?:task )?priorities|(?:please )?prioriti[sz]e my tasks|what should i (?:do|work on) (?:first|next) (?:on|from) my (?:task list|tasks|to-do list)|which of my tasks should i do first)$/.test(q);
}

let dateFormatter;
function honoluluDate(now) {
  dateFormatter??=new Intl.DateTimeFormat("en-CA", {timeZone:"Pacific/Honolulu",year:"numeric",month:"2-digit",day:"2-digit"});
  const parts = dateFormatter.formatToParts(now);
  const part = type => parts.find(p => p.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value ? value : "";
}

export function prioritizeTasks(rows, now = new Date()) {
  if (!Array.isArray(rows)) throw new TypeError("Invalid organizer data");
  const today = honoluluDate(now);
  return rows.flatMap((entry, index) => {
    if (entry?.kind !== "task" || entry.done !== false || typeof entry.title !== "string" || !entry.title.trim()) return [];
    const date = validDate(entry.date);
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(entry.time ?? "") ? entry.time : "";
    const reason = !date ? "no due date" : date < today ? "overdue" : date === today ? "due today" : "due " + date;
    return [{title:entry.title.trim().replace(/\s+/g," ").slice(0,200),date,time,reason,index}];
  }).sort((a,b) => Number(!a.date)-Number(!b.date) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || (a.time < b.time ? -1 : a.time > b.time ? 1 : 0) || a.index-b.index);
}

export async function localDecision(message, env, now = new Date()) {
  if (!priorityIntent(message)) return null;
  try {
    const rows = await env.MEMORY.get("alfred-organizer-v1", "json");
    const tasks = prioritizeTasks(rows ?? [], now);
    if (!tasks.length) return "Your organizer has no saved unfinished tasks. I cannot infer priorities that you have not recorded.";
    const ranked = tasks.slice(0,3).map((task,i) => `${i+1}. ${task.title} (${task.reason}).`).join(" ");
    return `Based on your saved task deadlines, I suggest this order: ${ranked} You can override the order if another task matters more.`;
  } catch {
    return "I could not read your organizer. I cannot reliably rank your saved tasks right now.";
  }
}
