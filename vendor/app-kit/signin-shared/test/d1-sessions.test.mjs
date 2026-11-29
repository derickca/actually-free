// The D1 adapter passes the adapter contract, and the contract catches a
// broken adapter (spec 01 "The store adapter").
import test from "node:test";
import assert from "node:assert/strict";
import { d1 } from "./d1-stand-in.mjs";
import { MIGRATIONS, migrate } from "./migrations.mjs";
import { d1SessionStore } from "../d1-sessions.js";
import { adapterContract, checkAdapter } from "../adapter-contract.js";

async function makeD1Store() {
  return d1SessionStore(await migrate(d1()));
}

adapterContract(test, makeD1Store, "D1");

test("the migrations make app_kit_sessions with every field in the record", async () => {
  const db = await migrate(d1());
  const cols = (await db.prepare("PRAGMA table_info(app_kit_sessions)").all()).results.map((c) => c.name);
  assert.deepEqual(cols.sort(), ["account_id", "acting_token", "created_at", "expires_at", "fresh_at", "id", "last_seen_at", "method", "ops", "shared", "sid", "sub"]);
});

// app-kit #32: an app's own sessions table (GrabASpot's Better Auth one)
// is never the kit's: the migrations leave it alone and the store never reads it.
test("an app's own sessions table is left alone, and the D1 store keeps to app_kit_sessions", async () => {
  const db = d1();
  await db.exec("CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, ms_sid TEXT)");
  await db.exec("INSERT INTO sessions (token, user_id, ms_sid) VALUES ('tok-test', 'user-test', 'sid-test')");
  await migrate(db);
  const store = d1SessionStore(db);
  await store.create({ id: "k-1", account_id: "acct-test", sub: null, sid: "sid-test", method: "page", shared: false, created_at: 1, last_seen_at: 1, expires_at: 9, fresh_at: null, acting_token: null, ops: null });
  assert.equal((await store.get("k-1")).account_id, "acct-test");
  await store.endBySid("sid-test");
  const theirs = (await db.prepare("SELECT * FROM sessions").all()).results.map((row) => ({ ...row }));
  assert.deepEqual(theirs, [{ token: "tok-test", user_id: "user-test", ms_sid: "sid-test" }]);
  const cols = (await db.prepare("PRAGMA table_info(sessions)").all()).results.map((c) => c.name);
  assert.deepEqual(cols, ["token", "user_id", "ms_sid"]);
});

test("no migration makes, indexes, drops, alters or writes a table named sessions", () => {
  for (const sql of MIGRATIONS) {
    assert.doesNotMatch(sql, /\bCREATE\s+(TABLE|INDEX)\b[^;]*\b(ON\s+|EXISTS\s+|TABLE\s+)sessions\b/i);
    assert.doesNotMatch(sql, /\b(DROP|ALTER)\s+TABLE\s+(IF\s+EXISTS\s+)?sessions\b/i);
    assert.doesNotMatch(sql, /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+sessions\b/i);
  }
});

test("the contract catches a store that cannot end a session by sid (not revocable)", async () => {
  const failures = await checkAdapter(async () => {
    const real = await makeD1Store();
    return { ...real, endBySid: async () => 0 };
  });
  assert.ok(failures.some((f) => /endBySid/.test(f)), failures.join("\n"));
});

test("the contract catches a store that cannot end a person's sessions by sub (app-kit #33)", async () => {
  const failures = await checkAdapter(async () => {
    const real = await makeD1Store();
    return { ...real, endBySub: async () => 0 };
  });
  assert.ok(failures.some((f) => /endBySub/.test(f)), failures.join("\n"));
});

test("the contract catches a store that cannot end one session by id (app-kit #12)", async () => {
  const failures = await checkAdapter(async () => {
    const real = await makeD1Store();
    return { ...real, end: async () => 0 };
  });
  assert.ok(failures.some((f) => /end\(id\)/.test(f)), failures.join("\n"));
});

test("the contract catches a store that loses a field on the round trip", async () => {
  const failures = await checkAdapter(async () => {
    const real = await makeD1Store();
    return {
      ...real,
      async get(id) { const r = await real.get(id); return r && { ...r, ops: null }; },
    };
  });
  assert.ok(failures.some((f) => /round trip/.test(f)), failures.join("\n"));
});

test("the contract passes the D1 store with no failures", async () => {
  assert.deepEqual(await checkAdapter(makeD1Store), []);
});

// app-kit #31: the store owns its cookie. readCookie(request) gives the key
// its get() takes, and cookieLines(record, now) writes it (null clears it).
test("the contract catches a store whose cookie does not lead back to its session", async () => {
  const failures = await checkAdapter(async () => ({ ...(await makeD1Store()), readCookie: async () => null }));
  assert.ok(failures.some((f) => /cookie/.test(f)), failures.join("\n"));
});

test("the contract catches a shared session's cookie that outlives the browser", async () => {
  const failures = await checkAdapter(async () => {
    const real = await makeD1Store();
    return { ...real, cookieLines: async (record) => [`app_session=${record?.id ?? ""}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`] };
  });
  assert.ok(failures.some((f) => /shared/.test(f)), failures.join("\n"));
});

test("the contract catches a store that cannot clear its cookie", async () => {
  const failures = await checkAdapter(async () => {
    const real = await makeD1Store();
    return { ...real, cookieLines: async (record, now) => (record ? real.cookieLines(record, now) : []) };
  });
  assert.ok(failures.some((f) => /clear/.test(f)), failures.join("\n"));
});

test("the contract catches a store with no cookie calls", async () => {
  const failures = await checkAdapter(async () => {
    const { readCookie, cookieLines, ...rest } = await makeD1Store();
    return rest;
  });
  assert.ok(failures.some((f) => /readCookie|cookieLines/.test(f)), failures.join("\n"));
});

test("the D1 store's cookie is app_session unless the app names another", async () => {
  const db = await migrate(d1());
  const plain = d1SessionStore(db);
  const record = { id: "c-name", shared: false, expires_at: 2_000 };
  assert.deepEqual(await plain.cookieLines(record, 1_000), ["app_session=c-name; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=1000"]);
  assert.deepEqual(await plain.cookieLines(null, 1_000), ["app_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"]);
  assert.equal(await plain.readCookie(new Request("https://app.test/", { headers: { cookie: "x=1; app_session=c-name" } })), "c-name");
  const named = d1SessionStore(db, { cookieName: "my_app" });
  assert.equal(await named.readCookie(new Request("https://app.test/", { headers: { cookie: "app_session=c-name" } })), null);
  assert.match((await named.cookieLines(record, 1_000))[0], /^my_app=c-name;/);
});

test("the migrations index app_kit_sessions by sub, for endBySub (app-kit #33)", async () => {
  const db = await migrate(d1());
  const indexes = (await db.prepare("PRAGMA index_list(app_kit_sessions)").all()).results.map((i) => i.name);
  const bySub = [];
  for (const name of indexes) {
    const cols = (await db.prepare(`PRAGMA index_info(${name})`).all()).results.map((c) => c.name);
    if (cols.length === 1 && cols[0] === "sub") bySub.push(name);
  }
  assert.equal(bySub.length, 1, indexes.join(", "));
});
