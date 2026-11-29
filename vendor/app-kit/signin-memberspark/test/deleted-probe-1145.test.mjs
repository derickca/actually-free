// The account.deleted confirmation pin (#1145): the events road's
// probe confirms a deletion only when the centre's status and the
// centre's word stand together — 410 carrying the flat JSON error
// account_deleted (#907). A bare status is never the verdict: a
// transport layer (a proxy, a CDN, a routing answer) can return
// 410 with no centre body at all, and the handler behind the probe
// deletes the person's saves, sessions and user row. Run with
// node --test kit/test/deleted-probe-1145.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

// The kit is configured from the fake's discovery document, the
// way a product is told to configure itself (#262).
async function discovered(fake) {
  const res = await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"));
  return res.json();
}

// A rig whose road to the accounts probe can be answered by a
// stand-in answer instead of the fake's, so each shape a probe
// answer can take stands in its own case below. Every other call
// — the key set the event token is checked against above all —
// still goes to the fake.
async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const discovery = await discovered(fake);
  const stand = { probe: null }; // a factory for the probe's answer, or null for the fake's own
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => {
      if (stand.probe && String(url).includes("/accounts/person-1")) return stand.probe();
      return fake.fetch(new Request(url, opts));
    },
  });
  return { fake, kit, stand };
}

// The body the service sends a token in (#292): form-encoded, the
// field named for the token, as the service's own send posts it.
const asSent = (field, token) => ({
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: field + "=" + encodeURIComponent(token),
});

// One account.deleted event, driven the way the standing suite
// drives it: the fake mints the token (the send to "x" fails
// before any network, #446), and the token reaches kit.events as
// the product's wired address would hand it over.
async function driveDeleted(fake, kit, handled) {
  await fake.sendEvent("x", { clientId: "testproduct", kind: "account.deleted", sub: "person-1" }).catch(() => {});
  const token = fake.sentTo[fake.sentTo.length - 1].token;
  return kit.events(new Request("https://product.example.test/events",
    { method: "POST", ...asSent("event_token", token) }),
    { "account.deleted": async (e) => { handled.push(e.sub); } });
}

const jsonAnswer = (body, status) => () => new Response(JSON.stringify(body),
  { status, headers: { "content-type": "application/json" } });

test("the coded 410 confirms: status 410 carrying account_deleted runs the handler", async () => {
  const { fake, kit, stand } = await rig();
  stand.probe = jsonAnswer({ error: "account_deleted" }, 410);
  const handled = [];
  const res = await driveDeleted(fake, kit, handled);
  assert.equal(res.status, 200);
  assert.deepEqual(handled, ["person-1"]);
});

test("a bare 410 confirms nothing: no body, the event unacted, the refusal answered", async () => {
  const { fake, kit, stand } = await rig();
  stand.probe = () => new Response(null, { status: 410 });
  const handled = [];
  const res = await driveDeleted(fake, kit, handled);
  assert.equal(res.status, 400);
  assert.equal(await res.text(), "deletion not confirmed");
  assert.deepEqual(handled, []);
});

test("a 410 carrying a web page's body confirms nothing: a transport answer is not the centre's verdict", async () => {
  const { fake, kit, stand } = await rig();
  stand.probe = () => new Response("<html><body>Gone</body></html>",
    { status: 410, headers: { "content-type": "text/html" } });
  const handled = [];
  const res = await driveDeleted(fake, kit, handled);
  assert.equal(res.status, 400);
  assert.deepEqual(handled, []);
});

test("a 410 carrying another word confirms nothing", async () => {
  const { fake, kit, stand } = await rig();
  stand.probe = jsonAnswer({ error: "account_suspended" }, 410);
  const handled = [];
  const res = await driveDeleted(fake, kit, handled);
  assert.equal(res.status, 400);
  assert.deepEqual(handled, []);
});

test("the word without the status confirms nothing: a 200 carrying account_deleted", async () => {
  const { fake, kit, stand } = await rig();
  stand.probe = jsonAnswer({ error: "account_deleted" }, 200);
  const handled = [];
  const res = await driveDeleted(fake, kit, handled);
  assert.equal(res.status, 400);
  assert.deepEqual(handled, []);
});
