// #965: the judgement #946 put on the identity —
// identity.hasOps — now stands exported as a pure helper,
// opsCovers(ops, productId), so a product judges any
// verified claims' ops value with the kit's own code. The
// road that needs it is the re-check: the kit does not read
// UserInfo, a product reads that answer itself (the centre
// carries the same claim there, in the same shape), and
// until now the product compared the answer's ops by hand —
// GrabASpot's staff door, every fifteen minutes, the hot
// road beside sign-in's once per session.
//
// The pins are the #946 pins, judged on the raw value as a
// UserInfo answer carries it — a parsed JSON object, never
// through the kit's own reading:
//
//   - "all" answers true for any product id;
//   - a list answers true only for the ids it names;
//   - an absent field answers false;
//   - the near-miss shapes answer false: "ALL", a list
//     holding only "all", and — the shape a hand-written
//     includes check would pass — the bare product id as a
//     string: only the word "all" is a string standing;
//   - malformed shapes (a number, null, a list with a
//     non-string in it) answer false, even where the raw
//     value names this product.
//
// And one agreement pin through the fake: on the shapes
// both roads mint, the exported helper and the identity's
// hasOps answer alike, so the two roads can never part.
//
// Run with node --test, like the rest of kit/test.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit, opsCovers } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

test("an every-app grant: opsCovers answers true for any product", () => {
  assert.equal(opsCovers("all", "testproduct"), true);
  assert.equal(opsCovers("all", "otherproduct"), true);
  assert.equal(opsCovers("all", "never-heard-of-it"), true);
});

test("named grants: opsCovers answers true for members and false for the rest", () => {
  const ops = ["testproduct", "otherproduct"];
  assert.equal(opsCovers(ops, "testproduct"), true);
  assert.equal(opsCovers(ops, "otherproduct"), true);
  assert.equal(opsCovers(ops, "thirdproduct"), false);
});

test("no grant: an absent field answers false", () => {
  assert.equal(opsCovers(undefined, "testproduct"), false);
  assert.equal(opsCovers({}.ops, "testproduct"), false);
});

test("another product's list alone does not cover this product", () => {
  assert.equal(opsCovers(["otherproduct"], "testproduct"), false);
  assert.equal(opsCovers(["otherproduct"], "otherproduct"), true);
});

test("the bare product id as a string is no standing: only the word all is", () => {
  assert.equal(opsCovers("testproduct", "testproduct"), false);
});

test("the near-miss word: ALL is no standing", () => {
  assert.equal(opsCovers("ALL", "testproduct"), false);
});

test("the near-miss list: a list holding only \"all\" names no product", () => {
  assert.equal(opsCovers(["all"], "testproduct"), false);
});

test("a malformed shape is no standing: a number, and null", () => {
  assert.equal(opsCovers(42, "testproduct"), false);
  assert.equal(opsCovers(null, "testproduct"), false);
});

test("a malformed shape is no standing: a list with a non-string in it", () => {
  // The raw value names this product, but the shape is not
  // one the centre mints, so no standing is read from it —
  // a check over the raw value would have admitted.
  assert.equal(opsCovers(["testproduct", 7], "testproduct"), false);
});

test("a UserInfo-shaped answer is judged as it arrives", () => {
  const answer = JSON.parse('{"sub":"person-9","ops":["testproduct"]}');
  assert.equal(opsCovers(answer.ops, "testproduct"), true);
  assert.equal(opsCovers(answer.ops, "otherproduct"), false);
  const noGrant = JSON.parse('{"sub":"person-9"}');
  assert.equal(opsCovers(noGrant.ops, "testproduct"), false);
});

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/memberspark/callback";

test("the helper and identity.hasOps answer alike on the minted shapes", async () => {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  fake.seedAccount({ sub: "ops-all", name: "All Apps Ops", email: "all@example.test", ops: "all" });
  fake.seedAccount({ sub: "ops-named", name: "Named Ops", email: "named@example.test", ops: ["testproduct", "otherproduct"] });
  const discovery = await (await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"))).json();
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  for (const sub of ["person-1", "ops-all", "ops-named"]) {
    const start = await kit.signIn(new Request(PRODUCT + "/private"));
    const cookie = (start.headers.get("set-cookie") || "").split(";")[0];
    const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=" + sub));
    const done = await kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } }));
    for (const id of ["testproduct", "otherproduct", "thirdproduct"]) {
      assert.equal(opsCovers(done.identity.ops, id), done.identity.hasOps(id), sub + " / " + id);
    }
  }
});
