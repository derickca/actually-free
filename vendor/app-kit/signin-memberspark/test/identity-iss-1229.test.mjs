// #1229: the kit hands the verified iss to the product as a
// field on the identity the callback returns — so a product
// can record which issuer minted the sign-in (FundingSpark
// #224 names it in its callback audit, beside the arrival's
// own iss) instead of decoding the ID token itself. The
// field can only ever name the issuer the kit checked:
//
//   - a completed sign-in's identity carries iss, and it is
//     the verified token's own iss claim — the MemberSpark
//     address in the discovery document the kit was
//     configured from, which the claims check has just
//     judged the token against;
//   - the field is plain data, the way sub, name and email
//     are: it survives the JSON round-trip a product that
//     stores the identity makes (the hasOps helper does
//     not), so the recorded value is the field itself;
//   - a token whose claims name another issuer — minted
//     under the fake's tokenIssuer split (#262), properly
//     signed by the centre's key — is refused at the claims
//     check, and no identity comes back at all: the identity
//     carries nothing from claims the kit did not verify;
//   - a payload rewritten after signing to strip the iss
//     claim, the centre's signature left standing over a
//     payload it never signed, is refused at the signature,
//     and no identity comes back at all.
//
// The fake plays the centre; the kit is configured from
// the fake's discovery document, the way a product is told
// to configure itself (#262).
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
async function rig({ fakeOptions, forge } = {}) {
  const fake = await fakeMemberSpark(fakeOptions);
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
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
  return { fake, kit, discovery };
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

test("the identity carries iss, and it is the verified token's own iss claim", async () => {
  const { fake, kit, discovery } = await rig();
  const done = await roundTrip(fake, kit, "person-1");
  assert.equal(done.identity.iss, decodePayload(done.idToken).iss,
    "the field is read from the token the kit verified, not from the arrival");
  assert.equal(done.identity.iss, discovery.issuer,
    "and it is the MemberSpark address the kit was configured with");
  assert.equal(done.identity.iss, fake.issuer);
});

test("the iss field is plain data: it survives the JSON round-trip a storing product makes", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "person-1");
  const stored = JSON.parse(JSON.stringify(done.identity));
  assert.equal(stored.iss, fake.issuer);
  assert.equal(stored.sub, done.identity.sub);
});

test("a properly signed token whose claims name another issuer hands back no identity", async () => {
  // The fake's tokenIssuer split (#262): the centre's own
  // key signs, but the tokens are minted under another
  // issuer than the answers carry. The claims check refuses
  // before any identity is built, so no iss but the checked
  // one can ever stand on an identity.
  const { fake, kit } = await rig({
    fakeOptions: { tokenIssuer: "https://elsewhere.example.test" },
  });
  await assert.rejects(roundTrip(fake, kit, "person-1"),
    /iss is not the MemberSpark address given/);
});

test("a payload rewritten after signing to strip the iss claim produces no identity", async () => {
  // The real exchange's token, its payload rewritten to
  // carry no iss at all, the centre's signature left
  // standing over a payload it never signed.
  const forge = async (token) => {
    const [header, , signature] = token.split(".");
    const claims = decodePayload(token);
    delete claims.iss;
    return header + "." + encodeJson(claims) + "." + signature;
  };
  const { fake, kit } = await rig({ forge });
  await assert.rejects(roundTrip(fake, kit, "person-1"), /signature/);
});
