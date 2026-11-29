// app-kit signin-shared: fresh sign-in (spec 01, "Fresh sign-in: send
// and resume"). This replaces GallerySpark's, GrabASpot's and
// SocietySpark's three versions.
//
//   requireFreshSignIn(session, act, { within, db, secret, now })
//     null when session.fresh_at is inside the window and the act may
//     run. Otherwise the act is held and the answer is
//     { code: "needs_fresh_sign_in", heldActId, cookie }: the app sets the
//     cookie and its sign-in kit asks for the proof.
//   proofIsFresh(auth_time, now, within)
//     a returning proof counts only when its auth_time is inside the window.
//   freshSession(store, session, { id, now })
//     after the proof: a new session with fresh_at = now replaces the old.
//
// The window is 15 minutes, the centre's own. A product may shorten it,
// never lengthen it.

import { holdAct } from "./held-acts.js";

export const FRESH_WITHIN = 15 * 60;
const CLOCK_SKEW = 60;

function windowOf(within) {
  if (!Number.isInteger(within) || within <= 0) throw new Error("fresh sign-in: within must be a positive whole number of seconds");
  if (within > FRESH_WITHIN) throw new Error("fresh sign-in: the window is at most 15 minutes; a product may only shorten it");
  return within;
}

export async function requireFreshSignIn(session, act, { within = FRESH_WITHIN, db, secret, now }) {
  const w = windowOf(within);
  if (session.fresh_at != null && now - session.fresh_at <= w) return null;
  const { id, cookie } = await holdAct(db, { account_id: session.account_id, act, now, secret });
  return { code: "needs_fresh_sign_in", heldActId: id, cookie };
}

export function proofIsFresh(auth_time, now, within = FRESH_WITHIN) {
  const w = windowOf(within);
  if (!Number.isInteger(auth_time)) return false;
  if (auth_time > now + CLOCK_SKEW) return false;
  return now - auth_time <= w;
}

export async function freshSession(store, session, { id, now }) {
  // A shared session's idle window slides as touch() slides it.
  const expires_at = session.shared ? session.expires_at + (now - session.last_seen_at) : session.expires_at;
  const next = { ...session, id, last_seen_at: now, expires_at, fresh_at: now };
  await store.create(next);
  await store.end(session.id);
  return next;
}
