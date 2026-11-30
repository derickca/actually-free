// services: log.error, log.audit, log.planted and log.wrap against the
// central-logging spec (agents-policy docs/architecture/central-logging,
// section 1 and 2). No network: console and queue are injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { init } from "../index.js";
import { LOG_FIELDS } from "../log.js";

const LOGGING = { signatures: ["order.failed"], actions: { "role.granted": "organization", "sign-in": "personal" } };
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

function rig(extra = {}) {
  const lines = [];
  const sent = [];
  let t = NOW;
  const queue = { async send(m) { sent.push(m); } };
  const seams = { console: { error: (l) => lines.push(JSON.parse(l)) }, now: () => t, nonce: () => "id-" + (lines.length + sent.length), sleep: async () => {} };
  const svc = init({ product: "example-app", log: { logging: LOGGING, queue, ...extra } }, seams);
  return { svc, lines, sent, queue, advance: (ms) => { t += ms; } };
}

test("log.error writes one console.error line in the fixed field names", () => {
  const { svc, lines } = rig();
  svc.log.error({ signature: "order.failed", where: "POST /order", accountId: "acct-1", requestId: "r-1", err: new TypeError("secret body") });
  assert.equal(lines.length, 1);
  assert.deepEqual(Object.keys(lines[0]).sort(), [...LOG_FIELDS].sort());
  assert.equal(lines[0].level, "error");
  assert.equal(lines[0].product, "example-app");
  assert.equal(lines[0].signature, "order.failed");
  assert.equal(lines[0].where, "POST /order");
  assert.equal(lines[0].accountId, "acct-1");
  assert.equal(lines[0].requestId, "r-1");
  assert.equal(lines[0].errName, "TypeError");
  assert.ok(!JSON.stringify(lines[0]).includes("secret body"), "no message body in the line");
});

test("log.error generates a request id and logs an unknown name as unnamed", () => {
  const { svc, lines } = rig();
  svc.log.error({ signature: "made.up", where: "job" });
  assert.equal(lines[0].signature, "unnamed");
  assert.equal(lines[0].attempted, "made.up");
  assert.ok(lines[0].requestId);
});

test("log.error needs a signature and a where", () => {
  const { svc } = rig();
  assert.throws(() => svc.log.error({ where: "x" }), TypeError);
  assert.throws(() => svc.log.error({ signature: "order.failed" }), TypeError);
});

test("log.error is limited to 100 lines a minute per signature", () => {
  const { svc, lines, advance } = rig();
  for (let i = 0; i < 150; i++) svc.log.error({ signature: "order.failed", where: "w" });
  assert.equal(lines.length, 100);
  advance(61_000);
  svc.log.error({ signature: "order.failed", where: "w" });
  assert.equal(lines.length, 101);
});

test("log.audit queues an event with the kit's fields and no store-owned ones", async () => {
  const { svc, sent } = rig();
  await svc.log.audit({ action: "role.granted", target: "acct-2", orgId: "org-1", audience: "organization", detail: { role: "admin" }, actor: "acct-1", requestId: "r-1" });
  assert.equal(sent.length, 1);
  const e = sent[0];
  assert.equal(e.action, "role.granted");
  assert.equal(e.audience, "organization");
  assert.equal(e.orgId ?? e.org_id, "org-1");
  assert.ok(e.event_id);
  assert.equal(e.request_id, "r-1");
  assert.equal("at" in e, false, "the store stamps the time");
  assert.equal("product" in e, false, "the queue names the product");
});

test("log.audit refuses an action off the list and logs the refusal as an error", async () => {
  const { svc, sent, lines } = rig();
  await svc.log.audit({ action: "nope", target: "x", audience: "platform" });
  assert.equal(sent.length, 0);
  assert.equal(lines[0].signature, "audit.refused");
});

test("log.audit refuses an audience that disagrees with the list", async () => {
  const { svc, sent } = rig();
  await svc.log.audit({ action: "sign-in", target: "x", audience: "platform" });
  assert.equal(sent.length, 0);
});

test("log.audit retries, then reports audit.send_failed once a minute, never throws", async () => {
  let tries = 0;
  const { svc, lines, advance } = rig({ queue: { async send() { tries++; throw new Error("down"); } } });
  for (let i = 0; i < 5; i++) await svc.log.audit({ action: "sign-in", target: "x", audience: "personal" });
  assert.equal(tries, 15, "three tries each");
  assert.equal(lines.filter((l) => l.signature === "audit.send_failed").length, 1);
  advance(61_000);
  await svc.log.audit({ action: "sign-in", target: "x", audience: "personal" });
  assert.equal(lines.filter((l) => l.signature === "audit.send_failed").length, 2);
});

test("a missing queue binding fails check(), not a live audit call", async () => {
  const lines = [];
  const svc = init({ product: "p", log: { logging: LOGGING } }, { console: { error: (l) => lines.push(JSON.parse(l)) } });
  assert.throws(() => svc.log.check(), /queue/);
  await svc.log.audit({ action: "sign-in", target: "x", audience: "personal" });
  assert.equal(lines[0].signature, "audit.send_failed");
});

test("check() rejects a malformed logging.json", () => {
  const bad = (logging) => init({ product: "p", log: { logging, queue: { send() {} } } });
  assert.throws(() => bad({ signatures: "x", actions: {} }), TypeError);
  assert.throws(() => bad({ signatures: [], actions: { a: "everyone" } }), TypeError);
  assert.doesNotThrow(() => rig().svc.log.check());
});

test("planted writes the watch.planted error and the planted audit event", async () => {
  const { svc, lines, sent } = rig();
  await svc.log.planted();
  assert.equal(lines[0].signature, "watch.planted");
  assert.equal(sent[0].action, "watch.planted");
  assert.equal(sent[0].audience, "platform");
});

test("wrap logs a throw from fetch, scheduled and queue, and rethrows", async () => {
  const { svc, lines } = rig();
  const boom = async () => { throw new RangeError("x"); };
  const w = svc.log.wrap({ fetch: boom, scheduled: boom, queue: boom, other: 1 });
  await assert.rejects(() => w.fetch(new Request("https://example.test/a"), {}, {}), RangeError);
  await assert.rejects(() => w.scheduled({ cron: "0 3 * * *" }, {}, {}), RangeError);
  await assert.rejects(() => w.queue({ queue: "q" }, {}, {}), RangeError);
  assert.deepEqual(lines.map((l) => l.where), ["fetch GET /a", "scheduled 0 3 * * *", "queue q"]);
  assert.ok(lines.every((l) => l.signature === "unhandled"));
  assert.equal(w.other, 1);
});

test("wrap passes a result through and covers Durable Object methods", async () => {
  const { svc, lines } = rig();
  const ok = svc.log.wrap({ fetch: async () => "fine" });
  assert.equal(await ok.fetch(new Request("https://example.test/")), "fine");
  class Room { async join() { return 1; } async fail() { throw new Error("x"); } }
  const Wrapped = svc.log.wrapObject(Room);
  const room = new Wrapped();
  assert.equal(await room.join(), 1);
  await assert.rejects(() => room.fail(), Error);
  assert.equal(lines[0].where, "Room.fail");
  assert.equal(lines.length, 1);
});
