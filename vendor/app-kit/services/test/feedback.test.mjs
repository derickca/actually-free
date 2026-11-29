// services: feedback.widget and feedback.submit, the same form and road
// for every app (feedback INTEGRATING.md, "Server-sent forms"). The form
// posts to the app's own Worker, which sends it on with its sender key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { init } from "../index.js";

const KEY = "f".repeat(40); // an invented feedback sender key for tests
const OPENED = Date.UTC(2026, 10, 29, 12, 0, 0);

function recorder(answer = () => new Response(JSON.stringify({ ok: true }), { status: 200 })) {
  const calls = [];
  return { calls, fetch: async (url, init) => { calls.push({ url: String(url), init, body: JSON.parse(init.body) }); return answer(); } };
}

function form(fields, headers = {}) {
  return new Request("https://example.test/feedback", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://example.test", ...headers },
    body: new URLSearchParams(fields),
  });
}

const svc = (r, now = OPENED + 10_000) => init({ product: "example-app", feedback: { key: KEY } }, { fetch: r.fetch, now: () => now });

test("the widget is a plain form to the app's own road: no script, a honeypot, the open time", () => {
  const html = svc(recorder(), OPENED).feedback.widget();
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /<form method="post" action="\/feedback">/);
  assert.match(html, /name="website"/);
  assert.match(html, new RegExp(`name="openedAt" value="${OPENED}"`));
  assert.match(html, /<textarea name="note"[^>]*required/);
  assert.match(html, /name="email"/);
  assert.match(html, /name="type" value="suggestion"/);
});

test("the widget takes the app's road, type and words, escaped", () => {
  const html = svc(recorder()).feedback.widget({ action: "/help/send", type: "correction", words: { title: "Tell us <now>", send: "Send" } });
  assert.match(html, /action="\/help\/send"/);
  assert.match(html, /value="correction"/);
  assert.match(html, /Tell us &lt;now&gt;/);
});

test("submit posts to feedback's /api/submit with the sender key and the person's own address", async () => {
  const r = recorder();
  const out = await svc(r).feedback.submit(form({ type: "suggestion", note: "More colours", email: "pat.sample@example.test", website: "", openedAt: String(OPENED) }, { "cf-connecting-ip": "203.0.113.9" }));
  assert.deepEqual(out, { ok: true });
  assert.equal(r.calls[0].url, "https://feedback.certifiable.media/api/submit");
  const h = new Headers(r.calls[0].init.headers);
  assert.equal(h.get("x-feedback-sender"), KEY);
  assert.equal(h.get("x-feedback-client-ip"), "203.0.113.9");
  assert.equal(h.get("content-type"), "application/json");
  assert.deepEqual(r.calls[0].body, {
    service: "example-app", type: "suggestion",
    fields: { note: "More colours", email: "pat.sample@example.test" },
    website: "", openedAt: OPENED,
  });
});

test("the honeypot and open time ride through untouched, for the service to judge", async () => {
  const r = recorder();
  await svc(r).feedback.submit(form({ note: "x", website: "bot-was-here", openedAt: String(OPENED) }));
  assert.equal(r.calls[0].body.website, "bot-was-here");
});

test("account fields come from the app's signed-in session, never from the form", async () => {
  const r = recorder();
  await svc(r).feedback.submit(
    form({ note: "x", accountId: "forged", name: "Forged", groupId: "g-forged", openedAt: String(OPENED) }),
    { account: { accountId: "acct-1", name: "Pat Sample", groupId: "g-1", groupName: "Invented Club" } },
  );
  assert.deepEqual(r.calls[0].body.fields, { note: "x", accountId: "acct-1", name: "Pat Sample", groupId: "g-1", groupName: "Invented Club" });
});

test("the service key can be set apart from the product, and long fields are capped", async () => {
  const r = recorder();
  const s = init({ product: "example-app", feedback: { key: KEY, service: "example" } }, { fetch: r.fetch, now: () => OPENED });
  await s.feedback.submit(form({ note: "n".repeat(10_000), type: "t".repeat(200), openedAt: String(OPENED) }));
  assert.equal(r.calls[0].body.service, "example");
  assert.equal(r.calls[0].body.fields.note.length, 4000);
  assert.equal(r.calls[0].body.type.length, 40);
});

test("submit refuses a GET and a post from another site, and sends nothing", async () => {
  const r = recorder();
  const s = svc(r);
  assert.deepEqual(await s.feedback.submit(new Request("https://example.test/feedback")), { ok: false, status: 405 });
  assert.deepEqual(await s.feedback.submit(form({ note: "x" }, { origin: "https://elsewhere.test" })), { ok: false, status: 403 });
  assert.equal(r.calls.length, 0);
});

test("a failed or unreachable feedback service reads as not sent, with nothing more said", async () => {
  for (const f of [async () => new Response(JSON.stringify({ ok: false, error: "too fast" }), { status: 400 }), async () => { throw new TypeError("down"); }]) {
    const s = init({ product: "example-app", feedback: { key: KEY } }, { fetch: f, now: () => OPENED });
    assert.deepEqual(await s.feedback.submit(form({ note: "x", openedAt: String(OPENED) })), { ok: false });
  }
});
