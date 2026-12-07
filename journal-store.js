const legacyKey = "alfred-personal-journal-v1";
const headers = { "Cache-Control": "no-store" };
const json = (data, status = 200) => Response.json(data, { status, headers });

export class JournalStore {
  constructor(ctx, env) {
    this.sql = ctx.storage.sql;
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
