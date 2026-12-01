// app-kit #157: every admin place answers a plain 404 to anyone who is not a
// signed-in admin of it (agents-policy DECISIONS.md 2026-11-30, AK-1a).
import test from "node:test";
import assert from "node:assert/strict";
import { adminPlaceGuard } from "../guard.js";

const notFound = () => new Response("<h1>Not Found</h1>", { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
const sessions = new Map([["ops-wren", { account: "wren", roles: ["ops"] }], ["plain-olive", { account: "olive", roles: [] }]]);
const session = async (request) => {
  const m = /(?:^|; )sid=([^;]+)/.exec(request.headers.get("cookie") || "");
  return m ? sessions.get(m[1]) || null : null;
};
const admits = (s, place) => s.roles.includes(place);
const guard = adminPlaceGuard({ session, admits, notFound });
const ask = (path, sid) => new Request("https://app.example.test" + path, { headers: sid ? { cookie: "sid=" + sid } : {} });
async function shape(r) { return { status: r.status, body: await r.text(), headers: [...r.headers].sort() }; }

test("signed out: a 404 identical to a missing page", async () => {
  const refused = await guard(ask("/ops"), "ops");
  assert.ok(refused instanceof Response);
  assert.deepEqual(await shape(refused), await shape(notFound(ask("/no-such-page"))));
  assert.equal(refused.headers.get("location"), null);
});

test("signed in without the role: the same 404", async () => {
  const refused = await guard(ask("/ops", "plain-olive"), "ops");
  assert.deepEqual(await shape(refused), await shape(notFound(ask("/x"))));
});

test("a stale or unknown session is signed out: 404", async () => {
  assert.equal((await guard(ask("/ops", "gone"), "ops")).status, 404);
});

test("operator: null, the page goes on", async () => {
  assert.equal(await guard(ask("/ops", "ops-wren"), "ops"), null);
});

test("the role is judged per place", async () => {
  assert.equal(await guard(ask("/outreach", "ops-wren"), "outreach").then((r) => r.status), 404);
});

test("the arrival's return: the session is read afresh, so an admin it signs in is never refused", async () => {
  const first = await guard(ask("/ops"), "ops");
  assert.equal(first.status, 404);
  const back = await guard(ask("/ops", "ops-wren"), "ops");
  assert.equal(back, null);
});

test("a throwing session lookup or admits refuses with the 404, never a 500 that shows the page", async () => {
  const g = adminPlaceGuard({ session: async () => { throw new Error("db down"); }, admits, notFound });
  assert.equal((await g(ask("/ops", "ops-wren"), "ops")).status, 404);
  const h = adminPlaceGuard({ session, admits: () => { throw new Error("x"); }, notFound });
  assert.equal((await h(ask("/ops", "ops-wren"), "ops")).status, 404);
});

test("admits must answer exactly true", async () => {
  const g = adminPlaceGuard({ session, admits: () => "yes", notFound });
  assert.equal((await g(ask("/ops", "ops-wren"), "ops")).status, 404);
});

test("bad setup throws at once", () => {
  assert.throws(() => adminPlaceGuard({ session, admits }), TypeError);
  assert.throws(() => adminPlaceGuard({ admits, notFound }), TypeError);
});

test("a place must be named", async () => {
  await assert.rejects(() => guard(ask("/ops", "ops-wren")), TypeError);
});
