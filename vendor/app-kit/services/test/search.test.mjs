// services/search: search.notify(urls) sends on search-discovery's road
// (spec 02, "services/search"), up to 10,000 URLs a call, drops a URL
// already sent that day (the day's list in the app's D1), checks the
// app's <key>.txt answers first, and tells a failure once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { init, memorySent } from "../index.js";
import { d1 } from "./d1.mjs";

const HOST = "dinnertips.test";
const KEY = "0123456789abcdef0123456789abcdef";
const DAY = Date.UTC(2026, 10, 29, 12);
const page = (n) => `https://${HOST}/tips/${n}`;
const count = (db) => db.raw.prepare("SELECT count(*) AS n FROM search_sent").get().n;

function world({ answer = 200, keyFile = { status: 200, body: KEY }, now = () => DAY, sent } = {}) {
  const calls = [];
  const problems = [];
  const db = sent ? undefined : d1();
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: init.body, headers: init.headers });
    if (String(url) === `https://${HOST}/${KEY}.txt`) {
      if (keyFile instanceof Error) throw keyFile;
      return new Response(keyFile.body, { status: keyFile.status });
    }
    if (String(url) === "https://api.indexnow.org/indexnow") {
      if (answer instanceof Error) throw answer;
      return new Response("", { status: answer });
    }
    throw new Error(`reached outside the test: ${url}`);
  };
  const svc = init({ product: "dinnertips", search: { key: KEY, host: HOST, db, sent, problem: (p) => problems.push(p) } }, { fetch, now });
  const posts = () => calls.filter((c) => c.method === "POST").map((c) => JSON.parse(c.body));
  return { svc, calls, posts, problems, db };
}

test("notify posts search-discovery's payload to api.indexnow.org after the key file answers", async () => {
  const w = world();
  const out = await w.svc.search.notify([page(1), page(2)]);
  assert.deepEqual(out, { ok: true, status: 200, sent: 2, dropped: 0 });
  assert.equal(w.calls[0].url, `https://${HOST}/${KEY}.txt`);
  assert.equal(w.calls[0].method, "GET");
  const post = w.calls[1];
  assert.equal(post.url, "https://api.indexnow.org/indexnow");
  assert.equal(new Headers(post.headers).get("content-type"), "application/json; charset=utf-8");
  assert.deepEqual(JSON.parse(post.body), { host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: [page(1), page(2)] });
  assert.deepEqual(w.problems, []);
});

test("a 202 is accepted too", async () => {
  const w = world({ answer: 202 });
  assert.deepEqual(await w.svc.search.notify([page(1)]), { ok: true, status: 202, sent: 1, dropped: 0 });
});

test("a URL already sent today is dropped, kept in D1 one row per URL; a new day sends it again", async () => {
  let now = DAY;
  const w = world({ now: () => now });
  await w.svc.search.notify([page(1), page(2)]);
  const again = await w.svc.search.notify([page(2), page(3), page(3)]);
  assert.deepEqual(again, { ok: true, status: 200, sent: 1, dropped: 2 });
  assert.deepEqual(w.posts()[1].urlList, [page(3)]);
  const rows = w.db.raw.prepare("SELECT day, url FROM search_sent ORDER BY url").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [1, 2, 3].map((n) => ({ day: "2026-11-29", url: page(n) })));

  const allSent = await w.svc.search.notify([page(1)]);
  assert.deepEqual(allSent, { ok: true, status: 0, sent: 0, dropped: 1 });
  assert.equal(w.calls.length, 4, "nothing left to send sends nothing, and fetches no key file");

  now = DAY + 24 * 3600 * 1000;
  assert.deepEqual(await w.svc.search.notify([page(1)]), { ok: true, status: 200, sent: 1, dropped: 0 });
  const left = w.db.raw.prepare("SELECT day, url FROM search_sent").all().map((r) => ({ ...r }));
  assert.deepEqual(left, [{ day: "2026-11-30", url: page(1) }], "yesterday's list is cleared");
});

test("up to 10,000 URLs a call; more throws and sends nothing", async () => {
  const w = world();
  const many = Array.from({ length: 10_000 }, (_, i) => page(i));
  assert.equal((await w.svc.search.notify(many)).sent, 10_000);
  assert.equal(count(w.db), 10_000);
  const w2 = world();
  await assert.rejects(w2.svc.search.notify([...many, page("x")]), /10,000/);
  assert.equal(w2.calls.length, 0);
});

test("a URL off the app's host, or not https, throws and sends nothing", async () => {
  const w = world();
  await assert.rejects(w.svc.search.notify([page(1), "https://other.test/a"]), /dinnertips\.test/);
  await assert.rejects(w.svc.search.notify([`http://${HOST}/a`]), /https/);
  await assert.rejects(w.svc.search.notify("not a list"), TypeError);
  assert.equal(w.calls.length, 0);
});

for (const [name, keyFile] of [
  ["missing", { status: 404, body: "no" }],
  ["wrong", { status: 200, body: "another-key" }],
  ["unreachable", new Error("down")],
]) {
  test(`a ${name} key file sends nothing and is told once as search_notify_failed`, async () => {
    const w = world({ keyFile });
    const out = await w.svc.search.notify([page(1), page(2)]);
    const status = keyFile instanceof Error ? 0 : keyFile.status;
    assert.deepEqual(out, { ok: false, status, error: "key_file", sent: 0, dropped: 0 });
    assert.equal(w.posts().length, 0);
    assert.deepEqual(w.problems, [{ code: "search_notify_failed", product: "dinnertips", host: HOST, reason: "key_file", status, count: 2, at: new Date(DAY).toISOString() }]);
    assert.equal(count(w.db), 0);
  });
}

for (const [answer, reason] of [[422, "refused"], [429, "refused"], [500, "refused"], [new Error("down"), "unreachable"]]) {
  test(`an IndexNow answer of ${answer instanceof Error ? "none" : answer} is told once, records nothing, and a retry sends again`, async () => {
    const w = world({ answer });
    const out = await w.svc.search.notify([page(1)]);
    assert.deepEqual(out, { ok: false, status: answer instanceof Error ? 0 : answer, error: reason, sent: 0, dropped: 0 });
    assert.equal(w.problems.length, 1);
    assert.equal(w.problems[0].code, "search_notify_failed");
    assert.equal(w.problems[0].reason, reason);
    assert.equal(count(w.db), 0);
    await w.svc.search.notify([page(1)]);
    assert.equal(w.posts().length, 2, "an unsent URL is not on the day's list");
  });
}

test("a problem hook that throws does not hide the failure", async () => {
  const svc = init({ product: "dinnertips", search: { key: KEY, host: HOST, db: d1(), problem: () => { throw new Error("log down"); } } },
    { fetch: async (u) => String(u).endsWith(".txt") ? new Response(KEY) : new Response("", { status: 500 }), now: () => DAY });
  assert.deepEqual(await svc.search.notify([page(1)]), { ok: false, status: 500, error: "refused", sent: 0, dropped: 0 });
});

test("the D1 day's list is read once a call, however many URLs", async () => {
  const w = world();
  const prepare = w.db.prepare;
  const selects = [];
  w.db.prepare = (sql) => { if (/^SELECT/.test(sql)) selects.push(sql); return prepare(sql); };
  await w.svc.search.notify(Array.from({ length: 500 }, (_, i) => page(i)));
  await w.svc.search.notify(Array.from({ length: 501 }, (_, i) => page(i)));
  assert.equal(selects.length, 2);
  assert.deepEqual(w.posts().map((p) => p.urlList), [Array.from({ length: 500 }, (_, i) => page(i)), [page(500)]]);
});

test("a build step with no database passes memorySent(): repeats in one run are dropped, a new day sends again", async () => {
  let now = DAY;
  const w = world({ now: () => now, sent: memorySent() });
  assert.deepEqual(await w.svc.search.notify([page(1), page(2)]), { ok: true, status: 200, sent: 2, dropped: 0 });
  assert.deepEqual(await w.svc.search.notify([page(2), page(3)]), { ok: true, status: 200, sent: 1, dropped: 1 });
  assert.deepEqual(await w.svc.search.notify([page(1)]), { ok: true, status: 0, sent: 0, dropped: 1 });
  now = DAY + 24 * 3600 * 1000;
  assert.deepEqual(await w.svc.search.notify([page(1)]), { ok: true, status: 200, sent: 1, dropped: 0 });
  assert.deepEqual(w.posts().map((p) => p.urlList), [[page(1), page(2)], [page(3)], [page(1)]]);
});

test("memorySent() records nothing for a failed send, so a retry sends again", async () => {
  const w = world({ answer: 500, sent: memorySent() });
  assert.equal((await w.svc.search.notify([page(1)])).ok, false);
  assert.equal((await w.svc.search.notify([page(1)])).ok, false);
  assert.equal(w.posts().length, 2);
});

test("any sent store works: has(url, day) for each fresh URL, add(urls, day) only for an accepted batch", async () => {
  const log = [];
  const sent = {
    has: async (url, day) => { log.push(["has", url, day]); return url === page(9); },
    add: async (urls, day) => { log.push(["add", urls, day]); },
  };
  const w = world({ sent });
  assert.deepEqual(await w.svc.search.notify([page(1), page(9), page(1)]), { ok: true, status: 200, sent: 1, dropped: 2 });
  assert.deepEqual(log, [["has", page(1), "2026-11-29"], ["has", page(9), "2026-11-29"], ["add", [page(1)], "2026-11-29"]]);
  const refused = world({ answer: 429, sent: { has: () => false, add: () => { throw new Error("added a refused batch"); } } });
  assert.equal((await refused.svc.search.notify([page(1)])).error, "refused");
});

test("init needs search's key, host, db and problem hook", () => {
  const base = { key: KEY, host: HOST, db: d1(), problem: () => {} };
  for (const drop of ["key", "host", "db", "problem"]) {
    const search = { ...base };
    delete search[drop];
    assert.throws(() => init({ product: "dinnertips", search }), new RegExp(`search\\.${drop}`));
  }
  assert.throws(() => init({ product: "dinnertips", search: { ...base, host: "https://dinnertips.test" } }), /search\.host/);
  assert.equal(init({ product: "dinnertips" }).search, undefined);
});

test("a sent store stands in for db; a store missing has or add throws", () => {
  const base = { key: KEY, host: HOST, problem: () => {} };
  assert.equal(typeof init({ product: "dinnertips", search: { ...base, sent: memorySent() } }).search.notify, "function");
  assert.throws(() => init({ product: "dinnertips", search: base }), /search\.db.*search\.sent/);
  for (const sent of [{ has: () => false }, { add: () => {} }, {}, "memory"]) {
    assert.throws(() => init({ product: "dinnertips", search: { ...base, sent } }), /search\.sent/);
  }
});

test("keyFileAttempts waits keyFileWaitMs between tries while a fresh deploy's key file propagates (#108)", async () => {
  const calls = [];
  const waits = [];
  const problems = [];
  let tries = 0;
  const fetch = async (url, init = {}) => {
    calls.push(String(url));
    if (String(url).endsWith(".txt")) return ++tries < 3 ? new Response("not yet", { status: 404 }) : new Response(KEY, { status: 200 });
    return new Response("", { status: 200 });
  };
  const svc = init({ product: "writers-atlas", search: { key: KEY, host: HOST, sent: memorySent(), problem: (p) => problems.push(p), keyFileAttempts: 5, keyFileWaitMs: 2000 } },
    { fetch, now: () => DAY, sleep: async (ms) => { waits.push(ms); } });
  const out = await svc.search.notify([page(1)]);
  assert.deepEqual(out, { ok: true, status: 200, sent: 1, dropped: 0 });
  assert.equal(tries, 3);
  assert.deepEqual(waits, [2000, 2000]);
  assert.deepEqual(problems, []);
});

test("a key file that never answers fails after keyFileAttempts tries, told once (#108)", async () => {
  const waits = [];
  const problems = [];
  let tries = 0;
  const fetch = async (url) => { if (String(url).endsWith(".txt")) { tries++; return new Response("", { status: 404 }); } throw new Error("must not post"); };
  const svc = init({ product: "writers-atlas", search: { key: KEY, host: HOST, sent: memorySent(), problem: (p) => problems.push(p), keyFileAttempts: 3 } },
    { fetch, now: () => DAY, sleep: async (ms) => { waits.push(ms); } });
  const out = await svc.search.notify([page(1)]);
  assert.equal(out.error, "key_file");
  assert.equal(tries, 3);
  assert.equal(waits.length, 2);
  assert.ok(waits.every((ms) => ms > 0));
  assert.equal(problems.length, 1);
});

test("keyFileAttempts defaults to one try, and must be a whole number from 1 to 30 (#108)", async () => {
  let tries = 0;
  const fetch = async () => { tries++; return new Response("", { status: 404 }); };
  const base = { key: KEY, host: HOST, sent: memorySent(), problem() {} };
  await init({ product: "p", search: base }, { fetch, now: () => DAY, sleep: async () => { throw new Error("no wait on one try"); } }).search.notify([page(1)]);
  assert.equal(tries, 1);
  for (const keyFileAttempts of [0, 1.5, 31, "3"]) assert.throws(() => init({ product: "p", search: { ...base, keyFileAttempts } }), /keyFileAttempts/);
  assert.throws(() => init({ product: "p", search: { ...base, keyFileWaitMs: -1 } }), /keyFileWaitMs/);
});
