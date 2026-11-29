// app-kit #8: handle(), the one framework-free entry point (spec 01,
// "signin-memberspark"). The kit wired to the fake MemberSpark and to
// signin-shared's D1 tables on node:sqlite. Invented people only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";
import { handle, finishFirstVisit, requireFresh, currentSession, linkLocalAccount, APP_ROUTES, fedcmNonce, seal, unseal } from "../handle.js";
import { REFUSAL_CODES } from "../../signin-shared/refusals.js";
import { d1 } from "../../signin-shared/test/d1-stand-in.mjs";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/memberspark/callback";
// Minted per run: no fixed value stands in the file.
const SEAL = crypto.randomUUID() + crypto.randomUUID();
const MIGRATIONS = new URL("../../signin-shared/migrations/", import.meta.url);

const words = Object.fromEntries(REFUSAL_CODES.map((c) => [c, { title: `Title ${c}`, body: `Body ${c}` }]));

async function freshDb() {
  const db = d1();
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
  return db;
}

// One app on the kit. accounts: sub -> account id the product already knows.
async function rig({ accounts = { "person-1": "acct-1" }, roads, findLocal, publicDevice, alterAuthorize, firstVisit } = {}) {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT, issuer: fake.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const db = await freshDb();
  const calls = { firstVisit: [], erase: [], resume: [], order: [] };
  const hooks = {
    account: async (identity) => accounts[identity.sub] ?? null,
    firstVisit: async (arrival) => {
      calls.firstVisit.push(arrival);
      return firstVisit ? firstVisit(arrival) : new Response("join page", { status: 200 });
    },
    erase: async (id) => { calls.erase.push(id); calls.order.push(`erase:${id}`); },
    resume: async (act, session) => { calls.resume.push({ act, session }); return new Response("done " + act.kind, { status: 200 }); },
    pages: { refusals: words, productName: "Test Product" },
    ...(findLocal ? { findLocal } : {}),
  };
  const options = { kit, db, secret: SEAL, publicDevice, ...(roads ? { roads } : {}) };
  const env = {};
  const ctx = { waitUntil() {} };
  const jar = new Map();
  const keep = (res) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (value === "" || attrs.some((a) => /max-age=0\b/i.test(a.trim()))) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  };
  const cookie = () => [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
  const send = async (path, init = {}) => keep(await handle(new Request(PRODUCT + path, { ...init, headers: { cookie: cookie(), ...(init.headers || {}) } }), env, ctx, hooks, options));
  // A whole journey: the kit's start, the fake centre's door, the callback.
  async function journey(start = "/auth/memberspark/sign-in?returnTo=/private", { sub = "person-1" } = {}) {
    const started = await send(start);
    assert.equal(started.status, 302, "the start sends the person to the centre");
    const authorize = new URL(started.headers.get("location"));
    if (sub) authorize.searchParams.set("fake_sub", sub);
    if (alterAuthorize) alterAuthorize(authorize);
    const door = await fake.fetch(new Request(authorize.toString()));
    const back = new URL(door.headers.get("location"));
    return { authorize, answer: await send(back.pathname + back.search) };
  }
  return { fake, kit, db, hooks, options, env, ctx, calls, jar, cookie, send, journey, keep };
}

const row = (db, sql, ...p) => db.prepare(sql).bind(...p).first();
const sessionsOf = async (db) => (await db.prepare("SELECT * FROM app_kit_sessions ORDER BY created_at").all()).results;

test("handle answers null for an address the kit does not own", async () => {
  const r = await rig();
  const res = await handle(new Request(PRODUCT + "/somewhere/else"), r.env, r.ctx, r.hooks, r.options);
  assert.equal(res, null);
});

test("a callback for a known person makes the shared session record, not shared: 90-day cookie, sub and sid kept", async () => {
  const r = await rig();
  const { answer } = await r.journey();
  assert.equal(answer.status, 302);
  assert.equal(answer.headers.get("location"), "/private");
  const [s] = await sessionsOf(r.db);
  assert.equal(s.account_id, "acct-1");
  assert.equal(s.sub, "person-1");
  assert.equal(s.sid, "fake-session-1");
  assert.equal(s.method, "page");
  assert.equal(s.shared, 0);
  const line = answer.headers.getSetCookie().find((l) => l.startsWith("app_session="));
  assert.ok(line, "the session cookie is set");
  assert.match(line, /Max-Age=7776000/);
  const current = await currentSession(new Request(PRODUCT + "/", { headers: { cookie: r.cookie() } }), r.options);
  assert.equal(current.account_id, "acct-1");
});

test("the token's shared_device makes a shared session with a browser-session cookie", async () => {
  const r = await rig();
  r.fake.accounts.get("person-1").sharedDevice = true;
  const { answer } = await r.journey();
  const [s] = await sessionsOf(r.db);
  assert.equal(s.shared, 1);
  const line = answer.headers.getSetCookie().find((l) => l.startsWith("app_session="));
  assert.doesNotMatch(line, /Max-Age|Expires/i);
});

test("a product that knows its device is public makes a shared session even when the token says not", async () => {
  const r = await rig({ publicDevice: true });
  await r.journey();
  const [s] = await sessionsOf(r.db);
  assert.equal(s.shared, 1);
});

test("the identity carries email_verified and shared_device from the token", async () => {
  const r = await rig();
  r.fake.accounts.get("person-1").emailVerified = false;
  let seen;
  r.hooks.account = async (identity) => { seen = identity; return "acct-1"; };
  await r.journey();
  assert.equal(seen.email_verified, false);
  assert.equal(seen.shared_device, false);
  r.fake.accounts.get("person-1").emailVerified = true;
  await r.journey();
  assert.equal(seen.email_verified, true);
});

test("options.roads switches a road off: the kit answers null there", async () => {
  const r = await rig({ roads: { backchannelLogout: false, events: false, signOut: false } });
  for (const path of [APP_ROUTES.backchannelLogout, APP_ROUTES.events, APP_ROUTES.signOut]) {
    const res = await handle(new Request(PRODUCT + path, { method: "POST" }), r.env, r.ctx, r.hooks, r.options);
    assert.equal(res, null, path);
  }
  const on = await handle(new Request(PRODUCT + APP_ROUTES.signIn), r.env, r.ctx, r.hooks, r.options);
  assert.equal(on.status, 302);
});

test("FedCM and callback recovery are off until an app turns them on", async () => {
  const r = await rig();
  assert.equal(await handle(new Request(PRODUCT + APP_ROUTES.fedcm), r.env, r.ctx, r.hooks, r.options), null);
  const res = await r.send(APP_ROUTES.callback + "?code=x&state=nope&iss=" + encodeURIComponent(r.fake.issuer));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), APP_ROUTES.signIn + "?again=1", "the no-flow redirect, not a recovery");
  assert.equal(r.jar.has("app_ms_retry"), false);
});

test("an unknown person goes to firstVisit with the pending arrival, kept 15 minutes and finished once", async () => {
  const r = await rig({ accounts: {} });
  const { answer } = await r.journey();
  assert.equal(answer.status, 200);
  assert.equal(await answer.text(), "join page");
  assert.equal(r.calls.firstVisit.length, 1);
  const arrival = r.calls.firstVisit[0];
  assert.equal(arrival.identity.sub, "person-1");
  assert.equal(arrival.identity.email, "person@example.test");
  assert.equal(arrival.identity.email_verified, true);
  assert.equal(arrival.returnTo, "/private");
  assert.equal((await sessionsOf(r.db)).length, 0, "no session before the product joins them");
  const pending = await row(r.db, "SELECT * FROM pending_arrivals");
  assert.equal(pending.expires_at - pending.created_at, 15 * 60);
  const join = new Request(PRODUCT + "/join", { method: "POST", headers: { cookie: r.cookie() } });
  const done = await finishFirstVisit(join, "acct-new", r.hooks, r.options);
  assert.equal(done.status, 303);
  assert.equal(done.headers.get("location"), "/private");
  const [s] = await sessionsOf(r.db);
  assert.equal(s.account_id, "acct-new");
  assert.equal(s.sub, "person-1");
  const again = await finishFirstVisit(join, "acct-other", r.hooks, r.options);
  assert.equal(again.status, 400);
  assert.equal(again.headers.get("x-refusal-code"), "expired");
  assert.equal((await sessionsOf(r.db)).length, 1);
});

test("a pending arrival past its 15 minutes finishes nothing", async () => {
  const r = await rig({ accounts: {} });
  await r.journey();
  await r.db.prepare("UPDATE pending_arrivals SET expires_at = created_at - 1").run();
  const done = await finishFirstVisit(new Request(PRODUCT + "/join", { method: "POST", headers: { cookie: r.cookie() } }), "acct-new", r.hooks, r.options);
  assert.equal(done.headers.get("x-refusal-code"), "expired");
  assert.equal((await sessionsOf(r.db)).length, 0);
});

// linkLocalAccount, before firstVisit (spec 01, "Moving to MemberSpark later").
test("linkLocalAccount: an unverified centre email is refused, links nothing and skips firstVisit", async () => {
  const r = await rig({ accounts: {}, findLocal: async () => ["local-7"] });
  r.fake.accounts.get("person-1").emailVerified = false;
  const { answer } = await r.journey();
  assert.equal(answer.headers.get("x-refusal-code"), "not_allowed");
  assert.equal(r.calls.firstVisit.length, 0, "no new account is made in its place");
  assert.equal(await row(r.db, "SELECT * FROM account_links"), null);
  assert.equal((await sessionsOf(r.db)).length, 0);
});

test("linkLocalAccount: one matching local account links, keeps its id and skips firstVisit", async () => {
  const asked = [];
  const r = await rig({ accounts: {}, findLocal: async (email) => { asked.push(email); return email === "person@example.test" ? ["local-7"] : []; } });
  const { answer } = await r.journey();
  assert.equal(answer.status, 302);
  assert.deepEqual(asked, ["person@example.test"]);
  assert.equal(r.calls.firstVisit.length, 0);
  const link = await row(r.db, "SELECT * FROM account_links");
  assert.equal(link.local_id, "local-7");
  assert.equal(link.sub, "person-1");
  assert.ok(Number.isInteger(link.linked_at));
  const [s] = await sessionsOf(r.db);
  assert.equal(s.account_id, "local-7");
  // The next sign-in reads the link, not the email.
  r.hooks.findLocal = async () => { throw new Error("the link stands; no email search"); };
  await r.journey();
  assert.equal((await sessionsOf(r.db)).at(-1).account_id, "local-7");
});

test("linkLocalAccount: two matching local accounts are refused and link nothing", async () => {
  const r = await rig({ accounts: {}, findLocal: async () => ["local-7", "local-8"] });
  const { answer } = await r.journey();
  assert.equal(answer.headers.get("x-refusal-code"), "not_allowed");
  assert.equal(r.calls.firstVisit.length, 0);
  assert.equal(await row(r.db, "SELECT * FROM account_links"), null);
});

test("linkLocalAccount: no matching local account links nothing and the person goes on to firstVisit", async () => {
  const db = await freshDb();
  const answer = await linkLocalAccount(db, { sub: "person-9", email: "nine@example.test", email_verified: true }, { findLocal: async () => [], now: 100 });
  assert.deepEqual(answer, { none: true });
  assert.equal(await row(db, "SELECT * FROM account_links"), null);
});

// Fresh sign-in: max_age=0, the auth_time check, and resume once.
async function staleSession(r) {
  await r.journey();
  await r.db.prepare("UPDATE app_kit_sessions SET fresh_at = fresh_at - 3600").run();
}

test("requireFresh holds the act and sends the person to sign in again with max_age=0", async () => {
  const r = await rig();
  await staleSession(r);
  const ask = await requireFresh(new Request(PRODUCT + "/settings", { headers: { cookie: r.cookie() } }), { kind: "delete-gallery" }, r.options);
  assert.equal(ask.status, 303);
  r.keep(ask);
  assert.ok(r.jar.has("app_held_act"));
  const { authorize } = await r.journey(ask.headers.get("location"));
  assert.equal(authorize.searchParams.get("max_age"), "0");
  assert.equal(r.calls.resume.length, 1);
  assert.deepEqual(r.calls.resume[0].act, { kind: "delete-gallery" });
});

test("requireFresh answers null while the proof is inside the window", async () => {
  const r = await rig();
  await r.journey();
  const ask = await requireFresh(new Request(PRODUCT + "/settings", { headers: { cookie: r.cookie() } }), { kind: "x" }, r.options);
  assert.equal(ask, null);
});

test("a fresh sign-in whose token's auth_time is old is refused, and the held act does not run", async () => {
  // A centre that ignored max_age=0 answers with the old proof.
  const r = await rig({ alterAuthorize: (u) => u.searchParams.delete("max_age") });
  await staleSession(r);
  r.fake.accounts.get("person-1").authTime = Math.floor(Date.now() / 1000) - 3600;
  const ask = await requireFresh(new Request(PRODUCT + "/settings", { headers: { cookie: r.cookie() } }), { kind: "delete-gallery" }, r.options);
  r.keep(ask);
  const { answer } = await r.journey(ask.headers.get("location"));
  assert.equal(answer.status, 401);
  assert.equal(answer.headers.get("x-refusal-code"), "needs_fresh_sign_in");
  assert.equal(r.calls.resume.length, 0);
});

test("the held act resumes once: the same cookie offered again resumes nothing", async () => {
  const r = await rig();
  await staleSession(r);
  const ask = await requireFresh(new Request(PRODUCT + "/settings", { headers: { cookie: r.cookie() } }), { kind: "pay" }, r.options);
  r.keep(ask);
  const held = r.jar.get("app_held_act");
  await r.journey(ask.headers.get("location"));
  r.jar.set("app_held_act", held);
  await r.journey(ask.headers.get("location"));
  assert.equal(r.calls.resume.length, 1);
});

test("an ordinary sign-in on an old centre proof is not fresh", async () => {
  const r = await rig();
  r.fake.accounts.get("person-1").authTime = Math.floor(Date.now() / 1000) - 3600;
  await r.journey();
  const [s] = await sessionsOf(r.db);
  assert.equal(s.fresh_at, null);
});

// Back-channel logout and deletion.
async function viaHandle(r, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = (url, init) => (String(url).startsWith(PRODUCT) ? handle(new Request(url, init), r.env, r.ctx, r.hooks, r.options) : real(url, init));
  try { return await fn(); } finally { globalThis.fetch = real; }
}

test("back-channel logout ends every session for that centre session, and only those", async () => {
  const r = await rig();
  await r.journey();
  await r.journey();
  await r.db.prepare("INSERT INTO app_kit_sessions (id, account_id, sub, sid, method, shared, created_at, last_seen_at, expires_at) VALUES ('other', 'acct-1', 'person-1', 'another-sid', 'page', 0, 1, 1, 9999999999)").run();
  const res = await viaHandle(r, () => r.fake.sendLogout(PRODUCT + APP_ROUTES.backchannelLogout, { clientId: "testproduct", sub: "person-1", sid: "fake-session-1" }));
  assert.equal(res.status, 200);
  const left = await sessionsOf(r.db);
  assert.deepEqual(left.map((s) => s.sid), ["another-sid"]);
});

// app-kit #33: a logout_token with only sub means every session of that person.
test("back-channel logout with no sid ends every session of that sub, and only those", async () => {
  const r = await rig();
  await r.journey();
  await r.journey();
  await r.db.prepare("INSERT INTO app_kit_sessions (id, account_id, sub, sid, method, shared, created_at, last_seen_at, expires_at) VALUES ('other', 'acct-2', 'person-2', 'another-sid', 'page', 0, 1, 1, 9999999999)").run();
  const res = await viaHandle(r, () => r.fake.sendLogout(PRODUCT + APP_ROUTES.backchannelLogout, { clientId: "testproduct", sub: "person-1" }));
  assert.equal(res.status, 200);
  const left = await sessionsOf(r.db);
  assert.deepEqual(left.map((s) => s.sub), ["person-2"]);
});

test("account.deleted ends every session for the account, then calls erase", async () => {
  const r = await rig();
  await r.journey();
  await r.journey();
  const store = r.options.db;
  const ended = [];
  const realPrepare = store.prepare;
  store.prepare = (sql) => { if (/DELETE FROM app_kit_sessions WHERE account_id/.test(sql)) ended.push(sql); if (/DELETE FROM app_kit_sessions WHERE account_id/.test(sql)) r.calls.order.push("endAllForAccount"); return realPrepare(sql); };
  r.fake.accounts.get("person-1").deleted = true;
  const res = await viaHandle(r, () => r.fake.sendEvent(PRODUCT + APP_ROUTES.events, { clientId: "testproduct", kind: "account.deleted", sub: "person-1" }));
  assert.equal(res.status, 200);
  assert.deepEqual(r.calls.order, ["endAllForAccount", "erase:acct-1"]);
  assert.equal((await sessionsOf(r.db)).length, 0);
});

test("an account.deleted the centre does not confirm erases nothing", async () => {
  const r = await rig();
  await r.journey();
  const res = await viaHandle(r, () => r.fake.sendEvent(PRODUCT + APP_ROUTES.events, { clientId: "testproduct", kind: "account.deleted", sub: "person-1" }));
  assert.equal(res.status, 400);
  assert.equal(r.calls.erase.length, 0);
  assert.equal((await sessionsOf(r.db)).length, 1);
});

// Sign-out.
test("sign-out (a POST from the app's own pages) ends the session and sends the browser on to the centre's sign-out", async () => {
  const r = await rig();
  await r.journey();
  const get = await r.send(APP_ROUTES.signOut);
  assert.equal(get.status, 405);
  assert.equal((await sessionsOf(r.db)).length, 1);
  const foreign = await r.send(APP_ROUTES.signOut, { method: "POST", headers: { origin: "https://elsewhere.example.test" } });
  assert.equal(foreign.status, 403);
  const res = await r.send(APP_ROUTES.signOut, { method: "POST", headers: { origin: PRODUCT } });
  assert.equal(res.status, 303);
  const out = new URL(res.headers.get("location"));
  assert.equal(out.pathname, "/oauth2/logout");
  assert.equal(out.searchParams.get("logout_hint"), "fake-session-1");
  assert.equal(out.searchParams.get("post_logout_redirect_uri"), PRODUCT + APP_ROUTES.signedOut);
  assert.equal((await sessionsOf(r.db)).length, 0);
  assert.equal(r.jar.has("app_session"), false);
});

// FedCM, moved in from GrabASpot (#954).
async function fedcmRig(accounts) {
  const r = await rig({ accounts, roads: { fedcm: true } });
  const ask = await r.send(APP_ROUTES.fedcm);
  assert.equal(ask.status, 200);
  const { nonce } = await ask.json();
  return { r, nonce };
}
const post = (r, token) => r.send(APP_ROUTES.fedcm, { method: "POST", headers: { origin: PRODUCT, "content-type": "application/json" }, body: JSON.stringify({ token }) });

test("FedCM: a token judged whole signs a known person in", async () => {
  const { r, nonce } = await fedcmRig({ "person-1": "acct-1" });
  const res = await post(r, await r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce }));
  assert.deepEqual(await res.json(), { signedIn: true });
  const [s] = await sessionsOf(r.db);
  assert.equal(s.account_id, "acct-1");
  assert.equal(s.sid, "fake-session-1");
});

test("FedCM: another ask's nonce, a spent note, or an unknown person signs no one in", async () => {
  const { r, nonce } = await fedcmRig({ "person-1": "acct-1" });
  const wrong = await post(r, await r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce: "another-ask" }));
  assert.deepEqual(await wrong.json(), { signedIn: false });
  const spent = await post(r, await r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce }));
  assert.deepEqual(await spent.json(), { signedIn: false }, "the note is spent by the first answer");
  const second = await fedcmRig({});
  const unknown = await post(second.r, await second.r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce: second.nonce }));
  assert.deepEqual(await unknown.json(), { signedIn: false });
  assert.equal((await sessionsOf(r.db)).length + (await sessionsOf(second.r.db)).length, 0);
  assert.equal(second.r.calls.firstVisit.length, 0, "FedCM never begins a new person's joining");
});

// app-kit #35: every refusal reaches hooks.refused, the FedCM road's too.
function listen(r) {
  const heard = [];
  r.hooks.refused = (refusal, request) => { heard.push({ ...refusal, url: new URL(request.url).pathname }); };
  return heard;
}

test("FedCM: every refusal is told to hooks.refused, with its code and why", async () => {
  const { r, nonce } = await fedcmRig({});
  const heard = listen(r);
  await post(r, await r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce: "another-ask" }));
  await post(r, await r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce }));
  const again = await fedcmRig({});
  const heardAgain = listen(again.r);
  await post(again.r, await again.r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce: again.nonce }));
  for (const h of [...heard, ...heardAgain]) {
    assert.equal(h.road, "fedcm");
    assert.equal(h.url, APP_ROUTES.fedcm);
    assert.equal(typeof h.reason, "string");
    assert.ok(h.reason.length > 0);
  }
  assert.deepEqual(heard.map((h) => h.code), ["failed", "expired"]);
  assert.deepEqual(heardAgain.map((h) => h.code), ["not_allowed"]);
});

test("the callback's refusals are told to hooks.refused too, and a hook that throws changes no answer", async () => {
  const r = await rig();
  const heard = listen(r);
  const started = await r.send(APP_ROUTES.signIn + "?returnTo=/deep");
  const state = new URL(started.headers.get("location")).searchParams.get("state");
  const res = await r.send(APP_ROUTES.callback + "?code=not-a-code&state=" + encodeURIComponent(state) + "&iss=" + encodeURIComponent(r.fake.issuer));
  assert.equal(res.headers.get("x-refusal-code"), "failed");
  assert.equal(heard.length, 1);
  assert.equal(heard[0].road, "callback");
  assert.equal(heard[0].code, "failed");
  assert.ok(heard[0].reason.length > 0);
  const t = await fedcmRig({});
  t.r.hooks.refused = () => { throw new Error("the log is down"); };
  const no = await post(t.r, await t.r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce: t.nonce }));
  assert.deepEqual(await no.json(), { signedIn: false });
});

// app-kit #38: an app reads the kit's FedCM note through the kit, not a copy of its HMAC.
test("fedcmNonce reads the asked nonce without spending it, and nothing from a missing, forged or old note", async () => {
  const { r, nonce } = await fedcmRig({ "person-1": "acct-1" });
  const asking = (cookie) => new Request(PRODUCT + "/ops", { headers: cookie ? { cookie } : {} });
  assert.equal(await fedcmNonce(asking(r.cookie()), r.options, r.env), nonce);
  assert.equal(await fedcmNonce(asking(r.cookie()), r.options, r.env), nonce, "reading it does not spend it");
  assert.equal(await fedcmNonce(asking(null), r.options, r.env), null);
  const note = r.jar.get("app_ms_fedcm");
  const forged = await seal(SEAL, "fedcm", JSON.stringify({ nonce: "forged", exp: 9999999999 }));
  assert.equal(await fedcmNonce(asking("app_ms_fedcm=" + forged.split(".")[0] + "." + note.split(".")[1]), r.options, r.env), null);
  const later = { ...r.options, now: () => Date.now() + 11 * 60 * 1000 };
  assert.equal(await fedcmNonce(asking(r.cookie()), later, r.env), null, "past its ten minutes");
  const res = await post(r, await r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce }));
  assert.deepEqual(await res.json(), { signedIn: true }, "the road still takes the note after it was read");
});

test("seal and unseal round-trip a value for one purpose only", async () => {
  const sealed = await seal(SEAL, "ops", "a value");
  assert.equal(await unseal(SEAL, "ops", sealed), "a value");
  assert.equal(await unseal(SEAL, "fedcm", sealed), null);
  assert.equal(await unseal(SEAL + "x", "ops", sealed), null);
  assert.equal(await unseal(SEAL, "ops", null), null);
});

test("FedCM: a token for another product, or past its ten minutes, is refused", async () => {
  const { r, nonce } = await fedcmRig({ "person-1": "acct-1" });
  const other = await post(r, await r.fake.mintFedcmToken({ clientId: "another-product", sub: "person-1", nonce }));
  assert.deepEqual(await other.json(), { signedIn: false });
  const again = await fedcmRig({ "person-1": "acct-1" });
  const long = await post(again.r, await again.r.fake.mintFedcmToken({ clientId: "testproduct", sub: "person-1", nonce: again.nonce, life: 3600 }));
  assert.deepEqual(await long.json(), { signedIn: false });
});

// Callback recovery, moved in from GrabASpot (#690).
test("recovery: a callback that cannot finish restarts sign-in once, then shows the failed page", async () => {
  const r = await rig({ roads: { recover: true } });
  const bad = APP_ROUTES.callback + "?code=x&state=nope&iss=" + encodeURIComponent(r.fake.issuer);
  const first = await r.send(bad);
  assert.equal(first.status, 303);
  assert.equal(first.headers.get("location"), APP_ROUTES.signIn + "?again=1");
  assert.ok(r.jar.has("app_ms_retry"));
  const second = await r.send(bad);
  assert.equal(second.headers.get("x-refusal-code"), "failed");
});

test("recovery: a person already signed in goes on, and a good sign-in clears the restart mark", async () => {
  const r = await rig({ roads: { recover: true } });
  r.jar.set("app_ms_retry", "1");
  await r.journey();
  assert.equal(r.jar.has("app_ms_retry"), false);
  const bad = await r.send(APP_ROUTES.callback + "?code=x&state=nope&iss=" + encodeURIComponent(r.fake.issuer));
  assert.equal(bad.status, 303);
  assert.equal(bad.headers.get("location"), "/");
});

// app-kit #34: the restart carries the journey's returnTo.
async function failedAnswer(r, start) {
  const started = await r.send(start);
  const state = new URL(started.headers.get("location")).searchParams.get("state");
  return APP_ROUTES.callback + "?code=not-a-code&state=" + encodeURIComponent(state) + "&iss=" + encodeURIComponent(r.fake.issuer);
}

test("recovery: the restart carries the journey's returnTo, and signs in back to it", async () => {
  const r = await rig({ roads: { recover: true } });
  const first = await r.send(await failedAnswer(r, APP_ROUTES.signIn + "?returnTo=" + encodeURIComponent("/deep?x=1")));
  assert.equal(first.status, 303);
  assert.equal(first.headers.get("location"), APP_ROUTES.signIn + "?again=1&returnTo=" + encodeURIComponent("/deep?x=1"));
  const { answer } = await r.journey(first.headers.get("location"));
  assert.equal(answer.headers.get("location"), "/deep?x=1");
});

test("recovery: a person already signed in goes on to the journey's returnTo", async () => {
  const r = await rig({ roads: { recover: true } });
  await r.journey();
  const bad = await r.send(await failedAnswer(r, APP_ROUTES.signIn + "?returnTo=/deep"));
  assert.equal(bad.status, 303);
  assert.equal(bad.headers.get("location"), "/deep");
});

// app-kit #36: an identity with no sub is refused as incomplete, never a 500.
test("a callback whose identity carries no sub is the failed page, told why, and starts nothing", async () => {
  const r = await rig({ accounts: { undefined: "acct-wrong" } });
  const heard = [];
  r.hooks.refused = (refusal) => { heard.push(refusal); };
  for (const sub of [undefined, null, ""]) {
    r.options.kit = { ...r.kit, callback: async () => ({ identity: { sub, sid: "sid-test", name: "Test Person" }, mode: "page", redirect: new Response(null, { status: 302 }) }) };
    const res = await r.send(APP_ROUTES.callback + "?code=x&state=y&iss=" + encodeURIComponent(r.fake.issuer));
    assert.equal(res.status, 400, "sub " + JSON.stringify(sub));
    assert.equal(res.headers.get("x-refusal-code"), "failed");
  }
  assert.equal((await sessionsOf(r.db)).length, 0);
  assert.equal(r.calls.firstVisit.length, 0);
  assert.deepEqual(heard.map((h) => [h.road, h.code]), [["callback", "failed"], ["callback", "failed"], ["callback", "failed"]]);
  assert.match(heard[0].reason, /no sub/);
});

test("an account.deleted event with no sub is refused, never a 500", async () => {
  const r = await rig();
  const res = await viaHandle(r, () => r.fake.sendEvent(PRODUCT + APP_ROUTES.events, { clientId: "testproduct", kind: "account.deleted" }));
  assert.notEqual(res.status, 500);
  assert.equal(r.calls.erase.length, 0);
});

test("a callback opened with no MemberSpark iss is the not-a-return page, not a failure", async () => {
  const r = await rig();
  const res = await r.send(APP_ROUTES.callback + "?code=x&state=y");
  assert.equal(res.status, 400);
  assert.match(await res.text(), /This is not a sign-in return/);
});

test("a silent check signs in only a person already known, and never begins joining", async () => {
  const r = await rig({ accounts: {} });
  const { answer } = await r.journey(APP_ROUTES.silent);
  assert.equal(answer.status, 200);
  assert.match(await answer.text(), /memberspark:sign-in-failed/);
  assert.equal(r.calls.firstVisit.length, 0);
  assert.equal((await sessionsOf(r.db)).length, 0);
});

// app-kit #37: a silent frame answered from an unknown issuer hears the
// failed word its parent listens for, not the not-a-return page.
test("a silent check answered with an unknown issuer is the failed word, not the not-a-return page", async () => {
  const r = await rig();
  const started = await r.send(APP_ROUTES.silent);
  const state = new URL(started.headers.get("location")).searchParams.get("state");
  const res = await r.send(APP_ROUTES.callback + "?code=x&state=" + encodeURIComponent(state) + "&iss=" + encodeURIComponent("https://not-memberspark.example.test"));
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /memberspark:sign-in-failed/);
  assert.doesNotMatch(page, /This is not a sign-in return/);
  assert.equal((await sessionsOf(r.db)).length, 0);
});

test("a full-page journey answered with an unknown issuer is still the not-a-return page", async () => {
  const r = await rig();
  const started = await r.send(APP_ROUTES.signIn + "?returnTo=/private");
  const state = new URL(started.headers.get("location")).searchParams.get("state");
  const res = await r.send(APP_ROUTES.callback + "?code=x&state=" + encodeURIComponent(state) + "&iss=" + encodeURIComponent("https://not-memberspark.example.test"));
  assert.equal(res.status, 400);
  assert.match(await res.text(), /This is not a sign-in return/);
});

test("a decline at the door is the kit's word outcome: no session and no refusal", async () => {
  const r = await rig();
  const started = await r.send("/auth/memberspark/sign-in?returnTo=/private");
  const state = new URL(started.headers.get("location")).searchParams.get("state");
  const res = await r.send(APP_ROUTES.callback + `?error=access_denied&state=${state}&iss=` + encodeURIComponent(r.fake.issuer));
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/private");
  assert.equal((await sessionsOf(r.db)).length, 0);
});
