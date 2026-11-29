// #368: a product's callback handler serves the kit's word
// outcomes ({ cancelled } / { failed }) untouched, before its
// own arrival logic. An outcome with no identity is a word to
// pass on, not an arrival to refuse: TaskSparkle's handler, grown
// around the older kit, read the outcome as an arrival, found no
// subject and refused it — the pop-up stood on a 403 page, the
// opener heard nothing, and a full-page decline met the same 403.
//
// The kit's own router is a callback handler the kit ships, so
// it is held to the same rule here: route() hands the callback's
// answer back exactly as callback() built it, and onIdentity —
// the product's session-minting step, which reads identity.sub —
// runs only on an answer that carries an identity. These checks
// drive word answers through route() the way the centre sends
// them, with hooks shaped the way a product's hook is shaped.
// Run: node --test kit/test/callback-words-368.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/memberspark/callback";

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT,
    issuer: fake.issuer, apiBase: fake.issuer + "/api/v1",
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}

function setCookies(res) {
  return typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
}

// Start a journey through route() and read back the flow the
// start stood on this browser.
async function startViaRoute(kit, address) {
  const res = await kit.route(new Request(address));
  assert.equal(res.status, 302);
  const raw = setCookies(res).find((c) => c.includes("ms_state"));
  assert.ok(raw, "the start sets a flow cookie");
  const pair = raw.split(";")[0];
  const value = pair.slice(pair.indexOf("=") + 1);
  return { cookie: pair, flow: JSON.parse(Buffer.from(value, "base64url").toString("utf8")) };
}

// The centre's error answer, sent to the product's callback
// address the way the door sends the window back.
function errorAnswer(fake, flow, error) {
  const back = new URL(REDIRECT);
  back.search = new URLSearchParams({ error, state: flow.state, iss: fake.issuer }).toString();
  return back.toString();
}

test("route serves a pop-up decline untouched: the word page answers, onIdentity never runs", async () => {
  const { fake, kit } = await rig();
  const { cookie, flow } = await startViaRoute(kit, PRODUCT + "/auth/memberspark/popup?returnTo=/boards");
  assert.equal(flow.mode, "popup");
  const calls = [];
  const res = await kit.route(
    new Request(errorAnswer(fake, flow, "access_denied"), { headers: { cookie } }),
    { onIdentity: async (identity) => { calls.push(identity); } });
  assert.deepEqual(calls, [], "a decline carries no identity; the hook must not run");
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /memberspark:sign-in-cancelled/);
  assert.doesNotMatch(body, /sign-in-failed/);
});

test("route survives a product-shaped hook on a decline: the hook reads identity.sub, the word still answers", async () => {
  const { fake, kit } = await rig();
  const { cookie, flow } = await startViaRoute(kit, PRODUCT + "/auth/memberspark/popup?returnTo=/boards");
  // The session-minting shape: the hook reads the identity it is
  // handed. Handed the nothing a decline carries, it throws —
  // the swallow TaskSparkle's handler performed. route() must
  // never hand it a word outcome at all.
  const sessions = [];
  const res = await kit.route(
    new Request(errorAnswer(fake, flow, "access_denied"), { headers: { cookie } }),
    { onIdentity: async (identity) => { sessions.push(identity.sub); } });
  assert.deepEqual(sessions, []);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /memberspark:sign-in-cancelled/);
});

test("route serves a pop-up failure untouched: the failed word answers, onIdentity never runs", async () => {
  const { fake, kit } = await rig();
  const { cookie, flow } = await startViaRoute(kit, PRODUCT + "/auth/memberspark/popup?returnTo=/boards");
  const calls = [];
  const res = await kit.route(
    new Request(errorAnswer(fake, flow, "server_error"), { headers: { cookie } }),
    { onIdentity: async (identity) => { calls.push(identity); } });
  assert.deepEqual(calls, [], "a failure carries no identity; the hook must not run");
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /memberspark:sign-in-failed/);
  assert.doesNotMatch(body, /sign-in-cancelled/);
});

test("route serves a full-page decline untouched: the redirect back answers, onIdentity never runs", async () => {
  const { fake, kit } = await rig();
  const { cookie, flow } = await startViaRoute(kit, PRODUCT + "/auth/memberspark/sign-in?returnTo=/boards");
  const calls = [];
  const res = await kit.route(
    new Request(errorAnswer(fake, flow, "access_denied"), { headers: { cookie } }),
    { onIdentity: async (identity) => { calls.push(identity); } });
  assert.deepEqual(calls, [], "a decline carries no identity; the hook must not run");
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/boards");
});

test("route still runs onIdentity first on a completion, before the redirect answers", async () => {
  const { fake, kit } = await rig();
  const start = await kit.route(new Request(PRODUCT + "/auth/memberspark/sign-in?returnTo=/account"));
  const cookie = setCookies(start).map((c) => c.split(";")[0]).join("; ");
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const seen = [];
  const res = await kit.route(new Request(atFake.headers.get("location"), { headers: { cookie } }),
    { onIdentity: async (identity) => { seen.push(identity.sub); } });
  assert.deepEqual(seen, ["person-1"]);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/account");
});
