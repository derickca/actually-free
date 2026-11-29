// The Ops surface's session (issue #32, moved onto app-kit in
// issue #58). The value is an HMAC-signed record under one
// cookie at Path=/, because the page the session exists for
// stands at /ops, outside the sign-in road's path (the shop's
// #165). The record carries the decision the sign-in made — the
// Ops boolean the kit's hasOps judged — never the raw ops claim:
// a product stores the decision, never the claims. The test
// standing is not stored at all: it is re-judged on every
// request from the TEST_ACCOUNT_SUBS placement, the way the
// centre re-places it.
//
// app-kit's handle() runs the sign-in road and starts the
// session; opsSessionStore below is the store it is handed (the
// kit's store adapter, signin-shared/adapter-contract.js). The
// store keeps the session in the signed cookie itself and
// nowhere else — this site holds no database — so the value it
// writes is the value the road wrote before the move, and every
// session minted before it still reads. A stateless value
// cannot be fetched by id, slid or ended from the server, so the
// contract's server-side cases do not pass (the gap filed as
// app-kit #43); sign-out ends a session by clearing
// its cookie, as it always has.
//
// Lifetimes are the kit's: ninety days for a session (the
// session standard's length, carried by both the record's exp
// and the cookie's Max-Age), and for a shared-device sign-in the
// kit's one hour, with no Max-Age so the cookie ends when the
// browser closes. A test-standing session is cut to fifteen
// minutes (TA-17) by the road's started hook, never extended.

export const SESSION_COOKIE = "af-ops-session";
export const TEST_SESSION_TTL_SECONDS = 15 * 60;

function b64urlEncodeBytes(bytes) {
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlEncodeText(text) {
  return b64urlEncodeBytes(new TextEncoder().encode(text));
}

function b64urlDecodeToBytes(text) {
  const b64 = String(text).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function b64urlDecodeToText(text) {
  return new TextDecoder().decode(b64urlDecodeToBytes(text));
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signValue(secret, payload) {
  const body = b64urlEncodeText(JSON.stringify(payload));
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return body + "." + b64urlEncodeBytes(new Uint8Array(sig));
}

// A value is believed only when its signature checks and its
// own expiry stands in the future. Anything else reads as
// absent, in the open.
async function readSignedValue(secret, value) {
  if (!secret || !value || typeof value !== "string") return null;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = value.slice(0, dot);
  let sig;
  try {
    sig = b64urlDecodeToBytes(value.slice(dot + 1));
  } catch {
    return null;
  }
  let ok;
  try {
    const key = await hmacKey(secret);
    ok = await crypto.subtle.verify("HMAC", key, sig, new TextEncoder().encode(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  let payload;
  try {
    payload = JSON.parse(b64urlDecodeToText(body));
  } catch {
    return null;
  }
  if (!payload || typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now()) {
    return null;
  }
  if (!str(payload.sub) && !str(payload.account_id)) return null;
  return payload;
}

export function clearSessionCookieHeader() {
  return SESSION_COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
}

export function readCookies(request) {
  const header = request.headers.get("cookie") || "";
  const pairs = [];
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    pairs.push([part.slice(0, eq).trim(), part.slice(eq + 1).trim()]);
  }
  return pairs;
}

// The centre places the test accounts' subs as
// TEST_ACCOUNT_SUBS, this product's own placement — account
// subs only, never an address (TA-3). The placed shape is a
// JSON array of subs; a comma-separated list parses the same
// way, as the centre's own parser takes both. A value that
// parses as neither reads as no placement, so a malformed
// placement grants no standing rather than a wrong one. (The
// shop's parser, carried over.)
export function parseTestAccountSubs(value) {
  const raw = String(value || "").trim();
  if (!raw) return new Set();
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(
          parsed.map((part) => String(part || "").trim()).filter(Boolean)
        );
      }
    } catch {
      // Fall through to the comma-separated shape.
    }
  }
  return new Set(
    raw.split(",").map((part) => part.trim()).filter(Boolean)
  );
}

const str = (value) => (typeof value === "string" && value ? value : null);

// The signed payload for a kit session record: the fields the
// road wrote before the move, plus the kit's own record fields
// so a session reads back whole. The ops claim never rides.
function payloadOf(record) {
  const payload = {
    id: record.id,
    account_id: record.account_id,
    sub: str(record.sub),
    email: str(record.email),
    name: str(record.name),
    ...(str(record.initials) ? { initials: record.initials } : {}),
    ...(str(record.initials_combo) ? { initials_combo: record.initials_combo } : {}),
    sid: str(record.sid),
    opsAdmitted: record.opsAdmitted === true,
    exp: record.expires_at,
    method: record.method,
    shared: record.shared === true,
    created_at: record.created_at,
    fresh_at: record.fresh_at ?? null,
  };
  return payload;
}

// The kit record a payload stands for. A payload minted before
// the move carries no method, shared or created_at: it was a
// page sign-in, not shared, and its start is not known.
function recordOf(key, p) {
  return {
    id: str(p.id) || key,
    account_id: str(p.account_id) || p.sub,
    sub: str(p.sub),
    sid: str(p.sid),
    method: str(p.method) || "page",
    shared: p.shared === true,
    created_at: Number.isInteger(p.created_at) ? p.created_at : null,
    last_seen_at: Number.isInteger(p.created_at) ? p.created_at : null,
    expires_at: p.exp,
    fresh_at: Number.isInteger(p.fresh_at) ? p.fresh_at : null,
    acting_token: null,
    ops: null,
    opsAdmitted: p.opsAdmitted === true,
    name: str(p.name),
    email: str(p.email),
    initials: str(p.initials),
    initials_combo: str(p.initials_combo),
  };
}

// The store handle() is handed. Its key is the signed cookie
// value itself; there is nothing server-side to create, slide
// or end.
export function opsSessionStore(secret) {
  return {
    // Every value presented under the cookie's name is tried
    // until one verifies (the shop's #165 shape): a browser may
    // present a stale value ahead of the standing one.
    async readCookie(request) {
      for (const [name, raw] of readCookies(request)) {
        if (name !== SESSION_COOKIE) continue;
        if (await readSignedValue(secret, raw)) return raw;
      }
      return null;
    },
    async cookieLines(record, now) {
      if (!record) return [clearSessionCookieHeader()];
      const value = await signValue(secret, payloadOf(record));
      const base = SESSION_COOKIE + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Lax";
      return [record.shared ? base : base + "; Max-Age=" + Math.max(0, record.expires_at - now)];
    },
    async get(key) {
      const payload = await readSignedValue(secret, key);
      return payload ? recordOf(key, payload) : null;
    },
    async create() {},
    async touch() {},
    async end() { return 0; },
    async endBySid() { return 0; },
    async endBySub() { return 0; },
    async endAllForAccount() { return 0; },
  };
}

// The session a request carries, in the shape the Ops roads
// read, or null.
export async function sessionFromRequest(secret, request) {
  if (!secret) return null;
  const store = opsSessionStore(secret);
  const key = await store.readCookie(request);
  const record = key ? await store.get(key) : null;
  if (!record || !record.sub) return null;
  return {
    sub: record.sub,
    email: record.email,
    name: record.name,
    initials: record.initials,
    initialsCombo: record.initials_combo,
    sid: record.sid,
    opsAdmitted: record.opsAdmitted,
  };
}
