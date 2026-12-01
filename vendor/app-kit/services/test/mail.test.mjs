// services: init and mail.send against mail-service's /send contract
// (mail-service src/worker.js), through an injected fetch. No network.
// Every person and address here is invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { init } from "../index.js";

const KEY = "m".repeat(40); // an invented mail key for tests
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);

function recorder(answer = () => new Response(JSON.stringify({ ok: true, id: "mail-1", status: "queued" }), { status: 202 })) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), init, body: JSON.parse(init.body) });
    return answer(calls.length);
  };
  return { calls, fetch };
}

function config(extra = {}) {
  return {
    product: "example-app",
    mail: {
      key: KEY, from: "hello@example.test", senderName: "Example App",
      mailingAddress: "1 Invented Road, Testville", feedbackUrl: "https://example.test/feedback",
      optionalKinds: ["newsletter"], ...extra,
    },
  };
}

const LETTER = { to: "pat.sample@example.test", from: "hello@example.test", kind: "receipt", subject: "Your receipt", text: "Thanks.", idempotencyKey: "receipt-41" };

test("init refuses a missing product or a mail block without its key, sender or feedback link", () => {
  assert.throws(() => init({ mail: config().mail }), /product/);
  for (const field of ["key", "from", "senderName", "feedbackUrl"]) {
    const mail = { ...config().mail };
    delete mail[field];
    assert.throws(() => init({ product: "example-app", mail }), new RegExp(field));
  }
  assert.throws(() => init({ product: "example-app", feedback: { key: 42 } }), /feedback.*key/);
  assert.throws(() => init({ product: "example-app", stats: {} }), /stats.*key/);
});

test("a service left out of init cannot be called", () => {
  const s = init({ product: "example-app" });
  assert.equal(s.mail, undefined);
  assert.equal(s.feedback, undefined);
});

test("mail.send maps the call onto mail-service's fields", async () => {
  const r = recorder();
  const s = init(config(), { fetch: r.fetch, now: () => NOW });
  const out = await s.mail.send({ ...LETTER, replyTo: "help@example.test", html: "<p>Thanks.</p>" });
  assert.deepEqual(out, { ok: true, status: 202, id: "mail-1", state: "queued", duplicate: false });
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].url, "https://mail.certifiable.media/send");
  assert.equal(r.calls[0].init.method, "POST");
  const b = r.calls[0].body;
  assert.equal(b.to, LETTER.to);
  assert.equal(b.from, LETTER.from);
  assert.equal(b.from_name, "Example App");
  assert.equal(b.kind, "receipt");
  assert.equal(b.subject, "Your receipt");
  assert.equal(b.idempotency_key, "receipt-41");
  assert.equal(b.reply_to, "help@example.test");
  assert.equal("idempotencyKey" in b, false);
  assert.equal("consent" in b, false);
});

test("mail.send refuses a call with no idempotencyKey, so a retry never double-sends", async () => {
  const r = recorder();
  const s = init(config(), { fetch: r.fetch, now: () => NOW });
  const { idempotencyKey, ...rest } = LETTER;
  await assert.rejects(s.mail.send(rest), /idempotencyKey/);
  await assert.rejects(s.mail.send({ ...rest, idempotencyKey: "" }), /idempotencyKey/);
  assert.equal(r.calls.length, 0);
});

test("the kit appends one footer: sender name, mailing address, feedback link", async () => {
  const r = recorder();
  const s = init(config(), { fetch: r.fetch, now: () => NOW });
  await s.mail.send({ ...LETTER, html: "<html><body><p>Thanks.</p></body></html>" });
  const { text, html } = r.calls[0].body;
  assert.equal(text, "Thanks.\n\n--\nExample App\n1 Invented Road, Testville\nFeedback: https://example.test/feedback\n");
  assert.equal(text.split("Feedback:").length, 2);
  assert.match(html, /<p>Thanks\.<\/p><hr><p>Example App<br>1 Invented Road, Testville<br><a href="https:\/\/example\.test\/feedback">Feedback<\/a><\/p><\/body><\/html>$/);
});

test("with no mailing address the footer carries the sender name and feedback link only, no blank line (#77)", async () => {
  for (const mailingAddress of [undefined, ""]) {
    const r = recorder();
    const s = init(config({ mailingAddress }), { fetch: r.fetch, now: () => NOW });
    await s.mail.send({ ...LETTER, html: "<html><body><p>Thanks.</p></body></html>" });
    const { text, html } = r.calls[0].body;
    assert.equal(text, "Thanks.\n\n--\nExample App\nFeedback: https://example.test/feedback\n");
    assert.match(html, /<p>Thanks\.<\/p><hr><p>Example App<br><a href="https:\/\/example\.test\/feedback">Feedback<\/a><\/p><\/body><\/html>$/);
  }
  assert.throws(() => init(config({ mailingAddress: 42 })), /mailingAddress/);
});

test("the footer escapes what goes into HTML", async () => {
  const r = recorder();
  const s = init(config({ senderName: "A & B <Co>" }), { fetch: r.fetch, now: () => NOW });
  await s.mail.send({ ...LETTER, html: "<p>x</p>" });
  assert.match(r.calls[0].body.html, /A &amp; B &lt;Co&gt;/);
});

test("an optional kind needs consent: true; an essential kind does not", async () => {
  const r = recorder();
  const s = init(config(), { fetch: r.fetch, now: () => NOW });
  const news = { ...LETTER, kind: "newsletter", idempotencyKey: "news-1" };
  assert.deepEqual(await s.mail.send(news), { ok: false, status: 0, refused: "consent" });
  assert.deepEqual(await s.mail.send({ ...news, consent: "yes" }), { ok: false, status: 0, refused: "consent" });
  assert.equal(r.calls.length, 0);
  assert.equal((await s.mail.send({ ...news, consent: true })).ok, true);
  assert.equal((await s.mail.send(LETTER)).ok, true);
  assert.equal(r.calls.length, 2);
});

test("mail-service's refusals pass through: 403 for a kind not on the credential, 422, 429", async () => {
  for (const [status, error] of [[403, "kind not allowed"], [422, "suppressed"], [429, "quota"]]) {
    const r = recorder(() => new Response(JSON.stringify({ ok: false, error }), { status }));
    const s = init(config(), { fetch: r.fetch, now: () => NOW });
    assert.deepEqual(await s.mail.send(LETTER), { ok: false, status, error, body: JSON.stringify({ ok: false, error }) });
  }
});

test("a duplicate idempotency key reads as sent, marked duplicate", async () => {
  const r = recorder(() => new Response(JSON.stringify({ ok: true, id: "mail-1", status: "sent", duplicate: true }), { status: 200 }));
  const s = init(config(), { fetch: r.fetch, now: () => NOW });
  assert.deepEqual(await s.mail.send(LETTER), { ok: true, status: 200, id: "mail-1", state: "sent", duplicate: true });
});

test("over HTTPS the call is signed the way mail-service checks it", async () => {
  const r = recorder();
  const s = init(config(), { fetch: r.fetch, now: () => NOW, nonce: () => "nonce-7" });
  await s.mail.send(LETTER);
  const h = new Headers(r.calls[0].init.headers);
  assert.equal(h.get("x-mail-app"), "example-app");
  assert.equal(h.get("x-mail-key"), KEY);
  assert.equal(h.get("x-mail-timestamp"), String(NOW / 1000));
  assert.equal(h.get("x-mail-nonce"), "nonce-7");
  assert.equal(h.get("authorization"), null);
  const bodyHash = createHash("sha256").update(r.calls[0].init.body).digest("hex");
  const canonical = ["POST", "/send", String(NOW / 1000), "nonce-7", bodyHash].join("\n");
  assert.equal(h.get("x-mail-signature"), createHmac("sha256", KEY).update(canonical).digest("hex"));
});

test("each signed call carries a new nonce by default", async () => {
  const r = recorder();
  const s = init(config(), { fetch: r.fetch, now: () => NOW });
  await s.mail.send(LETTER);
  await s.mail.send({ ...LETTER, idempotencyKey: "receipt-42" });
  const [a, b] = r.calls.map((c) => new Headers(c.init.headers).get("x-mail-nonce"));
  assert.ok(a && b && a !== b);
});

test("over a service binding the key rides as a bearer token, and the app name can differ from the product", async () => {
  const r = recorder();
  const binding = { fetch: r.fetch };
  const s = init(config({ binding, app: "example" }), { fetch: () => assert.fail("not over HTTPS"), now: () => NOW });
  await s.mail.send(LETTER);
  const h = new Headers(r.calls[0].init.headers);
  assert.equal(h.get("x-mail-app"), "example");
  assert.equal(h.get("authorization"), `Bearer ${KEY}`);
  assert.equal(h.get("x-mail-signature"), null);
});

test("plain mail.send never falls back: an unreachable service is a failed send", async () => {
  let direct = 0;
  const s = init(config({ direct: async () => { direct++; } }), { fetch: async () => { throw new TypeError("network down"); }, now: () => NOW });
  assert.deepEqual(await s.mail.send(LETTER), { ok: false, status: 0, error: "unreachable" });
  assert.equal(direct, 0);
});

test("sendSignInLink uses mail-service when it answers, even with a refusal", async () => {
  const alarms = [];
  let direct = 0;
  for (const status of [202, 403, 429]) {
    const r = recorder(() => new Response(JSON.stringify({ ok: status === 202, error: "x" }), { status }));
    const s = init(config({ direct: async () => { direct++; }, alarm: (a) => alarms.push(a) }), { fetch: r.fetch, now: () => NOW });
    const out = await s.mail.sendSignInLink({ to: "pat.sample@example.test", subject: "Sign in", text: "Your link", idempotencyKey: `link-${status}` });
    assert.equal(out.via, "mail-service");
    assert.equal(r.calls[0].body.kind, "sign-in-link");
  }
  assert.equal(direct, 0);
  assert.deepEqual(alarms, []);
});

test("sendSignInLink falls back to the app's direct provider only when mail-service is unreachable, and alarms", async () => {
  for (const answer of [async () => { throw new TypeError("network down"); }, async () => new Response("", { status: 503 }), async () => new Response("", { status: 502 })]) {
    const alarms = [];
    const sent = [];
    const s = init(config({ direct: async (m) => { sent.push(m); }, alarm: (a) => alarms.push(a) }), { fetch: answer, now: () => NOW });
    const out = await s.mail.sendSignInLink({ to: "pat.sample@example.test", subject: "Sign in", text: "Your link", idempotencyKey: "link-1" });
    assert.deepEqual(out, { ok: true, via: "direct" });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "pat.sample@example.test");
    assert.equal(sent[0].from, "hello@example.test");
    assert.match(sent[0].text, /^Your link\n\n--\nExample App\n/);
    assert.equal(alarms.length, 1);
    assert.equal(alarms[0].event, "mail_service_unreachable");
    assert.equal(alarms[0].kind, "sign-in-link");
    assert.equal(JSON.stringify(alarms[0]).includes("pat.sample"), false);
  }
});

test("sendSignInLink with no direct provider still alarms, and reports the send failed", async () => {
  const alarms = [];
  const s = init(config({ alarm: (a) => alarms.push(a) }), { fetch: async () => { throw new TypeError("down"); }, now: () => NOW });
  const out = await s.mail.sendSignInLink({ to: "pat.sample@example.test", subject: "Sign in", text: "Your link", idempotencyKey: "link-1" });
  assert.deepEqual(out, { ok: false, via: "none" });
  assert.equal(alarms.length, 1);
});

test("sendSignInLink is for sign-in kinds only", async () => {
  const s = init(config(), { fetch: recorder().fetch, now: () => NOW });
  await assert.rejects(s.mail.sendSignInLink({ ...LETTER, kind: "receipt" }), /sign-in/);
});

test("footer: false sends the body as given, for a product that applies its own ruled block (#56)", async () => {
  const r = recorder();
  const { feedbackUrl, mailingAddress, ...mail } = config({ footer: false }).mail;
  const s = init({ product: "example-app", mail }, { fetch: r.fetch, now: () => NOW });
  await s.mail.send({ ...LETTER, text: "Thanks.\n\nExample App © 2026\n", html: "<html><body><p>Thanks.</p><p>Example App © 2026</p></body></html>" });
  const b = r.calls[0].body;
  assert.equal(b.text, "Thanks.\n\nExample App © 2026\n");
  assert.equal(b.html, "<html><body><p>Thanks.</p><p>Example App © 2026</p></body></html>");
  assert.equal(b.from_name, "Example App");
  assert.throws(() => init(config({ footer: "no" })), /footer/);
  assert.throws(() => init({ product: "example-app", mail: { ...mail, footer: undefined } }), /feedbackUrl/, "without footer: false the kit's block still needs its feedback link");
});

test("with footer: false, sendSignInLink's direct road carries the body as given too (#56)", async () => {
  const sent = [];
  const s = init(config({ footer: false, direct: async (m) => { sent.push(m); } }), { fetch: async () => { throw new TypeError("down"); }, now: () => NOW });
  await s.mail.sendSignInLink({ to: "pat.sample@example.test", subject: "Sign in", text: "Your link", idempotencyKey: "link-1" });
  assert.equal(sent[0].text, "Your link");
});

test('footer: "memberspark" appends MS-MAIL-1 word for word, the typed flag in both parts (#136)', async () => {
  const r = recorder();
  const { feedbackUrl, ...mail } = config({ footer: "memberspark", senderName: "FundingSpark" }).mail;
  const s = init({ product: "fundingspark", mail }, { fetch: r.fetch, now: () => NOW });
  await s.mail.send({ ...LETTER, html: "<html><body><p>Thanks.</p></body></html>" });
  const { text, html } = r.calls[0].body;
  assert.equal(text, "Thanks.\n\nFundingSpark © 2026\nBy MemberSpark, a BC non-profit\n1 Invented Road, Testville 🇨🇦\n");
  assert.equal(html, "<html><body><p>Thanks.</p><p>FundingSpark © 2026<br>By MemberSpark, a BC non-profit<br>1 Invented Road, Testville 🇨🇦</p></body></html>");
  assert.doesNotMatch(text, /Feedback:|--/);
});

test('footer: "memberspark" takes the year of the send and refuses a missing mailing address (#136)', async () => {
  const r = recorder();
  const s = init(config({ footer: "memberspark" }), { fetch: r.fetch, now: () => Date.UTC(2027, 0, 1) });
  await s.mail.send(LETTER);
  assert.match(r.calls[0].body.text, /\nExample App © 2027\n/);
  for (const mailingAddress of [undefined, ""]) assert.throws(() => init(config({ footer: "memberspark", mailingAddress })), /mailingAddress/);
  assert.throws(() => init(config({ footer: "Memberspark" })), /footer/);
});

test("mail.check signs a call to the non-writing check road (derickca/mail-service#178), as /send is signed", async () => {
  const r = recorder(() => new Response(JSON.stringify({ ok: true, app: "example-app" }), { status: 200 }));
  const kit = init(config(), { fetch: async (url, i) => { r.calls.push({ url: String(url), init: i }); return new Response(JSON.stringify({ ok: true, app: "example-app" }), { status: 200 }); }, now: () => NOW, nonce: () => "n-1" });
  const out = await kit.mail.check();
  assert.deepEqual(out, { ok: true, status: 200, app: "example-app" });
  const { url, init: sent } = r.calls[0];
  assert.equal(url, "https://mail.certifiable.media/send/check");
  assert.equal(sent.method, "POST");
  const h = sent.headers;
  assert.equal(h["x-mail-app"], "example-app");
  assert.equal(h["x-mail-key"], KEY);
  const canonical = ["POST", "/send/check", String(NOW / 1000), "n-1", createHash("sha256").update(sent.body).digest("hex")].join("\n");
  assert.equal(h["x-mail-signature"], createHmac("sha256", KEY).update(canonical).digest("hex"));
});

test("mail.check over a service binding sends the key as a bearer, and is red on 401 or no answer", async () => {
  const seen = [];
  const binding = { fetch: async (url, i) => { seen.push({ url: String(url), init: i }); return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }); } };
  const kit = init(config({ binding }), { fetch: async () => { throw new Error("fetch is not used over a binding"); }, now: () => NOW, nonce: () => "n-1" });
  assert.deepEqual(await kit.mail.check(), { ok: false, status: 401, error: "unauthorized" });
  assert.equal(seen[0].url, "https://mail.certifiable.media/send/check");
  assert.equal(seen[0].init.headers.authorization, `Bearer ${KEY}`);
  const gone = init(config(), { fetch: async () => { throw new Error("no route"); }, now: () => NOW, nonce: () => "n-1" });
  assert.deepEqual(await gone.mail.check(), { ok: false, status: 0, error: "unreachable" });
});

test("#156: footer: false needs no senderName, and sends no from_name when none is given", async () => {
  const r = recorder();
  const { feedbackUrl, mailingAddress, senderName, ...mail } = config({ footer: false }).mail;
  const s = init({ product: "example-app", mail }, { fetch: r.fetch, now: () => NOW });
  await s.mail.send({ ...LETTER, text: "Thanks." });
  assert.equal("from_name" in r.calls[0].body, false);
  assert.equal(r.calls[0].body.text, "Thanks.");
  const given = recorder();
  await init({ product: "example-app", mail: { ...mail, senderName: "Example App" } }, { fetch: given.fetch, now: () => NOW }).mail.send({ ...LETTER });
  assert.equal(given.calls[0].body.from_name, "Example App", "when given, it still rides");
  assert.throws(() => init({ product: "example-app", mail: { ...mail, footer: undefined } }), /senderName/, "the kit's own block still needs it");
  assert.throws(() => init({ product: "example-app", mail: { ...mail, footer: "memberspark", mailingAddress: "1 Road" } }), /senderName/);
});

test("#156: a refusal carries the service's answer text, unscrubbed, as body", async () => {
  const r = recorder(() => new Response(JSON.stringify({ error: "kind_not_allowed", detail: "pat.sample@example.test" }), { status: 403 }));
  const out = await init(config(), { fetch: r.fetch, now: () => NOW }).mail.send(LETTER);
  assert.equal(out.ok, false);
  assert.equal(out.status, 403);
  assert.equal(out.error, "kind_not_allowed");
  assert.equal(out.body, '{"error":"kind_not_allowed","detail":"pat.sample@example.test"}');
  const plain = recorder(() => new Response("upstream says no", { status: 400 }));
  const out2 = await init(config(), { fetch: plain.fetch, now: () => NOW }).mail.send({ ...LETTER, idempotencyKey: "k2" });
  assert.deepEqual([out2.error, out2.body], ["refused", "upstream says no"]);
});
