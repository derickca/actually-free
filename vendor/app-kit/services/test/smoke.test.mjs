// services: the adoption smoke (#76). After a deploy the app runs one
// non-writing call per kit road it uses against its own live copy; a
// road that answers 5xx, or a sign-in road that answers the wrong shape,
// fails the smoke, and so the deploy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { smoke } from "../smoke.js";

const BASE = "https://app.example.test";

function site(routes) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push({ url: u.href, method: init.method ?? "GET", init, body: init.body === undefined ? undefined : String(init.body) });
    const route = routes[`${init.method ?? "GET"} ${u.pathname}`];
    if (!route) return new Response("not found", { status: 404 });
    return route();
  };
  return { calls, fetch };
}

const healthy = {
  "GET /auth/memberspark/complete.js": () => new Response("(()=>{})()", { status: 200, headers: { "content-type": "text/javascript" } }),
  "GET /auth/memberspark/sign-in": () => new Response(null, { status: 302, headers: { location: "https://memberspark.example.test/oauth2/authorize?x=1" } }),
  "POST /feedback": () => new Response(null, { status: 303, headers: { location: "/thanks" } }),
};

test("a healthy app passes every road it names, one call each", async () => {
  const s = site(healthy);
  const out = await smoke({ base: BASE, roads: { signin: true, feedback: "/feedback" }, fetch: s.fetch });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(out.results.map((r) => [r.road, r.ok]), [["signin complete.js", true], ["signin sign-in", true], ["feedback", true]]);
  assert.equal(s.calls.length, 3);
});

test("the feedback call fills the honeypot, so the service stores nothing", async () => {
  const s = site(healthy);
  await smoke({ base: BASE, roads: { feedback: "/feedback" }, fetch: s.fetch });
  const call = s.calls[0];
  assert.equal(call.method, "POST");
  assert.equal(new Headers(call.init.headers).get("origin"), BASE);
  assert.equal(call.init.redirect, "manual");
  const form = new URLSearchParams(call.body);
  assert.ok(form.get("website"), "the honeypot is filled");
  assert.ok(form.get("note"));
});

test("a feedback road that answers 503 (a missing sender key) fails the smoke (dinnertips#128)", async () => {
  const s = site({ ...healthy, "POST /feedback": () => new Response("unavailable", { status: 503 }) });
  const out = await smoke({ base: BASE, roads: { signin: true, feedback: "/feedback" }, fetch: s.fetch });
  assert.equal(out.ok, false);
  const fb = out.results.find((r) => r.road === "feedback");
  assert.equal(fb.ok, false);
  assert.equal(fb.status, 503);
});

test("sign-in fails when complete.js is not served or sign-in does not redirect", async () => {
  for (const broken of [
    { "GET /auth/memberspark/complete.js": () => new Response("nope", { status: 404 }) },
    { "GET /auth/memberspark/complete.js": () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }) },
    { "GET /auth/memberspark/sign-in": () => new Response("page", { status: 200 }) },
    { "GET /auth/memberspark/sign-in": () => new Response(null, { status: 302 }) },
  ]) {
    const s = site({ ...healthy, ...broken });
    const out = await smoke({ base: BASE, roads: { signin: true }, fetch: s.fetch });
    assert.equal(out.ok, false, JSON.stringify(broken));
  }
});

test("an unreachable app fails the road with what was said, never throws", async () => {
  const out = await smoke({ base: BASE, roads: { feedback: "/feedback" }, fetch: async () => { throw new TypeError("fetch failed"); } });
  assert.equal(out.ok, false);
  assert.match(out.results[0].said, /fetch failed/);
});

test("smoke refuses no roads and a base that is not an https origin", async () => {
  await assert.rejects(smoke({ base: BASE, roads: {} }), /roads/);
  await assert.rejects(smoke({ base: "app.example.test", roads: { signin: true } }), /base/);
  await assert.rejects(smoke({ base: BASE, roads: { feedback: "feedback" } }), /roads\.feedback/);
});

test("against the kit's own feedback road, the honeypot reaches the service and the road answers sent", async () => {
  const { init } = await import("../index.js");
  const sent = [];
  const svc = init({ product: "example-app", feedback: { key: "f".repeat(40) } }, {
    fetch: async (url, i) => { sent.push(JSON.parse(i.body)); return new Response(JSON.stringify({ ok: true }), { status: 200 }); },
  });
  const app = async (url, i) => {
    const out = await svc.feedback.submit(new Request(url, i));
    return new Response(null, { status: out.ok ? 303 : (out.status ?? 502), headers: { location: "/thanks" } });
  };
  const out = await smoke({ base: BASE, roads: { feedback: "/feedback" }, fetch: app });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(sent[0].website, "app-kit-smoke");
});

test("checks run the app's own key checks beside the roads, and a red check fails the smoke (#131)", async () => {
  const s = site(healthy);
  const out = await smoke({
    base: BASE, roads: { feedback: "/feedback" }, fetch: s.fetch,
    checks: {
      "feedback key": async () => ({ ok: true, status: 200, senderVerified: true }),
      mail: async () => ({ ok: false, status: 401, error: "unauthorized" }),
    },
  });
  assert.equal(out.ok, false);
  assert.deepEqual(out.results.map((r) => [r.road, r.ok]), [["feedback", true], ["feedback key", true], ["mail", false]]);
  assert.equal(out.results[2].status, 401);
  assert.match(out.results[2].said, /unauthorized/);
});

test("a check that throws is a red road, not a crash; checks alone are enough", async () => {
  const out = await smoke({ base: BASE, checks: { mail: async () => { throw new Error("no key"); } } });
  assert.deepEqual(out.results, [{ road: "mail", ok: false, said: "no key" }]);
  await assert.rejects(smoke({ base: BASE, checks: { mail: "yes" } }), /checks/);
});

test("from a deploy step, feedback-key= and mail= check the keys in the step's own env, and a missing key is red", async () => {
  const { execFile } = await import("node:child_process");
  const run = () => new Promise((done) => execFile(process.execPath, [new URL("../smoke.mjs", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"), BASE, "feedback-key=example-app", "mail=example-app"],
    { env: { PATH: process.env.PATH ?? "" } }, (err, stdout) => done({ code: err?.code ?? 0, out: JSON.parse(stdout) })));
  const { code, out } = await run();
  assert.equal(code, 1);
  assert.deepEqual(out.results.map((r) => [r.road, r.ok]), [["feedback key", false], ["mail", false]]);
  assert.match(out.results[0].said, /FEEDBACK_SENDER_KEY/);
  assert.match(out.results[1].said, /MAIL_APP_KEY/);
});
