// #418: a callback arrival whose iss is missing or is not
// MemberSpark's is an issuer refusal — the arrival is not a
// sign-in return at all (a bare or mistyped callback address, a
// probe). The kit's callback refuses it before any flow is
// looked for, and the refusal used to be indistinguishable from
// a genuine failure: the product's catch served the shared
// problem page, whose apology ("Something went wrong on our
// side, not yours") tells the wrong story — nothing went wrong.
// The refusal now carries its own mark (err.unknownIssuer,
// beside #370's err.noFlow), and the kit carries a second shared
// page for it: signInNotReturnPage says the arrival is not a
// sign-in return, with the ruled pattern's one action. Every
// other refusal keeps the standing page, word for word.
// Run: node --test kit/test/issuer-refusal-418.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  createMemberSparkKit, signInProblemPage, signInNotReturnPage,
} from "../memberspark.js";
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

const callbackUrl = (params) => REDIRECT + "?" + new URLSearchParams(params);

test("an iss-less callback is refused as an issuer refusal, marked and not a no-flow", async () => {
  const { kit } = await rig();
  await assert.rejects(
    kit.callback(new Request(callbackUrl({ state: "s1", code: "c1" }))),
    (err) => {
      assert.match(err.message, /iss is not MemberSpark's/);
      assert.equal(err.unknownIssuer, true, "the refusal carries the issuer mark");
      assert.equal(err.noFlow, undefined, "an issuer refusal is not a no-flow moment");
      return true;
    });
});

test("an unknown-iss callback is refused the same way, before any flow is read", async () => {
  const { kit } = await rig();
  const flow = { state: "s1", nonce: "n1", verifier: "v1", path: "/boards" };
  const cookie = "__Host-ms_state=" + Buffer.from(JSON.stringify(flow)).toString("base64url");
  await assert.rejects(
    kit.callback(new Request(
      callbackUrl({ iss: "https://elsewhere.example.test", state: "s1", code: "c1" }),
      { headers: { cookie } })),
    (err) => {
      assert.match(err.message, /iss is not MemberSpark's/);
      assert.equal(err.unknownIssuer, true);
      assert.equal(err.noFlow, undefined);
      return true;
    });
});

test("route() passes the marked refusal on to the product's catch — no 303, no page of its own", async () => {
  const { kit } = await rig();
  await assert.rejects(
    kit.route(new Request(callbackUrl({ state: "s1", code: "c1" }))),
    (err) => {
      assert.equal(err.unknownIssuer, true);
      return true;
    });
});

test("the not-a-return page says what the arrival is, with no apology and the one ruled action", () => {
  const page = signInNotReturnPage({ productName: "TestProduct", homeUrl: PRODUCT + "/" });
  assert.match(page, /This is not a sign-in return/);
  assert.match(page, /nothing has gone wrong/);
  assert.doesNotMatch(page, /Something went wrong on our side/);
  assert.doesNotMatch(page, /looking into/);
  assert.doesNotMatch(page, /Try again|Reference:/);
  // Exactly one action, the product's name alone, to its home.
  assert.match(page, /<a href="https:\/\/product\.example\.test\/">TestProduct<\/a>/);
  assert.equal((page.match(/<a /g) || []).length, 1, "the page carries exactly one action");
});

test("a failure with a flow standing keeps the standing refusal and the standing page, word for word", async () => {
  const { fake, kit } = await rig();
  const flow = { state: "s1", nonce: "n1", verifier: "v1", path: "/boards" };
  const cookie = "__Host-ms_state=" + Buffer.from(JSON.stringify(flow)).toString("base64url");
  await assert.rejects(
    kit.callback(new Request(
      callbackUrl({ iss: fake.issuer, state: "s1", error: "server_error" }),
      { headers: { cookie } })),
    (err) => {
      assert.match(err.message, /sign-in was refused: server_error/);
      assert.equal(err.unknownIssuer, undefined, "a failure with a flow standing is not an issuer refusal");
      assert.equal(err.noFlow, undefined);
      return true;
    });
  const page = signInProblemPage({ productName: "TestProduct", homeUrl: PRODUCT + "/" });
  assert.equal(page,
    "<!doctype html><title>We couldn't sign you in</title>" +
    "<h1>We couldn't sign you in</h1>" +
    "<p>Something went wrong on our side, not yours. We're looking into the problem for you.</p>" +
    '<p><a href="https://product.example.test/">TestProduct</a></p>');
});
