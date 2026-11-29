// MemberSpark#303: on an unknown kid the kit refetches the key
// set once, then fails — it never falls back to keys[0].
//
// The filing's scenario, exercised with a real rotated key: the
// kit's cache holds the set as published BEFORE a rotation, then a
// token arrives signed by the new key. Against the unmodified kit
// that token is checked against the old key and refused ("signature
// does not check") until the cache expires; and a token signed by
// the cached first key but carrying a kid nothing published is
// wrongly accepted, because the kid is never consulted. Both roads
// that verify tokens stand here: the sign-in callback (ID token)
// and the back-channel logout (logout+jwt) — they share the kit's
// one verifySignature.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../memberspark.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";
const ISSUER = "https://issuer303.test";

function b64urlEncode(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const nowSec = () => Math.floor(Date.now() / 1000);

async function makeKey(kid) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = kid;
  jwk.alg = "ES256";
  jwk.use = "sig";
  return { kid, pair, jwk };
}

async function signJwt(key, claims, typ, kidOverride) {
  const header = { alg: "ES256", typ, kid: kidOverride || key.kid };
  const enc = (obj) => b64urlEncode(new TextEncoder().encode(JSON.stringify(obj)));
  const input = enc(header) + "." + enc(claims);
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key.pair.privateKey, new TextEncoder().encode(input));
  return input + "." + b64urlEncode(new Uint8Array(sig));
}

// A rig with its own issuer: the published set, the ID-token
// signing key and the JWKS endpoint's health are the test's to
// turn, and every key-set read is counted.
async function rig() {
  const keyA = await makeKey("key-a");
  const keyB = await makeKey("key-b");
  const keyC = await makeKey("key-c");
  const state = {
    published: [keyA.jwk], // what /.well-known/jwks.json serves
    idSigning: keyA,        // which key the token endpoint signs with
    idNonce: null,          // the nonce the next ID token carries
    jwksReads: 0,
    jwksDown: false,
  };
  const fetchStub = async (url, opts) => {
    const u = String(url);
    if (u.endsWith("/.well-known/jwks.json")) {
      state.jwksReads++;
      if (state.jwksDown) return new Response("down", { status: 500 });
      return new Response(JSON.stringify({ keys: state.published }),
        { headers: { "content-type": "application/json" } });
    }
    if (u.endsWith("/oauth2/token")) {
      const idToken = await signJwt(state.idSigning, {
        iss: ISSUER, aud: "testproduct", sub: "person-1", sid: "session-1",
        email: "person@example.test", name: "Test Person",
        nonce: state.idNonce, auth_time: nowSec(), iat: nowSec(), exp: nowSec() + 300,
      }, "JWT");
      return new Response(JSON.stringify({ id_token: idToken, token_type: "Bearer", expires_in: 300 }),
        { headers: { "content-type": "application/json" } });
    }
    return new Response("not found (rig)", { status: 404 });
  };
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: ISSUER,
    fetch: fetchStub,
  });
  return { kit, state, keyA, keyB, keyC };
}

async function logoutToken(key, kidOverride) {
  return signJwt(key, {
    iss: ISSUER, aud: "testproduct", iat: nowSec(), exp: nowSec() + 120,
    jti: crypto.randomUUID(), sub: "person-1", sid: "session-1",
    events: { "http://schemas.openid.net/event/backchannel-logout": {} },
  }, "logout+jwt", kidOverride);
}

async function sendLogout(kit, token, ended) {
  return kit.backchannelLogout(new Request(PRODUCT + "/auth/memberspark/backchannel-logout", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "logout_token=" + encodeURIComponent(token),
  }), async ({ sub, sid }) => { ended.push([sub, sid]); });
}

// One full sign-in round trip whose ID token the rig signs with
// state.idSigning; returns the identity callback() hands back.
async function roundTrip({ kit, state }) {
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const authorize = new URL(start.headers.get("location"));
  state.idNonce = authorize.searchParams.get("nonce");
  const cookie = (start.headers.get("set-cookie") || "").split(";")[0];
  const back = REDIRECT + "?code=rig-code&state=" +
    encodeURIComponent(authorize.searchParams.get("state")) + "&iss=" + encodeURIComponent(ISSUER);
  return kit.callback(new Request(back, { headers: { cookie } }));
}

test("a rotated key verifies after exactly one refetch (logout road)", async () => {
  const { kit, state, keyA, keyB } = await rig();
  const ended = [];
  // Warm the cache on the pre-rotation set.
  assert.equal((await sendLogout(kit, await logoutToken(keyA), ended)).status, 200);
  assert.equal(ended.length, 1);
  // Rotation: the new key is published beside the old, and tokens
  // arrive signed by it — while the kit's cache still holds {A}.
  state.published = [keyA.jwk, keyB.jwk];
  const before = state.jwksReads;
  const res = await sendLogout(kit, await logoutToken(keyB), ended);
  assert.equal(res.status, 200);
  assert.equal(ended.length, 2);
  assert.equal(state.jwksReads - before, 1, "exactly one refetch");
});

test("a rotated key verifies after exactly one refetch (sign-in callback)", async () => {
  const r = await rig();
  const first = await roundTrip(r);
  assert.equal(first.identity.sub, "person-1");
  // Rotation, as above; the token endpoint now signs with key B.
  r.state.published = [r.keyA.jwk, r.keyB.jwk];
  r.state.idSigning = r.keyB;
  const before = r.state.jwksReads;
  const second = await roundTrip(r);
  assert.equal(second.identity.sub, "person-1");
  assert.equal(r.state.jwksReads - before, 1, "exactly one refetch");
});

test("a token from a genuinely unknown key fails, after exactly one refetch", async () => {
  const { kit, state, keyA, keyC } = await rig();
  const ended = [];
  assert.equal((await sendLogout(kit, await logoutToken(keyA), ended)).status, 200);
  const before = state.jwksReads;
  // Key C signs, but no rotation ever published it.
  const res = await sendLogout(kit, await logoutToken(keyC), ended);
  assert.equal(res.status, 400);
  assert.equal(ended.length, 1, "the session was not ended");
  assert.equal(state.jwksReads - before, 1, "exactly one refetch before failing");
});

test("a token whose kid lies about its signing key is refused", async () => {
  const { kit, state, keyA } = await rig();
  const ended = [];
  assert.equal((await sendLogout(kit, await logoutToken(keyA), ended)).status, 200);
  const before = state.jwksReads;
  // Signed by the cached first key, but its kid names a key that
  // is not published. The keys[0] fallback accepted this token;
  // the kid must be honoured instead.
  const res = await sendLogout(kit, await logoutToken(keyA, "key-b"), ended);
  assert.equal(res.status, 400);
  assert.equal(ended.length, 1, "the session was not ended");
  assert.equal(state.jwksReads - before, 1, "exactly one refetch before failing");
});

test("a failed refetch fails the verification with it — never keys[0]", async () => {
  const { kit, state, keyA } = await rig();
  const ended = [];
  assert.equal((await sendLogout(kit, await logoutToken(keyA), ended)).status, 200);
  const before = state.jwksReads;
  state.jwksDown = true; // the refetch cannot be read at all
  // Same lying-kid token: under a keys[0] fallback surviving a
  // failed refetch, this would check out against the cached key.
  const res = await sendLogout(kit, await logoutToken(keyA, "key-b"), ended);
  assert.equal(res.status, 400);
  assert.equal(ended.length, 1, "the session was not ended");
  assert.equal(state.jwksReads - before, 1, "the one refetch was attempted");
});

test("a known kid costs no refetch", async () => {
  const { kit, state, keyA } = await rig();
  const ended = [];
  assert.equal((await sendLogout(kit, await logoutToken(keyA), ended)).status, 200);
  const before = state.jwksReads;
  assert.equal((await sendLogout(kit, await logoutToken(keyA), ended)).status, 200);
  assert.equal(ended.length, 2);
  assert.equal(state.jwksReads - before, 0);
});

test("concurrent callbacks share the one refetch", async () => {
  const { kit, state, keyA, keyB } = await rig();
  const ended = [];
  assert.equal((await sendLogout(kit, await logoutToken(keyA), ended)).status, 200);
  state.published = [keyA.jwk, keyB.jwk];
  const before = state.jwksReads;
  const tokens = [];
  for (let i = 0; i < 5; i++) tokens.push(await logoutToken(keyB));
  const answers = await Promise.all(tokens.map((t) => sendLogout(kit, t, ended)));
  assert.deepEqual(answers.map((a) => a.status), [200, 200, 200, 200, 200]);
  assert.equal(ended.length, 6);
  assert.equal(state.jwksReads - before, 1, "five unknown-kid arrivals, one refetch");
});
