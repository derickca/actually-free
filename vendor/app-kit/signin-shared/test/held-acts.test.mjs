// Held acts and fresh sign-in (spec 01 "Fresh sign-in: send and
// resume"): the act waits in D1 for 10 minutes, the browser holds only a
// sealed id, it is claimed at most once, a daily sweep deletes expired
// rows, and requireFreshSignIn judges fresh_at against 15 minutes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { d1 } from "./d1-stand-in.mjs";
import { d1SessionStore } from "../d1-sessions.js";
import { newSession } from "../sessions.js";
import { holdAct, claimHeldAct, sweepHeldActs, HELD_ACT_COOKIE, HELD_ACT_SECONDS } from "../held-acts.js";
import { requireFreshSignIn, proofIsFresh, freshSession, FRESH_WITHIN } from "../fresh.js";

const NOW = 1_800_000_000;
const SECRET = "t".repeat(32); // an invented seal key for tests
const MIGRATIONS = ["0001_sessions.sql", "0002_held_acts.sql", "0006_app_kit_sessions.sql"].map((f) => readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));

async function db() {
  const d = d1();
  for (const m of MIGRATIONS) await d.exec(m);
  return d;
}

function cookieValue(setCookie) {
  return setCookie.split(";")[0].split("=").slice(1).join("=");
}

function req(cookie) {
  return new Request("https://app.test/resume", { headers: { cookie } });
}

test("the window and the life are the spec's numbers", () => {
  assert.equal(FRESH_WITHIN, 15 * 60);
  assert.equal(HELD_ACT_SECONDS, 10 * 60);
});

test("holding an act stores it in D1 and gives the browser only a sealed id cookie", async () => {
  const d = await db();
  const act = { do: "delete-gallery", gallery: "g-test-1" };
  const { id, cookie } = await holdAct(d, { account_id: "acct-test-ada", act, now: NOW, secret: SECRET });
  const row = await d.prepare("SELECT * FROM held_acts WHERE id = ?").bind(id).first();
  assert.deepEqual(JSON.parse(row.act), act);
  assert.equal(row.expires_at, NOW + 600);
  assert.equal(row.claimed_at, null);
  assert.match(cookie, new RegExp(`^${HELD_ACT_COOKIE}=[^;]+; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$`));
  assert.doesNotMatch(cookieValue(cookie), /delete-gallery|g-test-1/);
});

test("a held act is claimed once, and a second claim gets nothing", async () => {
  const d = await db();
  const { cookie } = await holdAct(d, { account_id: "acct-test-ada", act: { do: "x" }, now: NOW, secret: SECRET });
  const opts = { account_id: "acct-test-ada", now: NOW + 60, secret: SECRET };
  assert.deepEqual(await claimHeldAct(d, req(cookie.split(";")[0]), opts), { do: "x" });
  assert.equal(await claimHeldAct(d, req(cookie.split(";")[0]), opts), null);
});

test("two claims racing get the act once between them", async () => {
  const d = await db();
  const { cookie } = await holdAct(d, { account_id: "acct-test-ada", act: { do: "x" }, now: NOW, secret: SECRET });
  const opts = { account_id: "acct-test-ada", now: NOW + 60, secret: SECRET };
  const got = await Promise.all([claimHeldAct(d, req(cookie.split(";")[0]), opts), claimHeldAct(d, req(cookie.split(";")[0]), opts)]);
  assert.equal(got.filter(Boolean).length, 1);
});

test("an expired, forged, or another account's held act is never claimed", async () => {
  const d = await db();
  const { cookie } = await holdAct(d, { account_id: "acct-test-ada", act: { do: "x" }, now: NOW, secret: SECRET });
  const c = cookie.split(";")[0];
  assert.equal(await claimHeldAct(d, req(c), { account_id: "acct-test-ada", now: NOW + 600, secret: SECRET }), null, "expired");
  assert.equal(await claimHeldAct(d, req(c), { account_id: "acct-test-bo", now: NOW + 1, secret: SECRET }), null, "other account");
  assert.equal(await claimHeldAct(d, req(c), { account_id: "acct-test-ada", now: NOW + 1, secret: "u".repeat(32) }), null, "wrong secret");
  const [name, value] = c.split("=");
  const [rawId, seal] = value.split(".");
  const { id: other } = await holdAct(d, { account_id: "acct-test-ada", act: { do: "y" }, now: NOW, secret: SECRET });
  assert.equal(await claimHeldAct(d, req(`${name}=${other}.${seal}`), { account_id: "acct-test-ada", now: NOW + 1, secret: SECRET }), null, "seal moved to another id");
  assert.equal(await claimHeldAct(d, req(`${name}=${rawId}`), { account_id: "acct-test-ada", now: NOW + 1, secret: SECRET }), null, "unsealed");
  assert.equal(await claimHeldAct(d, req(""), { account_id: "acct-test-ada", now: NOW + 1, secret: SECRET }), null, "no cookie");
});

test("the daily sweep deletes expired rows only and logs one count line", async () => {
  const d = await db();
  await holdAct(d, { account_id: "a", act: {}, now: NOW, secret: SECRET });
  await holdAct(d, { account_id: "a", act: {}, now: NOW, secret: SECRET });
  await holdAct(d, { account_id: "a", act: {}, now: NOW + 500, secret: SECRET });
  const lines = [];
  const n = await sweepHeldActs(d, { now: NOW + 700, log: (l) => lines.push(l) });
  assert.equal(n, 2);
  assert.deepEqual(lines, ["held_acts sweep: deleted 2 expired"]);
  assert.equal((await d.prepare("SELECT COUNT(*) AS n FROM held_acts").first()).n, 1);
});

test("requireFreshSignIn lets a fresh act through and holds a stale one", async () => {
  const d = await db();
  const fresh = newSession({ id: "f1", account_id: "acct-test-ada", method: "passkey", shared: false, now: NOW });
  assert.equal(await requireFreshSignIn(fresh, { do: "x" }, { db: d, secret: SECRET, now: NOW + 900 }), null);
  const stale = await requireFreshSignIn(fresh, { do: "x" }, { db: d, secret: SECRET, now: NOW + 901 });
  assert.equal(stale.code, "needs_fresh_sign_in");
  assert.match(stale.cookie, new RegExp(`^${HELD_ACT_COOKIE}=`));
  assert.deepEqual(await claimHeldAct(d, req(stale.cookie.split(";")[0]), { account_id: "acct-test-ada", now: NOW + 902, secret: SECRET }), { do: "x" });
});

test("a product may shorten the window, never lengthen it", async () => {
  const d = await db();
  const s = newSession({ id: "f2", account_id: "acct-test-ada", method: "passkey", shared: false, now: NOW });
  assert.notEqual(await requireFreshSignIn(s, {}, { within: 60, db: d, secret: SECRET, now: NOW + 61 }), null);
  await assert.rejects(requireFreshSignIn(s, {}, { within: 3600, db: d, secret: SECRET, now: NOW }), /15 minutes/);
});

test("a proof is fresh only when its auth_time is inside the window", () => {
  assert.equal(proofIsFresh(NOW - 900, NOW), true);
  assert.equal(proofIsFresh(NOW - 901, NOW), false);
  assert.equal(proofIsFresh(undefined, NOW), false);
  assert.equal(proofIsFresh(NOW + 120, NOW), false, "a proof from the future is refused");
});

test("a fresh proof replaces the session with a new one whose fresh_at is now", async () => {
  const d = await db();
  const store = d1SessionStore(d);
  const old = newSession({ id: "f3", account_id: "acct-test-ada", sid: "sid-test-1", method: "page", shared: true, now: NOW });
  await store.create(old);
  const next = await freshSession(store, old, { id: "f4", now: NOW + 1000 });
  assert.equal(await store.get("f3"), null);
  const got = await store.get("f4");
  assert.equal(got.fresh_at, NOW + 1000);
  assert.equal(got.account_id, "acct-test-ada");
  assert.equal(got.sid, "sid-test-1");
  assert.equal(got.shared, true);
  assert.equal(got.expires_at, NOW + 3600 + 1000, "a shared idle window slides with the new session");
  assert.deepEqual(got, next);
});
