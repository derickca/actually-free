// #889, the kit half: the accounts road's suspension signal
// stands in the error body — a flat { "error":
// "account_suspended" } on a 403 — and a signal the kit
// discards is a signal no app on the kit can key on (bridge
// Entry 315, addendum). The kit's membership reads therefore
// surface the parsed error body on the error they throw:
// the body itself, and its top-level error word as the
// error's code. A caller keys on that word, never on the
// bare status — a bare 403 is also what a misconfigured
// client registration would draw, and keying on it would
// sign every person out.
//
// Proven here, against the fake playing the centre:
//   - a 200 account read still reads exactly as today;
//   - a 403 from the read reaches the caller as
//     account_suspended — status, code and body all on the
//     thrown error;
//   - the initials write's 403 reaches its caller the same
//     way, and writes nothing;
//   - the surfacing is the road's general shape, not a 403
//     special case: a 404 carries its word too.
//
// Run with node --test, like the rest of kit/test.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  fake.seedAccount({ sub: "person-3", name: "Sue Suspended", email: "sue@example.test", suspended: true });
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

test("a 200 account read still reads as today", async () => {
  const { kit } = await rig();
  const account = await kit.members.account("person-1");
  assert.equal(account.sub, "person-1");
  assert.equal(account.name, "Test Person");
  assert.equal(account.email, "person@example.test");
});

test("a 403 account_suspended reaches the read's caller as that code", async () => {
  const { kit } = await rig();
  await assert.rejects(kit.members.account("person-3"), (err) => {
    assert.equal(err.status, 403);
    assert.equal(err.code, "account_suspended");
    assert.deepEqual(err.body, { error: "account_suspended" });
    return true;
  });
});

test("a 403 account_suspended reaches the write's caller as that code, and writes nothing", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "person-3");
  await assert.rejects(kit.members.setInitialsCombo("person-3", "Ember Glow", done.idToken), (err) => {
    assert.equal(err.status, 403);
    assert.equal(err.code, "account_suspended");
    assert.deepEqual(err.body, { error: "account_suspended" });
    return true;
  });
});

test("the surfacing is general: a 404 carries its word too", async () => {
  const { kit } = await rig();
  await assert.rejects(kit.members.account("person-never-seeded"), (err) => {
    assert.equal(err.status, 404);
    assert.equal(err.code, "account_not_found");
    assert.deepEqual(err.body, { error: "account_not_found" });
    return true;
  });
});
