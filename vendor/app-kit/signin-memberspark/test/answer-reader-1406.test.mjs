// #1406: the invitations road answers 202 with an empty body,
// and the kit's answer reader parsed every non-204 success as
// JSON — so an accepted invitation send threw a SyntaxError
// after the centre had already answered, and the caller could
// not tell whether the invitations went out (GallerySpark
// #1282's probe). The reader now tolerates an empty success
// body: a 2xx with no body reads as a completed call with an
// empty result, never a throw.
//
// Proven here, against planted answers:
//   - a 202 with an empty body (the invitations shape) reads
//     as sent — the call resolves, with an empty result;
//   - the tolerance is the success shape's, not a 202 special
//     case: a 200 with an empty body reads the same way;
//   - a JSON success still parses whole;
//   - a 204 still reads as no-body;
//   - an error status still throws as today, its JSON body
//     and error word riding the thrown error.
//
// Run with node --test, like the rest of kit/test.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../memberspark.js";

const ISSUER = "https://issuer.example.test";

function rig() {
  const calls = [];
  const fetch = async (url, opts = {}) => {
    const path = new URL(url).pathname;
    const method = opts.method || "GET";
    calls.push(method + " " + path);
    if (method === "POST" && path === "/api/v1/organizations/org-1/invitations")
      return new Response(null, { status: 202 });
    if (method === "POST" && path === "/api/v1/organizations/org-1/join-requests")
      return new Response(null, { status: 200 });
    if (method === "POST" && path === "/api/v1/organizations")
      return new Response(JSON.stringify({ id: "org-9", name: "New Org" }),
        { status: 201, headers: { "content-type": "application/json" } });
    if (method === "PUT" && path === "/api/v1/organizations/org-1/members/person-1/paid-up-until")
      return new Response(null, { status: 204 });
    if (method === "GET" && path === "/api/v1/accounts/person-3")
      return new Response(JSON.stringify({ error: "account_suspended" }),
        { status: 403, headers: { "content-type": "application/json" } });
    throw new Error("unplanted call: " + method + " " + path);
  };
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: "https://product.example.test/auth/callback",
    issuer: ISSUER,
    fetch,
  });
  return { kit, calls };
}

test("a 202 with an empty body reads as sent, never a throw (#1406)", async () => {
  const { kit, calls } = rig();
  const out = await kit.members.invite("org-1", ["new@example.test"], "acting-token");
  assert.equal(out, null);
  assert.deepEqual(calls, ["POST /api/v1/organizations/org-1/invitations"]);
});

test("a 200 with an empty body reads the same way — the tolerance is the success shape's", async () => {
  const { kit } = rig();
  const out = await kit.members.joinRequest("org-1", "acting-token");
  assert.equal(out, null);
});

test("a JSON success still parses whole", async () => {
  const { kit } = rig();
  const out = await kit.members.createOrganization("New Org", "1", "acting-token");
  assert.deepEqual(out, { id: "org-9", name: "New Org" });
});

test("a 204 still reads as no-body", async () => {
  const { kit } = rig();
  const out = await kit.members.setPaidUpUntil("org-1", "person-1", "2027-01-01");
  assert.equal(out, null);
});

test("an error status still throws as today, its JSON body riding the error", async () => {
  const { kit } = rig();
  await assert.rejects(kit.members.account("person-3"), (err) => {
    assert.equal(err.status, 403);
    assert.equal(err.code, "account_suspended");
    assert.deepEqual(err.body, { error: "account_suspended" });
    return true;
  });
});
