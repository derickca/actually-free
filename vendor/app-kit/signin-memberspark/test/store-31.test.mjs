// app-kit #31: an app whose sessions live in its own table hands handle()
// its own store (options.store). The store owns its cookie: readCookie()
// and cookieLines() are part of the adapter contract. hooks.started(record,
// identity, grant) lets the app keep the access token, its own marks and
// extra cookies as each session starts. Invented people only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";
import { handle, finishFirstVisit, currentSession, APP_ROUTES } from "../handle.js";
import { adapterContract, checkAdapter } from "../../signin-shared/adapter-contract.js";
import { readCookie } from "../../signin-shared/html.js";
import { d1 } from "../../signin-shared/test/d1-stand-in.mjs";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/memberspark/callback";
const SEAL = crypto.randomUUID() + crypto.randomUUID();
const MIGRATIONS = new URL("../../signin-shared/migrations/", import.meta.url);

// An app's own store: its table is test_logins, not the kit's, it keeps
// two columns of its own, and its cookie is tp_login carrying "tp." + id.
const KIT = ["id", "account_id", "sub", "sid", "method", "shared", "created_at", "last_seen_at", "expires_at", "fresh_at", "acting_token", "ops"];
const OWN = ["access_token", "viewer"];
const TABLE = `CREATE TABLE test_logins (${[...KIT, ...OWN].map((c) => (c === "id" ? "id TEXT PRIMARY KEY" : c)).join(", ")})`;

function appStore(db) {
  const fromRow = (row) => {
    if (!row) return null;
    const out = {};
    for (const c of KIT) out[c] = row[c] ?? null;
    out.shared = row.shared === 1;
    out.ops = row.ops == null ? null : JSON.parse(row.ops);
    return out;
  };
  return {
    async create(record) {
      const cols = [...KIT, ...OWN];
      const values = cols.map((c) => (c === "shared" ? (record.shared ? 1 : 0) : c === "ops" ? (record.ops == null ? null : JSON.stringify(record.ops)) : record[c] ?? null));
      await db.prepare(`INSERT INTO test_logins (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).bind(...values).run();
    },
    async get(id) { return fromRow(await db.prepare("SELECT * FROM test_logins WHERE id = ?").bind(id).first()); },
    async touch(id, at) {
      await db.prepare("UPDATE test_logins SET expires_at = CASE WHEN shared = 1 THEN expires_at + (? - last_seen_at) ELSE expires_at END, last_seen_at = ? WHERE id = ? AND ? > last_seen_at").bind(at, at, id, at).run();
    },
    async end(id) { return (await db.prepare("DELETE FROM test_logins WHERE id = ?").bind(id).run()).meta.changes; },
    async endBySid(sid) { return sid == null ? 0 : (await db.prepare("DELETE FROM test_logins WHERE sid = ?").bind(sid).run()).meta.changes; },
    async endBySub(sub) { return sub == null ? 0 : (await db.prepare("DELETE FROM test_logins WHERE sub = ?").bind(sub).run()).meta.changes; },
    async endAllForAccount(a) { return (await db.prepare("DELETE FROM test_logins WHERE account_id = ?").bind(a).run()).meta.changes; },
    async readCookie(request) {
      const v = readCookie(request, "tp_login");
      return v && v.startsWith("tp.") ? v.slice(3) : null;
    },
    async cookieLines(record, now) {
      if (!record) return ["tp_login=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0"];
      const base = `tp_login=tp.${record.id}; Path=/; HttpOnly; Secure; SameSite=Strict`;
      return [record.shared ? base : `${base}; Max-Age=${Math.max(0, record.expires_at - now)}`];
    },
  };
}

async function freshDb() {
  const db = d1();
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
  await db.exec(TABLE);
  return db;
}

adapterContract(test, async () => appStore(await freshDb()), "an app's own store (test_logins)");

test("the app's own store passes the contract with no failures", async () => {
  assert.deepEqual(await checkAdapter(async () => appStore(await freshDb())), []);
});

async function rig({ accounts = { "person-1": "acct-1" }, started, now } = {}) {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT, issuer: fake.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const db = await freshDb();
  const store = appStore(db);
  const seen = [];
  const hooks = {
    account: async (identity) => accounts[identity.sub] ?? null,
    firstVisit: async () => new Response("join page", { status: 200 }),
    pages: { productName: "Test Product" },
    ...(started ? { started: async (...args) => { seen.push(args); return started(...args); } } : {}),
  };
  const options = { kit, db, secret: SEAL, store, ...(now ? { now } : {}) };
  const jar = new Map();
  const keep = (res) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      if (pair.slice(i + 1).trim() === "" || attrs.some((a) => /max-age=0\b/i.test(a.trim()))) jar.delete(name);
      else jar.set(name, pair.slice(i + 1).trim());
    }
    return res;
  };
  const cookie = () => [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
  const req = (p, init = {}) => new Request(PRODUCT + p, { ...init, headers: { cookie: cookie(), ...(init.headers || {}) } });
  const send = async (p, init) => keep(await handle(req(p, init), {}, { waitUntil() {} }, hooks, options));
  async function journey(start = APP_ROUTES.signIn + "?returnTo=/private") {
    const started = await send(start);
    const authorize = new URL(started.headers.get("location"));
    authorize.searchParams.set("fake_sub", "person-1");
    const door = await fake.fetch(new Request(authorize.toString()));
    const back = new URL(door.headers.get("location"));
    return send(back.pathname + back.search);
  }
  const rows = async (table) => (await db.prepare(`SELECT * FROM ${table}`).all()).results;
  return { fake, db, store, hooks, options, jar, cookie, req, send, journey, rows, seen, keep };
}

test("handle() with options.store keeps the session in the app's table, under the app's cookie", async () => {
  const r = await rig();
  const answer = await r.journey();
  assert.equal(answer.status, 302);
  const [login] = await r.rows("test_logins");
  assert.equal(login.account_id, "acct-1");
  assert.equal((await r.rows("app_kit_sessions")).length, 0, "nothing in the kit's own table");
  assert.equal(r.jar.get("tp_login"), "tp." + login.id);
  assert.equal(r.jar.has("app_session"), false);
  const session = await currentSession(r.req("/private"), r.options);
  assert.equal(session.id, login.id);
});

test("sign-out ends the app's session through its store and clears the app's cookie", async () => {
  const r = await rig();
  await r.journey();
  const out = await r.send(APP_ROUTES.signOut, { method: "POST", headers: { origin: PRODUCT } });
  assert.equal(out.status, 303);
  assert.ok(out.headers.getSetCookie().some((l) => /^tp_login=;.*Max-Age=0/.test(l)));
  assert.equal((await r.rows("test_logins")).length, 0);
  assert.equal(await currentSession(r.req("/private"), r.options), null);
});

test("a new sign-in ends the session the app's cookie named", async () => {
  const r = await rig();
  await r.journey();
  const [first] = await r.rows("test_logins");
  await r.journey();
  const left = await r.rows("test_logins");
  assert.equal(left.length, 1);
  assert.notEqual(left[0].id, first.id);
});

test("hooks.started keeps the access token and the app's marks, and adds its cookies", async () => {
  const r = await rig({
    started: (record, identity, grant) => ({
      columns: { access_token: grant.access_token, viewer: identity.sub === "person-1" ? 1 : 0 },
      setCookie: ["gs_in=1; Path=/; Secure; SameSite=Lax"],
    }),
  });
  const answer = await r.journey();
  const [login] = await r.rows("test_logins");
  assert.equal(r.seen.length, 1);
  const [record, identity, grant] = r.seen[0];
  assert.equal(record.account_id, "acct-1");
  assert.equal(identity.sub, "person-1");
  assert.equal(typeof grant.access_token, "string");
  assert.ok(grant.access_token.length > 0);
  assert.equal(login.access_token, grant.access_token);
  assert.equal(login.viewer, 1);
  assert.ok(answer.headers.getSetCookie().includes("gs_in=1; Path=/; Secure; SameSite=Lax"));
});

test("hooks.started may shorten a session, and its cookie follows", async () => {
  const at = 1_900_000_000;
  const r = await rig({ now: () => at * 1000, started: (record) => ({ columns: { expires_at: at + 15 * 60 } }) });
  const answer = await r.journey();
  const [login] = await r.rows("test_logins");
  assert.equal(login.expires_at, at + 15 * 60);
  assert.ok(answer.headers.getSetCookie().some((l) => l.startsWith("tp_login=") && /Max-Age=900\b/.test(l)));
});

test("hooks.started may not lengthen a session or change the kit's own fields", async () => {
  for (const columns of [{ expires_at: 9_999_999_999 }, { account_id: "acct-other" }, { shared: false, id: "mine" }]) {
    const r = await rig({ started: () => ({ columns }) });
    await assert.rejects(r.journey(), /started/, JSON.stringify(columns));
    assert.equal((await r.rows("test_logins")).length, 0, JSON.stringify(columns));
  }
});

test("a first visit keeps the grant until the joining screen finishes, then started has it", async () => {
  const r = await rig({ accounts: {}, started: (record, identity, grant) => ({ columns: { access_token: grant?.access_token ?? null } }) });
  const answer = await r.journey();
  assert.equal(await answer.text(), "join page");
  const done = r.keep(await finishFirstVisit(r.req("/join", { method: "POST" }), "acct-new", r.hooks, r.options));
  assert.equal(done.status, 303);
  const [login] = await r.rows("test_logins");
  assert.equal(login.account_id, "acct-new");
  assert.equal(typeof login.access_token, "string");
  assert.equal(r.jar.get("tp_login"), "tp." + login.id);
});

test("without options.store handle() keeps the D1 store and the app_session cookie", async () => {
  const r = await rig();
  const options = { ...r.options };
  delete options.store;
  const answer = await handle(r.req(APP_ROUTES.signIn + "?returnTo=/x"), {}, {}, r.hooks, options);
  assert.equal(answer.status, 302);
  assert.equal((await currentSession(new Request(PRODUCT + "/", { headers: { cookie: "app_session=nobody" } }), options)), null);
});
