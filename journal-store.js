import { equipmentRequest } from "./workspace-equipment.js";
export function validateJournalBatch(entries) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 10) return false;
  const ids = new Set();
  return entries.every(row => {
    if (!row || typeof row.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(row.id) || ids.has(row.id) ||
        typeof row.content !== "string" || !row.content.trim() || row.content.length > 8000 ||
        typeof row.created !== "string" || row.created.length > 40 || !Number.isFinite(Date.parse(row.created))) return false;
    ids.add(row.id); return true;
  });
}

const legacyKey = "alfred-personal-journal-v1";
const headers = { "Cache-Control": "no-store" };
const json = (data, status = 200) => Response.json(data, { status, headers });

export class JournalStore {
  constructor(ctx, env) {
    this.sql = ctx.storage.sql;
    this.storage = ctx.storage;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec("CREATE TABLE IF NOT EXISTS journal (seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, content TEXT NOT NULL, created TEXT NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS journal_metadata (name TEXT PRIMARY KEY)");
      if (this.sql.exec("SELECT name FROM journal_metadata WHERE name = 'imported'").toArray().length) return;

      const rows = await env.MEMORY.get(legacyKey, "json") ?? [];
      if (!Array.isArray(rows)) throw new Error("Existing journal data could not be read.");
      ctx.storage.transactionSync(() => {
        for (const row of rows) {
          this.sql.exec("INSERT OR IGNORE INTO journal (id, content, created) VALUES (?, ?, ?)", row.id, row.content, row.created);
        }
        this.sql.exec("INSERT INTO journal_metadata (name) VALUES ('imported')");
      });
    });
  }

  async fetch(request) {
    const body = await request.json();
    if (["equipment-list","equipment-save","equipment-remove"].includes(body.action)) {
      const { status = 200, ...data } = await equipmentRequest(this.storage, body);
      return json(data, status);
    }
    if (body.action === "journal-restore") {
      if (!validateJournalBatch(body.entries)) return json({ error: "Invalid journal restore batch." }, 400);
      const result = this.storage.transactionSync(() => {
        const current = this.sql.exec("SELECT id, content, created FROM journal").toArray();
        const byId = new Map(current.map(row => [row.id, row]));
        const additions = [];
        let skipped = 0;
        for (const row of body.entries) {
          const existing = byId.get(row.id);
          if (existing) {
            if (existing.content !== row.content || existing.created !== row.created) return { error: "Existing journal ID has different content. Nothing in this batch was changed.", status: 409 };
            skipped++;
          } else additions.push(row);
        }
        if (current.length + additions.length > 500) return { error: "Journal capacity exceeded. Nothing in this batch was changed.", status: 409 };
        for (const row of additions) this.sql.exec("INSERT INTO journal (id, content, created) VALUES (?, ?, ?)", row.id, row.content, row.created);
        return { inserted: additions.length, skipped };
      });
      const { status = 200, ...data } = result;
      return json(data, status);
    }
    if (body.action === "journal-export") {
      const entries = this.sql.exec("SELECT id, content, created FROM journal ORDER BY seq ASC").toArray();
      return json({ entries });
    }
    if (body.action === "journal-list") {
      const query = typeof body.query === "string" ? body.query.toLowerCase().slice(0, 200) : "";
      const rows = this.sql.exec("SELECT id, content, created FROM journal ORDER BY seq DESC").toArray();
      return json({ entries: rows.filter(row => !query || row.content.toLowerCase().includes(query)).slice(0, 50).reverse() });
    }

    if (body.action === "journal-add") {
      const content = typeof body.content === "string" && body.content.length <= 8000 ? body.content.trim() : "";
      const { count } = this.sql.exec("SELECT count(*) AS count FROM journal").one();
      if (!content || count >= 500) return json({ error: "Invalid entry or journal full" }, 400);
      const entry = { id: crypto.randomUUID(), content, created: new Date().toISOString() };
      this.sql.exec("INSERT INTO journal (id, content, created) VALUES (?, ?, ?)", entry.id, entry.content, entry.created);
      return json({ entry });
    }

    return json({ error: "Unsupported journal operation." }, 400);
  }
}
