// services: the audit read client (app-kit #151; MemberSpark service/src/auditstore.js
// at 7cff1db, GET /events). No network: fetch is injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { init } from "../index.js";

const LOGGING = { signatures: [], actions: { "sign-in": "personal" } };
const queue = { async send() {} };

function rig({ answer, read = {} } = {}) {
  const calls = [];
  const fetch = async (request, init) => {
    const req = request instanceof Request ? request : new Request(request, init);
    calls.push({ url: new URL(req.url), headers: req.headers, method: req.method });
    if (answer instanceof Error) throw answer;
    return answer ?? Response.json({ events: [{ id: 3 }, { id: 2 }], next: "2" });
  };
  const svc = init({ product: "example-app", log: { logging: LOGGING, queue, read: { url: "https://audit.example.test", key: "read-key-1", ...read } } }, { fetch, console: { error() {} } });
  return { svc, calls };
}

test("read asks GET /events with the bearer key and the acting account, and returns events and next", async () => {
  const { svc, calls } = rig();
  const out = await svc.log.read({ scope: "personal", account: "acct-1", actingAccount: "acct-1", limit: 20, before: "9" });
  assert.deepEqual(out, { events: [{ id: 3 }, { id: 2 }], next: "2" });
  const [c] = calls;
  assert.equal(c.method, "GET");
  assert.equal(c.url.pathname, "/events");
  assert.equal(c.url.searchParams.get("scope"), "personal");
  assert.equal(c.url.searchParams.get("account"), "acct-1");
  assert.equal(c.url.searchParams.get("limit"), "20");
  assert.equal(c.url.searchParams.get("before"), "9");
  assert.equal(c.headers.get("authorization"), "Bearer read-key-1");
  assert.equal(c.headers.get("x-audit-account"), "acct-1");
});

test("read carries the organization and admin filters", async () => {
  const { svc, calls } = rig();
  await svc.log.read({ scope: "organization", org: "org-1", actingAccount: "acct-9" });
  assert.equal(calls[0].url.searchParams.get("org"), "org-1");
  await svc.log.read({ scope: "all", actingAccount: "acct-9", product: "p", action: "sign-in", since: "2026-11-01T00:00:00Z", org: "o", account: "a" });
  const q = calls[1].url.searchParams;
  assert.deepEqual([q.get("product"), q.get("action"), q.get("since"), q.get("org"), q.get("account")], ["p", "sign-in", "2026-11-01T00:00:00Z", "o", "a"]);
});

test("read refuses a bad ask before any request", async () => {
  const { svc, calls } = rig();
  await assert.rejects(svc.log.read({ scope: "weird" }), TypeError);
  await assert.rejects(svc.log.read({ scope: "personal" }), TypeError);
  await assert.rejects(svc.log.read({ scope: "organization", org: "o" }), TypeError);
  await assert.rejects(svc.log.read({ scope: "all" }), TypeError);
  await assert.rejects(svc.log.read({ scope: "personal", account: "a", limit: 500 }), TypeError);
  assert.equal(calls.length, 0);
});

test("read throws AuditReadError with the status and the store's word, never the key", async () => {
  for (const status of [400, 401, 403, 405]) {
    const { svc } = rig({ answer: Response.json({ error: "not an admin of this organization" }, { status }) });
    const err = await svc.log.read({ scope: "personal", account: "a" }).catch((e) => e);
    assert.equal(err.name, "AuditReadError");
    assert.equal(err.status, status);
    assert.match(err.message, /not an admin of this organization/);
    assert.ok(!err.message.includes("read-key-1"));
  }
  const down = await rig({ answer: new TypeError("fetch failed") }).svc.log.read({ scope: "personal", account: "a" }).catch((e) => e);
  assert.equal(down.name, "AuditReadError");
  assert.equal(down.status, 0);
});

test("readAll follows next until the store has no more, up to max events", async () => {
  const pages = [{ events: [{ id: 5 }, { id: 4 }], next: "4" }, { events: [{ id: 3 }, { id: 2 }], next: "2" }, { events: [{ id: 1 }], next: null }];
  const seen = [];
  const fetch = async (request) => { seen.push(new URL(request.url).searchParams.get("before")); return Response.json(pages[seen.length - 1]); };
  const svc = init({ product: "p", log: { logging: LOGGING, queue, read: { url: "https://a.test", key: "k" } } }, { fetch, console: { error() {} } });
  assert.deepEqual((await svc.log.readAll({ scope: "personal", account: "a" })).map((e) => e.id), [5, 4, 3, 2, 1]);
  assert.deepEqual(seen, [null, "4", "2"]);
  seen.length = 0;
  assert.deepEqual((await svc.log.readAll({ scope: "personal", account: "a" }, { max: 3 })).map((e) => e.id), [5, 4, 3]);
});

test("a service binding stands in for the url", async () => {
  const calls = [];
  const binding = { async fetch(request) { calls.push(request); return Response.json({ events: [], next: null }); } };
  const svc = init({ product: "p", log: { logging: LOGGING, queue, read: { binding, key: "k" } } }, { console: { error() {} } });
  assert.deepEqual(await svc.log.read({ scope: "personal", account: "a" }), { events: [], next: null });
  assert.equal(new URL(calls[0].url).pathname, "/events");
});

test("init refuses a read block with no key, or with neither url nor binding", () => {
  const make = (read) => () => init({ product: "p", log: { logging: LOGGING, queue, read } }, { console: { error() {} } });
  assert.throws(make({ url: "https://a.test" }), /log\.read\.key/);
  assert.throws(make({ key: "k" }), /log\.read\.url/);
  assert.throws(make({ key: "k", url: "http://a.test" }), /https/);
});

test("with no read block, log.read says how to turn it on", async () => {
  const svc = init({ product: "p", log: { logging: LOGGING, queue } }, { console: { error() {} } });
  await assert.rejects(svc.log.read({ scope: "personal", account: "a" }), /log\.read/);
});
