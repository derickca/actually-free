// app-kit #8: judging the token the FedCM road hands back, moved in from
// GrabASpot (src/memberspark-fedcm.js, #954, MemberSpark#910) so any app
// can turn the road on. The browser's assertion at the centre mints an ID
// token in the centre's own shape (ten minutes, the ask's nonce echoed),
// and it is judged as the callback judges an ID token: the signature
// against the published key set, iss the MemberSpark address the kit is
// set for, aud this product's client id, the nonce the one the product
// sent, exp ten minutes after iat. The key set is kept an hour at most,
// with one fresh read for a kid the kept set does not know, throttled to
// one re-read per thirty seconds, so a rotation costs one read and a
// forged kid costs no fetch at all. Each judge keeps its own key set.

const JWKS_TTL_MS = 60 * 60_000;
const LOOK_AGAIN_MS = 30_000;
const TOKEN_LIFE_S = 600; // the centre mints exp ten minutes after iat, and no other lifetime is its shape
const LEEWAY_S = 60;

const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const decode = (part) => JSON.parse(new TextDecoder().decode(unb64(part)));

export function fedcmJudge({ issuer, audience, fetchImpl }) {
  let kept = { keys: [], at: -Infinity };

  async function readKeySet(now) {
    const res = await fetchImpl(`${issuer}/.well-known/jwks.json`);
    if (!res.ok) throw new Error("key set read failed: " + res.status);
    const fresh = await res.json();
    kept = { keys: fresh.keys ?? [], at: now };
    return kept.keys;
  }

  async function keyFor(kid, now) {
    let keys = now - kept.at < JWKS_TTL_MS ? kept.keys : await readKeySet(now);
    let jwk = keys.find((k) => k.kid === kid);
    if (!jwk && now - kept.at > LOOK_AGAIN_MS) {
      keys = await readKeySet(now);
      jwk = keys.find((k) => k.kid === kid);
    }
    if (!jwk) {
      if (!keys.length) throw new Error("no signing key published");
      throw new Error("no signing key published for kid: " + kid);
    }
    return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  }

  // The token's claims, judged whole; anything else throws.
  return async function judge(token, { nonce, now }) {
    const parts = String(token ?? "").split(".");
    if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) throw new Error("not a compact JWS");
    let header;
    let claims;
    try {
      header = decode(parts[0]);
      claims = decode(parts[1]);
    } catch {
      throw new Error("not a compact JWS");
    }
    if (header?.alg !== "ES256") throw new Error(`refused algorithm: ${String(header?.alg)}`);
    if (header?.typ !== "JWT") throw new Error(`refused typ: ${String(header?.typ)}`);
    if (typeof header?.kid !== "string" || header.kid === "") throw new Error("no signing key named");
    const key = await keyFor(header.kid, now);
    const signature = unb64(parts[2]);
    const ok = signature.length === 64 && (await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`)));
    if (!ok) throw new Error("signature does not check");
    if (claims.iss !== issuer) throw new Error("iss is not the MemberSpark address given");
    if (claims.aud !== audience) throw new Error("aud is not this product");
    const nowSec = Math.floor(now / 1000);
    if (typeof claims.exp !== "number" || claims.exp <= nowSec) throw new Error("token is past exp");
    if (typeof claims.iat !== "number" || claims.iat > nowSec + LEEWAY_S || claims.exp - claims.iat > TOKEN_LIFE_S) throw new Error("the token's lifetime is not the FedCM ten minutes");
    if (typeof nonce !== "string" || nonce === "" || claims.nonce !== nonce) throw new Error("nonce does not match");
    if (typeof claims.sub !== "string" || claims.sub === "") throw new Error("the token names no account");
    if (typeof claims.sid !== "string" || claims.sid === "") throw new Error("the token names no MemberSpark session");
    return claims;
  };
}
