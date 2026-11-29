// A test stand-in for Cloudflare D1 over node:sqlite, holding every
// services migration: prepare(), bind(), first(), all(), run(), batch().
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

const DIR = new URL("../migrations/", import.meta.url);

export function d1() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, DIR), "utf8"));
  const statement = (sql, params = []) => ({
    bind: (...p) => statement(sql, p),
    async first() { return db.prepare(sql).get(...params) ?? null; },
    async all() { return { results: db.prepare(sql).all(...params) }; },
    async run() {
      const r = db.prepare(sql).run(...params);
      return { meta: { changes: Number(r.changes) } };
    },
  });
  return {
    raw: db,
    prepare: (sql) => statement(sql),
    async batch(list) { return Promise.all(list.map((s) => s.run())); },
  };
}
