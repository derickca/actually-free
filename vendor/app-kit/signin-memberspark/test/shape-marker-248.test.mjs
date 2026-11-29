// #248, brief 1: the journey's shape, recorded at runtime.
//
// The 2026-11-11 traces could not be settled from any record: no
// row anywhere said whether a real journey travelled as a pop-up
// or full-page, and the one server-side trace of the shape — the
// flow cookie's mode, on the product — was destroyed by the
// failure itself, because callback() checked the answer's iss
// before it ever read the flow.
//
// The marker's channel is the one the marking doctrine leaves
// open. The authorize address carries no shape claim — nothing
// in an address or in any script-readable place may claim the
// mode (the standing assertion in kit.test.mjs), so the centre
// cannot learn the taken shape at authorize time. What it can
// learn it from is the product itself: callback() reads the
// flow's mode before any check that can throw, hands it back on
// every outcome, and carries it in its code exchange — a
// server-to-server call over the product's own credential —
// where MemberSpark logs it. This check pins the kit's half:
//
//   - neither start marks its authorize address with the shape;
//   - callback() hands the mode it read back on every outcome —
//     the identity result, the word outcomes, and the refusals
//     it throws — so the product can record it even when the
//     journey dies at the callback, the #248 case;
//   - the code exchange carries the mode the callback read.
//
// Run: node --test kit/test/shape-marker-248.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/memberspark/callback";

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const exchanges = [];
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT,
    issuer: fake.issuer, apiBase: fake.issuer + "/api/v1",
    fetch: (url, opts) => {
      if (String(url).endsWith("/oauth2/token")) exchanges.push(new URLSearchParams(opts.body));
      return fake.fetch(new Request(url, opts));
    },
  });
  return { fake, kit, exchanges };
}

const cookieOf = (res) => (res.headers.get("set-cookie") || "").split(";")[0];

// A completed journey through the fake, from either start.
async function complete(kit, fake, popup) {
  const start = popup
    ? await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup"))
    : await kit.signIn(new Request(PRODUCT + "/private"));
  const cookie = cookieOf(start);
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  assert.equal(atFake.status, 302);
  return { start, cookie, back: atFake.headers.get("location") };
}

test("neither start marks its authorize address with the shape", async () => {
  const { kit } = await rig();
  for (const start of [
    await kit.signIn(new Request(PRODUCT + "/private")),
    await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup")),
  ]) {
    const loc = new URL(start.headers.get("location"));
    assert.equal(loc.searchParams.get("ms_mode"), null, "no shape mark rides the address");
    assert.equal(
      [...loc.searchParams.keys()].some((k) => /mode|popup|display/i.test(k)), false,
      "no mode-shaped parameter rides the address at all");
  }
});

test("a completed popup journey hands its mode back with the identity", async () => {
  const { fake, kit } = await rig();
  const { cookie, back } = await complete(kit, fake, true);
  const done = await kit.callback(new Request(back, { headers: { cookie } }));
  assert.equal(done.identity.sub, "person-1");
  assert.equal(done.mode, "popup");
});

test("a completed page journey hands its mode back with the identity", async () => {
  const { fake, kit } = await rig();
  const { cookie, back } = await complete(kit, fake, false);
  const done = await kit.callback(new Request(back, { headers: { cookie } }));
  assert.equal(done.identity.sub, "person-1");
  assert.equal(done.mode, "page");
});

test("the popup journey's exchange carries the mode the callback read", async () => {
  const { fake, kit, exchanges } = await rig();
  const { cookie, back } = await complete(kit, fake, true);
  await kit.callback(new Request(back, { headers: { cookie } }));
  assert.equal(exchanges.length, 1);
  assert.equal(exchanges[0].get("ms_mode"), "popup");
});

test("the page journey's exchange carries the mode the callback read", async () => {
  const { fake, kit, exchanges } = await rig();
  const { cookie, back } = await complete(kit, fake, false);
  await kit.callback(new Request(back, { headers: { cookie } }));
  assert.equal(exchanges.length, 1);
  assert.equal(exchanges[0].get("ms_mode"), "page");
});

test("the issuer refusal on a popup journey carries the mode it read — the #248 case", async () => {
  const { fake, kit } = await rig();
  const { cookie, back } = await complete(kit, fake, true);
  const wrong = new URL(back);
  wrong.searchParams.set("iss", "https://elsewhere.example.test");
  await assert.rejects(
    kit.callback(new Request(wrong.toString(), { headers: { cookie } })),
    (err) => {
      assert.equal(err.unknownIssuer, true, "the refusal keeps its #418 mark");
      assert.equal(err.mode, "popup", "the mode was read before the check that threw");
      return true;
    });
});

test("the issuer refusal on a page journey carries page as its mode", async () => {
  const { fake, kit } = await rig();
  const { cookie, back } = await complete(kit, fake, false);
  const wrong = new URL(back);
  wrong.searchParams.set("iss", "https://elsewhere.example.test");
  await assert.rejects(
    kit.callback(new Request(wrong.toString(), { headers: { cookie } })),
    (err) => {
      assert.equal(err.unknownIssuer, true);
      assert.equal(err.mode, "page");
      return true;
    });
});

test("a decline on a popup journey returns its mode with the word outcome", async () => {
  const { fake, kit } = await rig();
  const start = await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup"));
  const cookie = cookieOf(start);
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const back = REDIRECT + "?" + new URLSearchParams({
    iss: fake.issuer, state, error: "access_denied",
  });
  const done = await kit.callback(new Request(back, { headers: { cookie } }));
  assert.equal(done.cancelled, true);
  assert.equal(done.mode, "popup");
});

test("a failure on a popup journey returns its mode with the word outcome", async () => {
  const { fake, kit } = await rig();
  const start = await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup"));
  const cookie = cookieOf(start);
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const back = REDIRECT + "?" + new URLSearchParams({
    iss: fake.issuer, state, error: "server_error",
  });
  const done = await kit.callback(new Request(back, { headers: { cookie } }));
  assert.equal(done.failed, true);
  assert.equal(done.mode, "popup");
});

test("a decline on a page journey returns page as its mode", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const cookie = cookieOf(start);
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const back = REDIRECT + "?" + new URLSearchParams({
    iss: fake.issuer, state, error: "access_denied",
  });
  const done = await kit.callback(new Request(back, { headers: { cookie } }));
  assert.equal(done.cancelled, true);
  assert.equal(done.mode, "page");
});

test("an arrival with no flow standing carries no mode — there is no mode to read", async () => {
  const { fake, kit } = await rig();
  const back = REDIRECT + "?" + new URLSearchParams({
    iss: fake.issuer, state: "no-such-state", code: "c1",
  });
  await assert.rejects(
    kit.callback(new Request(back)),
    (err) => {
      assert.equal(err.noFlow, true, "the refusal keeps its #370 mark");
      assert.equal(err.mode, undefined, "no flow of this answer's stands, so no mode is claimed");
      return true;
    });
});

test("a code exchange failure on a popup journey carries the mode it read", async () => {
  const { fake, kit } = await rig();
  const { cookie, back } = await complete(kit, fake, true);
  const broken = new URL(back);
  broken.searchParams.set("code", "not-a-real-code");
  await assert.rejects(
    kit.callback(new Request(broken.toString(), { headers: { cookie } })),
    (err) => {
      assert.equal(err.mode, "popup");
      return true;
    });
});
