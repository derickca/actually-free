// #914: the kit surfaces the ops claim from the ID token it
// has verified, as a field on the identity the callback
// returns — so a product reads the person's Ops standing
// from the kit instead of decoding the token itself. The
// field can only ever name what the checked signature
// covered:
//
//   - a person whose grant covers every app reads "all";
//   - a person with named grants reads the list of product
//     ids the grant covers;
//   - a person with no grant reads no field — the centre
//     mints no claim, and the kit invents none;
//   - a forged claim produces no field: a payload carrying
//     an ops claim the centre's signature does not cover —
//     the claim written into a real token's payload after
//     signing, or a whole token signed under another key —
//     is refused at the verification, and no identity comes
//     back at all.
//
// The fake plays the centre: seedAccount's ops is the grant
// the fake's tokens carry, in the service's own shape
// (#812).
//
// Run with node --test, like the rest of kit/test.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

function b64urlEncode(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(text) {
  const s = String(text).replace(/-/g, "+").replace(/_/g, "/");
  const padded = s + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const decodePayload = (token) =>
  JSON.parse(new TextDecoder().decode(b64urlDecode(token.split(".")[1])));
const encodeJson = (obj) => b64urlEncode(new TextEncoder().encode(JSON.stringify(obj)));

// forge, when given, rewrites the id_token in the exchange's
// answer before the kit sees it — the attacker's hand on the
// one road the claim travels.
async function rig({ forge } = {}) {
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
    fetch: async (url, opts) => {
      const res = await fake.fetch(new Request(url, opts));
      if (!forge || !String(url).endsWith("/oauth2/token")) return res;
      const body = await res.json();
      body.id_token = await forge(body.id_token);
      return new Response(JSON.stringify(body),
        { status: res.status, headers: { "content-type": "application/json" } });
    },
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

test("an every-app grant surfaces as ops \"all\" on the identity", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-all");
  assert.equal(done.identity.ops, "all");
});

test("named grants surface as the list of product ids", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "ops-named");
  assert.deepEqual(done.identity.ops, ["testproduct", "otherproduct"]);
});

test("no grant, no field: the identity carries no ops", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "person-1");
  assert.equal(done.identity.ops, undefined);
  // And the token itself carried no claim to surface.
  assert.equal(decodePayload(done.idToken).ops, undefined);
});

test("a claim written into the payload after signing produces no identity", async () => {
  // The real exchange's token, its payload rewritten to
  // grant every app, the centre's signature left standing
  // over a payload it never signed.
  const forge = async (token) => {
    const [header, , signature] = token.split(".");
    const claims = decodePayload(token);
    claims.ops = "all";
    return header + "." + encodeJson(claims) + "." + signature;
  };
  const { fake, kit } = await rig({ forge });
  await assert.rejects(roundTrip(fake, kit, "person-1"), /signature/);
});

test("a token signed under another key produces no identity", async () => {
  // A complete token — ops claim and all — signed by a key
  // the centre never published, wearing the centre's kid.
  const forge = async (token) => {
    const claims = decodePayload(token);
    claims.ops = "all";
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const header = { alg: "ES256", typ: "JWT", kid: "fake-key-1" };
    const input = encodeJson(header) + "." + encodeJson(claims);
    const sig = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, keyPair.privateKey,
      new TextEncoder().encode(input));
    return input + "." + b64urlEncode(new Uint8Array(sig));
  };
  const { fake, kit } = await rig({ forge });
  await assert.rejects(roundTrip(fake, kit, "person-1"), /signature/);
});
