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

test("over a service binding submit goes through binding.fetch, not the network, and needs no sender key (#70)", async () => {
  const net = recorder();
  const bound = recorder();
  const s = init({ product: "example-app", feedback: { binding: { fetch: bound.fetch } } }, { fetch: net.fetch, now: () => OPENED });
  const out = await s.feedback.submit(form({ note: "Bound", openedAt: String(OPENED) }, { "cf-connecting-ip": "203.0.113.9" }));
  assert.deepEqual(out, { ok: true });
  assert.equal(net.calls.length, 0);
  assert.equal(bound.calls[0].url, "https://feedback.certifiable.media/api/submit");
  const h = new Headers(bound.calls[0].init.headers);
  assert.equal(h.has("x-feedback-sender"), false);
  assert.equal(h.get("x-feedback-client-ip"), "203.0.113.9");
  assert.deepEqual(bound.calls[0].body.fields, { note: "Bound" });
});

test("a binding with a key still sends the sender key; a binding is a fetcher or init refuses (#70)", async () => {
  const bound = recorder();
  const s = init({ product: "example-app", feedback: { key: KEY, binding: { fetch: bound.fetch } } }, { now: () => OPENED });
  await s.feedback.submit(form({ note: "x", openedAt: String(OPENED) }));
  assert.equal(new Headers(bound.calls[0].init.headers).get("x-feedback-sender"), KEY);
  assert.throws(() => init({ product: "example-app", feedback: { binding: {} } }), /feedback\.binding/);
  assert.throws(() => init({ product: "example-app", feedback: { key: 42 } }), /feedback\.key/);
});

test("an unreachable binding reads as not sent (#70)", async () => {
  const s = init({ product: "example-app", feedback: { binding: { fetch: async () => { throw new TypeError("down"); } } } }, { now: () => OPENED });
  assert.deepEqual(await s.feedback.submit(form({ note: "x", openedAt: String(OPENED) })), { ok: false });
});

test("with no sender key yet, submit still posts over HTTPS and sends no x-feedback-sender (#79)", async () => {
  for (const key of [undefined, ""]) {
    const r = recorder();
    const s = init({ product: "example-app", feedback: { key } }, { fetch: r.fetch, now: () => OPENED });
    const out = await s.feedback.submit(form({ note: "No key yet", openedAt: String(OPENED) }, { "cf-connecting-ip": "203.0.113.9" }));
    assert.deepEqual(out, { ok: true });
    assert.equal(r.calls[0].url, "https://feedback.certifiable.media/api/submit");
    const h = new Headers(r.calls[0].init.headers);
    assert.equal(h.has("x-feedback-sender"), false);
    assert.equal(h.get("x-feedback-client-ip"), "203.0.113.9");
  }
  assert.ok(init({ product: "example-app", feedback: {} }).feedback);
  assert.throws(() => init({ product: "example-app", feedback: { key: 42 } }), /feedback\.key/);
});

test("a request with no cf-connecting-ip (outside a Worker, in a test) sends no x-feedback-client-ip, and the README warns of the missing stamp (#17)", async () => {
  const r = recorder();
  const out = await svc(r).feedback.submit(form({ note: "Off-Worker", openedAt: String(OPENED) }));
  assert.deepEqual(out, { ok: true });
  const h = new Headers(r.calls[0].init.headers);
  assert.equal(h.get("x-feedback-sender"), KEY);
  assert.equal(h.has("x-feedback-client-ip"), false);
  const readme = (await import("node:fs")).readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /outside a Worker[^\n]*`cf-connecting-ip`[^\n]*`sender_verified`/);
});

const withFields = (r, fields) => init({ product: "example-app", feedback: { key: KEY, fields } }, { fetch: r.fetch, now: () => OPENED + 10_000 });

test("fields the product declares, each with its own cap, ride under fields; undeclared ones are still dropped (#57)", async () => {
  const r = recorder();
  const s = withFields(r, { pagelink: 300, right: 2000, goodFaith: 10 });
  await s.feedback.submit(form({ note: "Copied work", pagelink: "https://example.test/p/1", right: "x".repeat(2500), goodFaith: "yes", extra: "dropped", website: "", openedAt: String(OPENED) }));
  const f = r.calls[0].body.fields;
  assert.equal(f.note, "Copied work");
  assert.equal(f.pagelink, "https://example.test/p/1");
  assert.equal(f.right.length, 2000);
  assert.equal(f.goodFaith, "yes");
  assert.equal("extra" in f, false);
});

test("a declared name reaches the service for a person not signed in; a signed-in account's name wins (#57)", async () => {
  const r = recorder();
  const s = withFields(r, { name: 120 });
  await s.feedback.submit(form({ note: "Hi", name: "Pat Sample" }));
  await s.feedback.submit(form({ note: "Hi", name: "Someone Else" }), { account: { accountId: "acct-1", name: "Pat Sample" } });
  assert.equal(r.calls[0].body.fields.name, "Pat Sample");
  assert.equal(r.calls[1].body.fields.name, "Pat Sample");
  assert.equal(r.calls[1].body.fields.accountId, "acct-1");
});

test("init refuses a declared field that is an account id or a bad cap (#57)", () => {
  for (const fields of [{ accountId: 10 }, { groupId: 10 }, { groupName: 10 }, { page: 0 }, { page: "10" }, { page: 1.5 }, ["page"]]) {
    assert.throws(() => init({ product: "example-app", feedback: { fields } }), /feedback\.fields/, JSON.stringify(fields));
  }
});

test("a JSON body is taken beside form data: type, fields, honeypot and open time (#57)", async () => {
  const r = recorder();
  const s = withFields(r, { pagelink: 300, handle: 60 });
  const req = new Request("https://example.test/feedback", {
    method: "POST", headers: { "content-type": "application/json", origin: "https://example.test" },
    body: JSON.stringify({ service: "spoofed", type: "copyright", fields: { message: "dropped", note: "Copied", pagelink: "https://example.test/p/1", handle: "@pat", accountId: "spoofed" }, website: "bot.example", openedAt: OPENED }),
  });
  assert.equal((await s.feedback.submit(req)).ok, true);
  const b = r.calls[0].body;
  assert.equal(b.service, "example-app");
  assert.equal(b.type, "copyright");
  assert.deepEqual(b.fields, { note: "Copied", pagelink: "https://example.test/p/1", handle: "@pat" });
  assert.equal(b.website, "bot.example");
  assert.equal(b.openedAt, OPENED);
});

test("a JSON body that does not parse sends nothing (#57)", async () => {
  const r = recorder();
  const req = new Request("https://example.test/feedback", { method: "POST", headers: { "content-type": "application/json", origin: "https://example.test" }, body: "{not json" });
  assert.deepEqual(await svc(r).feedback.submit(req), { ok: false, status: 400 });
  assert.equal(r.calls.length, 0);
});

test("the app's own server-set extras, such as the page written from, ride under fields; the account still wins (#60)", async () => {
  const r = recorder();
  await svc(r).feedback.submit(form({ note: "Hi" }), { account: { accountId: "acct-1" }, extra: { page: "topics", accountId: "spoofed", long: "y".repeat(5000) } });
  const f = r.calls[0].body.fields;
  assert.equal(f.page, "topics");
  assert.equal(f.accountId, "acct-1");
  assert.equal(f.long.length, 4000);
});

const INTAKE = "i".repeat(48); // an invented intake credential for tests
const SALE = { kind: "sale", type: "sale", dedupe: "CM-1041", fields: { name: "Pat Sample", message: "1 x Mug. Total: $20.00 CAD" } };
const intakeSvc = (r, extra = {}) => init({ product: "certifiable-media", feedback: { intakeKey: INTAKE, ...extra } }, { fetch: r.fetch, now: () => OPENED });

test("feedback.intake posts to /api/intake with the intake credential as a bearer token, in the door's shape (#65)", async () => {
  const r = recorder(() => new Response(JSON.stringify({ ok: true, id: "item-1", origin: "service", kind: "sale" }), { status: 200 }));
  const out = await intakeSvc(r).feedback.intake(SALE);
  assert.equal(r.calls[0].url, "https://feedback.certifiable.media/api/intake");
  const h = new Headers(r.calls[0].init.headers);
  assert.equal(h.get("authorization"), `Bearer ${INTAKE}`);
  assert.equal(h.get("x-feedback-sender"), null);
  assert.deepEqual(r.calls[0].body, { service: "certifiable-media", ...SALE });
  assert.deepEqual(out, { ok: true, status: 200, stored: true, id: "item-1", updated: false, closed: false, demoted: false, kind: "sale", origin: "service" });
});

test("intake tells the truth about what the door kept: a repeat updates, a kind kept nowhere and a demoted post are not stored (#65)", async () => {
  const cases = [
    [{ ok: true, id: "item-1", origin: "service", updated: true }, { stored: true, updated: true }],
    [{ ok: true, origin: "service", kind: "alert" }, { stored: false, kind: "alert" }],
    [{ ok: true, origin: "public-form", demoted: true }, { stored: false, demoted: true }],
  ];
  for (const [answer, want] of cases) {
    const r = recorder(() => new Response(JSON.stringify(answer), { status: 200 }));
    const out = await intakeSvc(r).feedback.intake(SALE);
    for (const [k, v] of Object.entries(want)) assert.equal(out[k], v, `${JSON.stringify(answer)} ${k}`);
  }
});

test("intake with cleared: true sends state cleared and reads closed (#65)", async () => {
  const r = recorder(() => new Response(JSON.stringify({ ok: true, id: "item-1", origin: "service", closed: true }), { status: 200 }));
  const out = await intakeSvc(r).feedback.intake({ kind: "sale", dedupe: "CM-1041", fields: {}, cleared: true });
  assert.equal(r.calls[0].body.state, "cleared");
  assert.equal("cleared" in r.calls[0].body, false);
  assert.equal(out.closed, true);
  assert.equal(out.stored, false);
});

test("intake refusals and an unreachable door read as not ok, with the door's error word (#65)", async () => {
  const r = recorder(() => new Response(JSON.stringify({ ok: false, error: "unknown service" }), { status: 400 }));
  assert.deepEqual(await intakeSvc(r).feedback.intake(SALE), { ok: false, status: 400, error: "unknown service", body: '{"ok":false,"error":"unknown service"}' });
  const down = init({ product: "certifiable-media", feedback: { intakeKey: INTAKE } }, { fetch: async () => { throw new TypeError("down"); }, now: () => OPENED });
  assert.deepEqual(await down.feedback.intake(SALE), { ok: false, status: 0, error: "unreachable" });
});

test("intake goes over the binding where there is one, and needs an intake key, a kind and fields (#65)", async () => {
  const r = recorder(() => new Response(JSON.stringify({ ok: true, id: "item-1" }), { status: 200 }));
  const s = init({ product: "certifiable-media", feedback: { intakeKey: INTAKE, binding: { fetch: r.fetch } } }, { fetch: () => assert.fail("not over HTTPS"), now: () => OPENED });
  assert.equal((await s.feedback.intake(SALE)).ok, true);
  assert.equal(r.calls.length, 1);
  await assert.rejects(svc(recorder()).feedback.intake(SALE), /intakeKey/);
  await assert.rejects(s.feedback.intake({ fields: {} }), /kind/);
  await assert.rejects(s.feedback.intake({ kind: "sale" }), /fields/);
  assert.throws(() => init({ product: "x", feedback: { intakeKey: 42 } }), /intakeKey/);
});

test("feedback.check asks the non-writing check road (derickca/feedback#283) whether the sender key is accepted", async () => {
  const r = recorder(() => new Response(JSON.stringify({ ok: true, senderVerified: true }), { status: 200 }));
  const out = await svc(r).feedback.check();
  assert.deepEqual(out, { ok: true, status: 200, senderVerified: true });
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].url, "https://feedback.certifiable.media/api/submit/check");
  assert.equal(r.calls[0].init.method, "POST");
  assert.equal(r.calls[0].init.headers["x-feedback-sender"], KEY);
  assert.deepEqual(r.calls[0].body, { service: "example-app" });
});

test("feedback.check is red when the key is refused, the service is down, or unreachable", async () => {
  const refused = recorder(() => new Response(JSON.stringify({ ok: true, senderVerified: false }), { status: 200 }));
  assert.deepEqual(await svc(refused).feedback.check(), { ok: false, status: 200, senderVerified: false });
  const down = recorder(() => new Response("oops", { status: 503 }));
  assert.deepEqual(await svc(down).feedback.check(), { ok: false, status: 503, senderVerified: false });
  const gone = { fetch: async () => { throw new Error("no route"); } };
  assert.deepEqual(await svc(gone).feedback.check(), { ok: false, status: 0, senderVerified: false, error: "unreachable" });
});

test("#156: a refused intake carries the door's answer text, unscrubbed, as body", async () => {
  const r = recorder(() => new Response(JSON.stringify({ error: "unknown service", detail: "x" }), { status: 400 }));
  const out = await intakeSvc(r).feedback.intake(SALE);
  assert.equal(out.ok, false);
  assert.equal(out.status, 400);
  assert.equal(out.error, "unknown service");
  assert.equal(out.body, '{"error":"unknown service","detail":"x"}');
});
