// Every signin-shared migration, in order, as an app's D1 runs them.
import { readFileSync, readdirSync } from "node:fs";

const DIR = new URL("../migrations/", import.meta.url);

export const MIGRATIONS = readdirSync(DIR).filter((n) => n.endsWith(".sql")).sort()
  .map((f) => readFileSync(new URL(f, DIR), "utf8"));

export async function migrate(db) {
  for (const sql of MIGRATIONS) await db.exec(sql);
  return db;
}
