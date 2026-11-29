// #946: beside the ops field #914 surfaces, the identity
// carries the judgement on it — identity.hasOps(productId) —
// so no product writes the comparison itself. The two natural
// checks each fail, in opposite directions: ops.includes(id)
// reads false under "all" (the string does not contain the id)
// and throws where the field is absent, so the holder of an
// every-app grant is refused; and a bare truthiness check on
// the field admits a person whose grant covers another
// product alone. The helper answers from the verified claims
// the identity already carries:
//
//   - "all" answers true for any product id;
//   - a list answers true only for the ids it names;
//   - an absent field answers false;
//   - the near-miss shapes answer false: "ALL", a list
//     holding only "all", another product's list, and any
//     malformed shape (a number, a list with a non-string
//     in it) — a shape the centre never mints is no standing,
//     even where the raw claim names this product.
//
// The helper stands on the identity as consumers receive it:
// the callback's return, the identity route() hands the
// product's onIdentity hook, and a spread copy of either.
//
// The fake plays the centre: seedAccount's ops is the grant
// the fake's tokens carry, in the service's own shape
// (#812) — and, for the near-miss and malformed pins, in
// shapes one step off it, signed the same way, so the kit's
// reading of a verified-but-wrong-shaped claim is what is
// judged.
//
// Run with node --test, like the rest of kit/test.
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
  fake.seedAccount({ sub: "ops-all", name: "All Apps Ops", email: "all@example.test", ops: "all" });
  fake.seedAccount({ sub: "ops-named", name: "Named Ops", email: "named@example.test", ops: ["testproduct", "otherproduct"] });
  fake.seedAccount({ sub: "ops-other", name: "Other Only Ops", email: "other@example.test", ops: ["otherproduct"] });
  fake.seedAccount({ sub: "ops-shout", name: "Shouted Ops", email: "shout@example.test", ops: "ALL" });
  fake.seedAccount({ sub: "ops-list-all", name: "List All Ops", email: "listall@example.test", ops: ["all"] });
  fake.seedAccount({ sub: "ops-number", name: "Number Ops", email: "number@example.test", ops: 42 });
  fake.seedAccount({ sub: "ops-mixed", name: "Mixed Ops", email: "mixed@example.test", ops: ["testproduct", 7] });
  const discovery = await (await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"))).json();
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}

async function roundTrip(fake, kit, sub) {
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const authorizeUrl = start.headers.get("location");
  const cookie = (start.headers.get("set-cookie") || "").split(";")[0];
  const atFake = await fake.fetch(new Request(authorizeUrl + "&fake_sub=" + sub));
  assert.equal(atFake.status, 302);
  const back = atFake.headers.get("location");
  return kit.callback(new Request(back, { headers: { cookie } }));
}

test("an every-app grant: hasOps answers true for any product", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-all");
  assert.equal(done.identity.ops, "all");
  assert.equal(done.identity.hasOps("testproduct"), true);
  assert.equal(done.identity.hasOps("otherproduct"), true);
  assert.equal(done.identity.hasOps("never-heard-of-it"), true);
});

test("named grants: hasOps answers true for members and false for the rest", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-named");
  assert.deepEqual(done.identity.ops, ["testproduct", "otherproduct"]);
  assert.equal(done.identity.hasOps("testproduct"), true);
  assert.equal(done.identity.hasOps("otherproduct"), true);
  assert.equal(done.identity.hasOps("thirdproduct"), false);
});

test("no grant: the helper stands on the identity and answers false", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "person-1");
  assert.equal(done.identity.ops, undefined);
  assert.equal(typeof done.identity.hasOps, "function");
  assert.equal(done.identity.hasOps("testproduct"), false);
});

test("another product's list alone does not cover this product", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-other");
  assert.equal(done.identity.hasOps("testproduct"), false);
  assert.equal(done.identity.hasOps("otherproduct"), true);
});

test("the near-miss word: a verified ALL claim is no standing", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-shout");
  assert.equal(done.identity.ops, undefined);
  assert.equal(done.identity.hasOps("testproduct"), false);
});

test("the near-miss list: a list holding only \"all\" names no product", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-list-all");
  assert.deepEqual(done.identity.ops, ["all"]);
  assert.equal(done.identity.hasOps("testproduct"), false);
});

test("a malformed claim shape is no standing: a number", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-number");
  assert.equal(done.identity.ops, undefined);
  assert.equal(done.identity.hasOps("testproduct"), false);
});

test("a malformed claim shape is no standing: a list with a non-string in it", async () => {
  // The raw claim names this product, but the shape is not
  // one the centre mints, so the kit reads no standing from
  // it — a check over the raw claim would have admitted.
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-mixed");
  assert.equal(done.identity.ops, undefined);
  assert.equal(done.identity.hasOps("testproduct"), false);
});

test("the helper answers from the verified standing, not a field rewritten after the fact", async () => {
  const { fake, kit } = await rig();
  const plain = await roundTrip(fake, kit, "person-1");
  plain.identity.ops = "all";
  assert.equal(plain.identity.hasOps("testproduct"), false);
  const named = await roundTrip(fake, kit, "ops-named");
  named.identity.ops = undefined;
  assert.equal(named.identity.hasOps("testproduct"), true);
});

test("the helper stands on the identity route() hands the product's hook", async () => {
  const { fake, kit } = await rig();
  const start = await kit.route(new Request(PRODUCT + "/auth/memberspark/sign-in?returnTo=/account"));
  const setCookies = typeof start.headers.getSetCookie === "function" ? start.headers.getSetCookie() : [];
  const cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=ops-named"));
  const seen = [];
  await kit.route(new Request(atFake.headers.get("location"), { headers: { cookie } }),
    { onIdentity: async (identity) => { seen.push(identity); } });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].hasOps("testproduct"), true);
  assert.equal(seen[0].hasOps("thirdproduct"), false);
});

test("a spread copy of the identity keeps a working helper", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-named");
  const copy = { ...done.identity };
  assert.equal(copy.hasOps("testproduct"), true);
  assert.equal(copy.hasOps("thirdproduct"), false);
});
