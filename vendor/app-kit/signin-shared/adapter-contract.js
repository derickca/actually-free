// app-kit signin-shared: the contract every session store must pass
// (spec 01, "The store adapter"). The kit's D1 store passes it, and an
// app that keeps sessions in its own store runs it against that store:
//
//   import test from "node:test";
//   import { adapterContract } from "./signin-shared/adapter-contract.js";
//   adapterContract(test, async () => myStore(freshDatabase()), "my store");
//
// makeStore returns a new, empty store each call. checkAdapter(makeStore)
// returns the list of failures instead, empty when the store passes.
//
// The store owns its cookie (app-kit #31): readCookie(request) gives the
// key its get() takes, or null; cookieLines(record, now) gives the
// Set-Cookie lines that name the record, and cookieLines(null, now) the
// lines that clear them. Either may be async. A store may keep fields of
// its own beside the record's; get() gives back at least every field the
// record had.

import { newSession } from "./sessions.js";

const NOW = 1_800_000_000;

function session(over) {
  return newSession({ method: "page", shared: false, now: NOW, ...over });
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Every field of want, as want has it; a store's own extra fields are its own.
function holds(got, want) {
  return !!got && Object.keys(want).every((k) => same(got[k], want[k]));
}

// The request a browser sends back after these Set-Cookie lines.
function sentBack(lines) {
  const pairs = [];
  for (const line of lines) {
    const [pair, ...attrs] = line.split(";");
    const i = pair.indexOf("=");
    if (i <= 0 || pair.slice(i + 1).trim() === "" || attrs.some((a) => /^\s*max-age=0\s*$/i.test(a))) continue;
    pairs.push(pair.trim());
  }
  return new Request("https://store-contract.test/", { headers: pairs.length ? { cookie: pairs.join("; ") } : {} });
}

function lasts(line) {
  return /;\s*(max-age|expires)=/i.test(line);
}

const CASES = [
  ["create then get gives back every field (round trip)", async (store, fail) => {
    const r = session({ id: "c-round", account_id: "acct-test-ada", sub: "sub-test-1", sid: "sid-test-1", method: "popup", acting_token: "sealed.test.token", ops: { standing: "member", covers: ["test"] } });
    r.fresh_at = NOW - 5;
    await store.create(r);
    const got = await store.get("c-round");
    if (!holds(got, r)) fail(`round trip: got ${JSON.stringify(got)}, wanted ${JSON.stringify(r)}`);
    const shared = session({ id: "c-shared", account_id: "acct-test-ada", method: "passkey", shared: true });
    await store.create(shared);
    const gotShared = await store.get("c-shared");
    if (!holds(gotShared, shared)) fail(`round trip: shared session came back as ${JSON.stringify(gotShared)}`);
  }],
  ["get of an unknown id is null", async (store, fail) => {
    const got = await store.get("c-nobody");
    if (got !== null) fail(`get: unknown id gave ${JSON.stringify(got)}, wanted null`);
  }],
  ["touch moves last_seen_at and leaves a not-shared expiry alone", async (store, fail) => {
    const r = session({ id: "c-touch", account_id: "acct-test-ada" });
    await store.create(r);
    await store.touch("c-touch", NOW + 100);
    const got = await store.get("c-touch");
    if (got?.last_seen_at !== NOW + 100) fail(`touch: last_seen_at is ${got?.last_seen_at}, wanted ${NOW + 100}`);
    if (got?.expires_at !== r.expires_at) fail(`touch: a not-shared session's expires_at moved to ${got?.expires_at}`);
  }],
  ["touch slides a shared session's idle window", async (store, fail) => {
    const r = session({ id: "c-idle", account_id: "acct-test-ada", shared: true });
    await store.create(r);
    await store.touch("c-idle", NOW + 600);
    const got = await store.get("c-idle");
    if (got?.expires_at !== r.expires_at + 600) fail(`touch: a shared session's expires_at is ${got?.expires_at}, wanted ${r.expires_at + 600}`);
  }],
  ["end(id) ends that one session and no others", async (store, fail) => {
    await store.create(session({ id: "c-e1", account_id: "acct-test-ada" }));
    await store.create(session({ id: "c-e2", account_id: "acct-test-ada" }));
    await store.end("c-e1");
    if ((await store.get("c-e1")) !== null) fail("end(id): the session is still there");
    if ((await store.get("c-e2")) === null) fail("end(id): ended another session of the same account");
  }],
  ["endBySid ends that centre session's sessions and no others", async (store, fail) => {
    await store.create(session({ id: "c-s1", account_id: "acct-test-ada", sid: "sid-test-a" }));
    await store.create(session({ id: "c-s2", account_id: "acct-test-bo", sid: "sid-test-a" }));
    await store.create(session({ id: "c-s3", account_id: "acct-test-ada", sid: "sid-test-b" }));
    await store.create(session({ id: "c-s4", account_id: "acct-test-ada" }));
    await store.endBySid("sid-test-a");
    if ((await store.get("c-s1")) !== null || (await store.get("c-s2")) !== null) fail("endBySid: a session with that sid is still there");
    if ((await store.get("c-s3")) === null) fail("endBySid: ended a session with another sid");
    await store.endBySid(null);
    if ((await store.get("c-s4")) === null) fail("endBySid: a null sid ended a local session");
  }],
  ["endBySub ends that person's sessions and no others (app-kit #33)", async (store, fail) => {
    if (typeof store.endBySub !== "function") { fail("endBySub: the store has no endBySub(sub)"); return; }
    await store.create(session({ id: "c-u1", account_id: "acct-test-ada", sub: "sub-test-a", sid: "sid-test-u1" }));
    await store.create(session({ id: "c-u2", account_id: "acct-test-ada", sub: "sub-test-a", sid: "sid-test-u2" }));
    await store.create(session({ id: "c-u3", account_id: "acct-test-ada", sub: "sub-test-b", sid: "sid-test-u3" }));
    await store.create(session({ id: "c-u4", account_id: "acct-test-ada" }));
    await store.endBySub("sub-test-a");
    if ((await store.get("c-u1")) !== null || (await store.get("c-u2")) !== null) fail("endBySub: a session with that sub is still there");
    if ((await store.get("c-u3")) === null) fail("endBySub: ended a session with another sub");
    await store.endBySub(null);
    if ((await store.get("c-u4")) === null) fail("endBySub: a null sub ended a local session");
  }],
  ["endAllForAccount ends that account's sessions and no others", async (store, fail) => {
    await store.create(session({ id: "c-a1", account_id: "acct-test-ada", sid: "sid-test-c" }));
    await store.create(session({ id: "c-a2", account_id: "acct-test-ada", shared: true }));
    await store.create(session({ id: "c-a3", account_id: "acct-test-bo" }));
    await store.endAllForAccount("acct-test-ada");
    if ((await store.get("c-a1")) !== null || (await store.get("c-a2")) !== null) fail("endAllForAccount: a session of that account is still there");
    if ((await store.get("c-a3")) === null) fail("endAllForAccount: ended another account's session");
  }],
  ["the cookie it writes leads back to the session (readCookie of cookieLines)", async (store, fail) => {
    if (typeof store.readCookie !== "function" || typeof store.cookieLines !== "function") {
      fail("cookie: the store has no readCookie(request) or cookieLines(record, now)");
      return;
    }
    const r = session({ id: "c-cookie", account_id: "acct-test-ada", sid: "sid-test-k" });
    await store.create(r);
    const lines = await store.cookieLines(r, NOW);
    if (!Array.isArray(lines) || lines.length === 0) { fail(`cookie: cookieLines gave ${JSON.stringify(lines)}, wanted Set-Cookie lines`); return; }
    const key = await store.readCookie(sentBack(lines));
    if (!holds(await store.get(key), r)) fail(`cookie: the cookie it wrote reads back as ${JSON.stringify(key)}, which is not the session`);
    if ((await store.readCookie(new Request("https://store-contract.test/", { headers: { cookie: "someone_else=1" } }))) != null) {
      fail("cookie: readCookie found a session in a request without the store's cookie");
    }
    if ((await store.readCookie(new Request("https://store-contract.test/"))) != null) fail("cookie: readCookie found a session in a request with no cookie");
  }],
  ["a shared session's cookie ends with the browser, a not-shared one carries its length", async (store, fail) => {
    if (typeof store.cookieLines !== "function") { fail("cookie: the store has no cookieLines(record, now)"); return; }
    const shared = session({ id: "c-cs", account_id: "acct-test-ada", shared: true });
    const lines = await store.cookieLines(shared, NOW);
    if (lines.some(lasts)) fail(`cookie: a shared session's cookie outlives the browser: ${lines.join(" | ")}`);
    const kept = session({ id: "c-ck", account_id: "acct-test-ada" });
    if (!(await store.cookieLines(kept, NOW)).some(lasts)) fail("cookie: a not-shared session's cookie carries no Max-Age or Expires");
  }],
  ["cookieLines(null) clears the cookie", async (store, fail) => {
    if (typeof store.cookieLines !== "function" || typeof store.readCookie !== "function") { fail("cookie: the store has no cookie calls to clear with"); return; }
    const r = session({ id: "c-clear", account_id: "acct-test-ada" });
    await store.create(r);
    const set = await store.cookieLines(r, NOW);
    const cleared = await store.cookieLines(null, NOW);
    const names = (lines) => new Set(lines.map((l) => l.split("=")[0].trim()));
    const clearing = cleared.filter((l) => /;\s*max-age=0\s*(;|$)/i.test(l));
    if (![...names(set)].every((n) => names(clearing).has(n))) fail(`cookie: cookieLines(null) does not clear ${[...names(set)].join(", ")}: ${JSON.stringify(cleared)}`);
  }],
];

export async function checkAdapter(makeStore) {
  const failures = [];
  for (const [name, run] of CASES) {
    try {
      await run(await makeStore(), (msg) => failures.push(msg));
    } catch (e) {
      failures.push(`${name}: threw ${e?.message ?? e}`);
    }
  }
  return failures;
}

export function adapterContract(test, makeStore, label = "store") {
  for (const [name, run] of CASES) {
    test(`${label} adapter contract: ${name}`, async () => {
      const failures = [];
      await run(await makeStore(), (msg) => failures.push(msg));
      if (failures.length) throw new Error(failures.join("\n"));
    });
  }
}
