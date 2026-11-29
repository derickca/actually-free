// app-kit signin-shared: held acts (spec 01, "Fresh sign-in: send and
// resume"), in D1, table migrations/0002_held_acts.sql.
//
//   holdAct(db, { account_id, act, now, secret })  -> { id, cookie }
//     The act waits 10 minutes. The browser gets only the id, sealed
//     with the app's secret (HMAC-SHA256), in an HttpOnly cookie.
//   claimHeldAct(db, request, { account_id, now, secret }) -> act | null
//     Runs the act at most once: UPDATE ... WHERE claimed_at IS NULL
//     RETURNING act. Expired, forged or another account's acts give null.
//   sweepHeldActs(db, { now, log }) -> count
//     The daily sweep: deletes expired rows and logs one count line.

import { readCookie } from "./html.js";

export const HELD_ACT_COOKIE = "app_held_act";
export const HELD_ACT_SECONDS = 10 * 60;

function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text) {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function key(secret) {
  if (typeof secret !== "string" || secret.length < 16) throw new Error("held acts: the app secret must be at least 16 characters");
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function seal(id, secret) {
  const sig = await crypto.subtle.sign("HMAC", await key(secret), new TextEncoder().encode("held_act:" + id));
  return `${id}.${b64url(sig)}`;
}

async function unseal(value, secret) {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return null;
  const id = value.slice(0, dot);
  let sig;
  try { sig = fromB64url(value.slice(dot + 1)); } catch { return null; }
  const ok = await crypto.subtle.verify("HMAC", await key(secret), sig, new TextEncoder().encode("held_act:" + id));
  return ok ? id : null;
}

export async function holdAct(db, { account_id, act, now, secret }) {
  const id = crypto.randomUUID();
  await db.prepare("INSERT INTO held_acts (id, account_id, act, created_at, expires_at, claimed_at) VALUES (?, ?, ?, ?, ?, NULL)")
    .bind(id, account_id, JSON.stringify(act), now, now + HELD_ACT_SECONDS).run();
  const cookie = `${HELD_ACT_COOKIE}=${await seal(id, secret)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${HELD_ACT_SECONDS}`;
  return { id, cookie };
}

export async function claimHeldAct(db, request, { account_id, now, secret }) {
  const id = await unseal(readCookie(request, HELD_ACT_COOKIE), secret);
  if (!id) return null;
  const row = await db.prepare(
    "UPDATE held_acts SET claimed_at = ? WHERE id = ? AND claimed_at IS NULL AND account_id = ? AND expires_at > ? RETURNING act",
  ).bind(now, id, account_id, now).first();
  return row ? JSON.parse(row.act) : null;
}

export async function sweepHeldActs(db, { now, log = console.log }) {
  const r = await db.prepare("DELETE FROM held_acts WHERE expires_at <= ?").bind(now).run();
  const n = r.meta.changes;
  log(`held_acts sweep: deleted ${n} expired`);
  return n;
}
