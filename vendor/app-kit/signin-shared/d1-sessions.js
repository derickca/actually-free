// app-kit signin-shared: the D1 session store, the one adapter the kit
// ships (spec 01, "The store adapter"). Its table is app_kit_sessions,
// migrations/0006_app_kit_sessions.sql (app-kit #32), never an app's own
// sessions table. Every session it holds is revocable.
//
// The seven calls (five in the spec, plus end(id), app-kit #12, and
// endBySub(sub), app-kit #33):
//   create(record)              store a record made by newSession()
//   get(id)                     the record, or null
//   touch(id, at)               last_seen_at = at; a shared session's
//                               idle window slides forward with it
//   end(id)                     end this one session (app-kit #12)
//   endBySid(sid)               end every session for a centre session
//   endBySub(sub)               end every session of that person (app-kit #33)
//   endAllForAccount(account_id) end every session for an account
// The end calls return how many sessions they ended.
//
// It owns its cookie (app-kit #31): options.cookieName, "app_session"
// unless the app names another, carrying the session id.
//   readCookie(request)         the session id in the cookie, or null
//   cookieLines(record, now)    the Set-Cookie lines for the record;
//                               null: the lines that clear the cookie

import { readCookie } from "./html.js";
import { sessionCookie } from "./sessions.js";

const COLUMNS = ["id", "account_id", "sub", "sid", "method", "shared", "created_at", "last_seen_at", "expires_at", "fresh_at", "acting_token", "ops"];

function toRow(record) {
  return COLUMNS.map((c) => {
    if (c === "shared") return record.shared ? 1 : 0;
    if (c === "ops") return record.ops == null ? null : JSON.stringify(record.ops);
    return record[c] ?? null;
  });
}

function fromRow(row) {
  if (!row) return null;
  const out = {};
  for (const c of COLUMNS) out[c] = row[c] ?? null;
  out.shared = row.shared === 1;
  out.ops = row.ops == null ? null : JSON.parse(row.ops);
  return out;
}

export function d1SessionStore(db, { cookieName = "app_session" } = {}) {
  return {
    readCookie(request) {
      return readCookie(request, cookieName) || null;
    },
    cookieLines(record, now) {
      if (!record) return [`${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`];
      return [sessionCookie(cookieName, record, now)];
    },
    async create(record) {
      await db.prepare(`INSERT INTO app_kit_sessions (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")})`)
        .bind(...toRow(record)).run();
    },
    async get(id) {
      return fromRow(await db.prepare(`SELECT ${COLUMNS.join(", ")} FROM app_kit_sessions WHERE id = ?`).bind(id).first());
    },
    async touch(id, at) {
      await db.prepare(
        "UPDATE app_kit_sessions SET expires_at = CASE WHEN shared = 1 THEN expires_at + (? - last_seen_at) ELSE expires_at END, last_seen_at = ? WHERE id = ? AND ? > last_seen_at",
      ).bind(at, at, id, at).run();
    },
    async end(id) {
      return (await db.prepare("DELETE FROM app_kit_sessions WHERE id = ?").bind(id).run()).meta.changes;
    },
    async endBySid(sid) {
      if (sid == null) return 0;
      return (await db.prepare("DELETE FROM app_kit_sessions WHERE sid = ?").bind(sid).run()).meta.changes;
    },
    async endBySub(sub) {
      if (sub == null) return 0;
      return (await db.prepare("DELETE FROM app_kit_sessions WHERE sub = ?").bind(sub).run()).meta.changes;
    },
    async endAllForAccount(account_id) {
      return (await db.prepare("DELETE FROM app_kit_sessions WHERE account_id = ?").bind(account_id).run()).meta.changes;
    },
  };
}
