// ops/'s own copy, so a copy of ops/ alone runs its tests (app-kit #109).
// A test stand-in for Cloudflare D1 over node:sqlite: prepare(), bind(),
// first(), all(), run(), and exec(). Only what the kit's D1 code uses.
import { DatabaseSync } from "node:sqlite";

export function d1() {
  const db = new DatabaseSync(":memory:");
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
    prepare: (sql) => statement(sql),
    async exec(sql) { db.exec(sql); },
  };
}
