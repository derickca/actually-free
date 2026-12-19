// agent-report/agent-report.js (app-kit #243). The body is the Meme Desk's, field for field (memes f55f95c).
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAgent, routeGroup, reportBody, report, reportAgentUse, pagesMiddleware, withAgentReport, REPORT_TIMEOUT_MS } from "../agent-report.js";

const KEY = "test-agent-key-not-real";
const CARRIED = "md_" + "a".repeat(32);
const req = (path = "/m/1", ua = "ClaudeBot/1.0", headers = {}) =>
  new Request("https://site.example" + path, { headers: { "User-Agent": ua, ...headers } });
const binding = (calls, impl) => ({ fetch: (u, o) => { calls.push({ u, o }); return impl ? impl(u, o) : Promise.resolve(new Response(null, { status: 204 })); } });
const tick = () => new Promise((r) => setTimeout(r, 5));

test("isAgent: named agents and generic fetchers yes; browsers and empty no", () => {
  for (const ua of ["Mozilla/5.0 (compatible; ClaudeBot/1.0)", "GPTBot/1.2", "curl/8.4.0", "python-requests/2.31", "Go-http-client/2.0", "node-fetch/1.0", "Mozilla/5.0 AppleWebKit Perplexity-User/1.0"]) assert.equal(isAgent(ua), true, ua);
  for (const ua of ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0", "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 Version/17.1 Mobile/15E148 Safari/604.1", "Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0", "Mozilla/5.0 (X11; Linux x86_64) Firefox/121.0 JavaScript-enabled", "", null, undefined, 42]) assert.equal(isAgent(ua), false, String(ua));
});

test("routeGroup: the Meme Desk's default map", () => {
  const want = { "/": "page", "/m/9": "page", "/top": "page", "/today/x": "page", "/api": "api", "/api/x": "api", "/api/agent": "agent-api", "/api/agent/x": "agent-api", "/agents/vote": "agent-api", "/llms.txt": "docs", "/templates.json": "docs", "/agents": "docs", "/agents/a": "docs", "/data/z": "docs", "/data": "other", "/apix": "other", "/nope": "other", "": "page" };
  for (const [p, g] of Object.entries(want)) assert.equal(routeGroup(p), g, p);
});

test("routeGroup: a site's own map replaces the default; first match wins; bad group is other", () => {
  const map = [["/blog/*", "docs"], [/^\/app\//, "page"], ["/v1/*", "api"], ["/x", "nonsense"]];
  assert.equal(routeGroup("/blog/a", map), "docs");
  assert.equal(routeGroup("/app/a", map), "page");
  assert.equal(routeGroup("/v1", map), "api");
  assert.equal(routeGroup("/x", map), "other");
  assert.equal(routeGroup("/m/1", map), "other");
});

test("the body is the Meme Desk's: { p, u, g }, k only for a well-formed carried key", () => {
  assert.deepEqual(reportBody(req("/api/agent/q?x=1", "GPTBot/1")), { p: "/api/agent/q", u: "GPTBot/1", g: "agent-api" });
  assert.deepEqual(reportBody(req("/", "curl/8", { Authorization: "Bearer " + CARRIED })), { p: "/", u: "curl/8", g: "page", k: CARRIED });
  assert.equal("k" in reportBody(req("/", "curl/8", { Authorization: "Bearer short" })), false);
});

test("the service binding is used when present, and the URL is not", async () => {
  const calls = []; const urlCalls = [];
  const realFetch = globalThis.fetch; globalThis.fetch = (...a) => { urlCalls.push(a); return Promise.resolve(new Response(null, { status: 204 })); };
  try {
    await report({ AGENT_COUNTER_KEY: KEY, MEMBERSPARK: binding(calls), AGENT_COUNTER_URL: "https://other.example/c/agent" }, req("/m/1", "ClaudeBot/1"));
  } finally { globalThis.fetch = realFetch; }
  assert.equal(urlCalls.length, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].u, "https://site.example/c/agent");
  assert.equal(calls[0].o.method, "POST");
  assert.equal(calls[0].o.headers.Authorization, "Bearer " + KEY);
  assert.deepEqual(JSON.parse(calls[0].o.body), { p: "/m/1", u: "ClaudeBot/1", g: "page" });
});

test("a custom binding name and host", async () => {
  const calls = [];
  await report({ AGENT_COUNTER_KEY: KEY, MS: binding(calls) }, req(), { binding: "MS", host: "real.example" });
  assert.equal(calls[0].u, "https://real.example/c/agent");
});

test("the URL fallback only when configured (option or AGENT_COUNTER_URL)", async () => {
  const urlCalls = [];
  const realFetch = globalThis.fetch; globalThis.fetch = (...a) => { urlCalls.push(a); return Promise.resolve(new Response(null, { status: 204 })); };
  try {
    await report({ AGENT_COUNTER_KEY: KEY }, req());
    assert.equal(urlCalls.length, 0, "no binding, no URL: nothing sent");
    await report({ AGENT_COUNTER_KEY: KEY }, req(), { url: "https://ms.example/c/agent" });
    await report({ AGENT_COUNTER_KEY: KEY, AGENT_COUNTER_URL: "https://env.example/c/agent" }, req());
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(urlCalls.map((c) => c[0]), ["https://ms.example/c/agent", "https://env.example/c/agent"]);
  assert.equal(urlCalls[0][1].headers.Authorization, "Bearer " + KEY);
});

test("no key means no send and no throw", async () => {
  const calls = [];
  await report({ MEMBERSPARK: binding(calls) }, req());
  assert.equal(calls.length, 0);
  const waits = [];
  assert.equal(reportAgentUse(req(), { MEMBERSPARK: binding(calls) }, (p) => waits.push(p)), false);
  assert.equal(waits.length, 0);
});

test("nothing is sent for a non-agent or an empty UA", async () => {
  const calls = []; const waits = [];
  const env = { AGENT_COUNTER_KEY: KEY, MEMBERSPARK: binding(calls) };
  assert.equal(reportAgentUse(req("/", "Mozilla/5.0 Chrome/120 Safari/537.36"), env, (p) => waits.push(p)), false);
  assert.equal(reportAgentUse(req("/", ""), env, (p) => waits.push(p)), false);
  assert.equal(waits.length, 0); assert.equal(calls.length, 0);
});

test("a transport that throws, rejects or answers 500 never throws; the key is never logged", async () => {
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(" "));
  try {
    await report({ AGENT_COUNTER_KEY: KEY, MEMBERSPARK: { fetch: () => { throw new Error("sync " + KEY); } } }, req());
    await report({ AGENT_COUNTER_KEY: KEY, MEMBERSPARK: { fetch: () => Promise.reject(new Error("boom " + KEY)) } }, req());
    await report({ AGENT_COUNTER_KEY: KEY, MEMBERSPARK: binding([], () => Promise.resolve(new Response(null, { status: 500 }))) }, req());
  } finally { console.log = orig; }
  assert.ok(logs.length >= 3);
  assert.equal(logs.some((l) => l.includes(KEY)), false);
});

test("a hung transport is given up on at the timeout, even if it ignores the abort", async () => {
  assert.equal(REPORT_TIMEOUT_MS, 2000);
  const t0 = Date.now();
  await report({ AGENT_COUNTER_KEY: KEY, MEMBERSPARK: { fetch: () => new Promise(() => {}) } }, req(), { timeoutMs: 60 });
  const took = Date.now() - t0;
  assert.ok(took >= 50 && took < 1000, "took " + took);
});

test("pages middleware: the response is returned at once and untouched; the report is handed to waitUntil", async () => {
  const calls = []; const waits = [];
  const res = new Response("hello", { status: 201, headers: { "X-A": "1" } });
  const ctx = { request: req(), env: { AGENT_COUNTER_KEY: KEY, MEMBERSPARK: { fetch: (u) => { calls.push(u); return new Promise(() => {}); } } }, next: async () => res, waitUntil: (p) => waits.push(p) };
  const t0 = Date.now();
  const out = await pagesMiddleware({ timeoutMs: 200 })(ctx);
  assert.equal(out, res);
  assert.ok(Date.now() - t0 < 500, "the response did not wait for the report");
  assert.equal(waits.length, 1);
  await tick();
  assert.equal(calls.length, 1);
});

test("pages middleware: a throwing waitUntil or missing context pieces never touch the response", async () => {
  const res = new Response("ok");
  const env = { AGENT_COUNTER_KEY: KEY, MEMBERSPARK: binding([]) };
  assert.equal(await pagesMiddleware()({ request: req(), env, next: async () => res, waitUntil() { throw new Error("x"); } }), res);
  assert.equal(await pagesMiddleware()({ request: req(), env, next: async () => res }), res);
  assert.equal(await pagesMiddleware()({ request: req(), next: async () => res, waitUntil() {} }), res);
});

test("worker wrapper: passes the handler's response through, reports an agent, skips a browser", async () => {
  const calls = []; const waits = [];
  const res = new Response("w", { status: 202 });
  const env = { AGENT_COUNTER_KEY: KEY, MEMBERSPARK: binding(calls) };
  const wrapped = withAgentReport(async (r, e) => { assert.equal(e, env); return res; }, { routeMap: [["/x", "docs"]] });
  const ctx = { waitUntil: (p) => waits.push(p) };
  assert.equal(await wrapped(req("/x"), env, ctx), res);
  await Promise.all(waits);
  assert.equal(JSON.parse(calls[0].o.body).g, "docs");
  assert.equal(await wrapped(req("/x", "Mozilla/5.0 Chrome/120"), env, ctx), res);
  assert.equal(waits.length, 1);
  assert.equal(await wrapped(req("/x"), env, undefined), res);
});

test("worker wrapper: the handler's own error still propagates (the site's, not the reporter's)", async () => {
  await assert.rejects(withAgentReport(async () => { throw new Error("site"); })(req(), {}, { waitUntil() {} }), /site/);
});

test("the request carries a JSON content type, a live abort signal, and the 2 s default timeout", async () => {
  const seen = []; const realSet = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => { seen.push(ms); return realSet(fn, ms, ...a); };
  const calls = [];
  try { await report({ AGENT_COUNTER_KEY: KEY, MEMBERSPARK: binding(calls) }, req()); } finally { globalThis.setTimeout = realSet; }
  assert.equal(calls[0].o.headers["Content-Type"], "application/json");
  assert.ok(calls[0].o.signal instanceof AbortSignal);
  assert.ok(seen.includes(2000), "default timeout is 2000 ms: " + seen);
});

test("a hung transport is told to abort at the timeout", async () => {
  let signal;
  await report({ AGENT_COUNTER_KEY: KEY, MEMBERSPARK: { fetch: (u, o) => { signal = o.signal; return new Promise(() => {}); } } }, req(), { timeoutMs: 30 });
  assert.equal(signal.aborted, true);
});
