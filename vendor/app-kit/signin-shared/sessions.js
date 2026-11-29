// app-kit signin-shared: the session record and its lengths (spec 01,
// "Sessions" and "Shared device"). Plain Web-standard JavaScript, so it
// loads on Cloudflare Workers and on Node alike. Times are Unix seconds.
//
// One record shape for every app:
//   id, account_id, sub, sid, method, shared,
//   created_at, last_seen_at, expires_at, fresh_at, acting_token, ops
// sub and sid are the centre's, and null for signin-local.
//
// The lengths sit here and nowhere else. A product may shorten them with
// sessionLengths(), never lengthen them.
//   shared:     a browser-session cookie with no persistence; the session
//               ends after sharedIdle seconds without use.
//   not shared: notShared seconds from sign-in, with a cookie that lasts
//               as long.

export const SESSION_LENGTHS = Object.freeze({ sharedIdle: 60 * 60, notShared: 90 * 24 * 60 * 60 });

export const METHODS = Object.freeze(["popup", "page", "silent", "email_link", "passkey"]);

export function sessionLengths(overrides = {}) {
  const out = { ...SESSION_LENGTHS };
  for (const [key, value] of Object.entries(overrides)) {
    if (!(key in SESSION_LENGTHS)) throw new Error(`session length: unknown length "${key}"`);
    if (!Number.isInteger(value) || value <= 0) throw new Error(`session length: ${key} must be a positive whole number of seconds`);
    if (value > SESSION_LENGTHS[key]) {
      throw new Error(`session length: ${key} ${value}s is longer than ${SESSION_LENGTHS[key]}s; a product may only shorten it`);
    }
    out[key] = value;
  }
  return out;
}

// Shared wins: if any source says shared, the session is shared.
// token: the centre token's shared_device answer, or the local start
// page's. product: true when the product knows its device is public.
export function isShared({ token = false, product = false } = {}) {
  return token === true || product === true;
}

export function newSession({ id, account_id, sub = null, sid = null, method, shared, now, lengths = SESSION_LENGTHS, acting_token = null, ops = null }) {
  if (typeof id !== "string" || !id) throw new Error("session: id is required");
  if (typeof account_id !== "string" || !account_id) throw new Error("session: account_id is required");
  if (!METHODS.includes(method)) throw new Error(`session: method must be one of ${METHODS.join(", ")}`);
  if (typeof shared !== "boolean") throw new Error("session: shared must be true or false");
  if (!Number.isInteger(now)) throw new Error("session: now must be Unix seconds");
  return {
    id, account_id, sub, sid, method, shared,
    created_at: now,
    last_seen_at: now,
    expires_at: now + (shared ? lengths.sharedIdle : lengths.notShared),
    fresh_at: now,
    acting_token,
    ops,
  };
}

export function isLive(record, now) {
  return !!record && now < record.expires_at;
}

// The Set-Cookie value for a session. A shared session never gets
// Max-Age or Expires, so the browser forgets it when it closes
// (SocietySpark #118).
export function sessionCookie(name, record, now) {
  const base = `${name}=${record.id}; Path=/; HttpOnly; Secure; SameSite=Lax`;
  if (record.shared) return base;
  return `${base}; Max-Age=${Math.max(0, record.expires_at - now)}`;
}
