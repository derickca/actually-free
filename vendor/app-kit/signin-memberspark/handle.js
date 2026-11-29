// app-kit #8: handle(), signin-memberspark's one entry point (spec 01,
// "signin-memberspark"). It owns every road the kit's apps wrote around
// the kit, with no framework, exactly as route() does:
//
//   const answer = await handle(request, env, ctx, hooks, options);
//   if (answer) return answer;   // null: not the kit's road
//
// Workers call it first in fetch; Pages Functions in _middleware.js.
//
// options:
//   kit          createMemberSparkKit(...), made once by the app
//   db           D1 holding signin-shared's migrations (app_kit_sessions,
//                held_acts, pending_arrivals, account_links); env.DB if unset
//   store        the session store (app-kit #31), for an app whose sessions
//                live in its own table: it must pass adapter-contract.js,
//                and it reads and writes its own cookie. d1SessionStore(db)
//                unless set
//   secret       the app's secret for sealing cookies (16+ characters)
//   signInPage   the product's own sign-in address, e.g. "/sign-in" (app-kit
//                #99): a GET there starts the sign-in road at once, its
//                returnTo kept, so the product needs no button page
//   roads        switches: { signIn, popup, silent, initiateLogin, callback,
//                signOut, backchannelLogout, events, completionScript, arrivalScript }
//                are on unless set
//                false; { fedcm, recover } are off unless set true
//   publicDevice true when the product knows its device is public
//   lengths      sessionLengths(...), to shorten a session
//   within       the fresh sign-in window, 15 minutes at most
//   cookieName   the D1 store's session cookie, "app_session"
//   now          () => milliseconds, for tests
//
// hooks (the product's own screens and data):
//   account(identity)        the product's account id for a centre person, or null
//   firstVisit(arrival, req) its joining screen; arrival is { id, identity,
//                            returnTo, expires_at }. The joining screen ends
//                            with finishFirstVisit(request, account_id, hooks, options)
//   findLocal(email)         the ids of local accounts whose own verified email
//                            is this one, when the app moved from signin-local:
//                            turns on linkLocalAccount before firstVisit
//   erase(account_id)        deletes the product's own data for a deleted account
//   resume(act, session, req) runs a held act once its fresh proof is back
//   started(record, identity, grant) as a session starts, before it is
//                            stored (app-kit #31). grant is what the centre
//                            granted ({ access_token, token_type, expires_in,
//                            scope }), or null for FedCM. Returns { columns,
//                            setCookie }: columns are kept on the record (the
//                            app's own fields; expires_at may only move
//                            earlier, no other kit field may change), and
//                            setCookie lines go out after the session cookie
//   refused(refusal, req)    the refusal log (app-kit #35): told of every
//                            refusal before it goes out, on the callback,
//                            firstVisit and FedCM roads alike; refusal is
//                            { road, code, reason }. A hook that throws
//                            changes no answer
//   pages                    its words: { refusals: one { title, body } per
//                            code, productName }
//   eventHandlers            the kit's events() handlers, as route() takes them
//
// Also exported: currentSession, requireFresh, finishFirstVisit,
// linkLocalAccount, APP_ROUTES, and (app-kit #38) fedcmNonce(request,
// options, env), seal(secret, purpose, value), unseal(secret, purpose, sealed).

import {
  ROUTES, routeName, signInNotReturnPage, WORDS,
  POPUP_COMPLETE_TYPE, POPUP_FAILED_TYPE, POPUP_CANCELLED_TYPE, SILENT_REQUIRED_TYPE, SILENT_UNKNOWN_TYPE,
} from "./memberspark.js";
import { fedcmJudge } from "./fedcm.js";
import { arrivalScriptResponse } from "./arrival.js";
import { newSession, isShared, isLive, SESSION_LENGTHS } from "../signin-shared/sessions.js";
import { d1SessionStore } from "../signin-shared/d1-sessions.js";
import { refusalPages } from "../signin-shared/refusals.js";
import { claimHeldAct, HELD_ACT_COOKIE } from "../signin-shared/held-acts.js";
import { requireFreshSignIn, proofIsFresh, FRESH_WITHIN } from "../signin-shared/fresh.js";
import { completionPage, completionScriptResponse } from "../signin-shared/guards.js";
import { htmlResponse, readCookie, safeReturnPath } from "../signin-shared/html.js";

export const APP_ROUTES = Object.freeze({
  ...ROUTES, signOut: "/auth/memberspark/sign-out", fedcm: "/auth/memberspark/fedcm",
  completionScript: "/auth/memberspark/complete.js",
  // #93: the page-side arrival check (arrival.js), FedCM first and the frame second
  arrivalScript: "/auth/memberspark/arrival.js",
});
export const ARRIVAL_SECONDS = 15 * 60;
const ARRIVAL_COOKIE = "app_ms_arrival";
const RETRY_COOKIE = "app_ms_retry"; // #690: this callback has already been restarted once
const RETRY_SECONDS = 10 * 60;
const FEDCM_COOKIE = "app_ms_fedcm";
const FEDCM_SECONDS = 10 * 60;
const ROADS_ON = { signIn: true, popup: true, silent: true, initiateLogin: true, callback: true, signOut: true, backchannelLogout: true, events: true, completionScript: true, arrivalScript: true, fedcm: false, recover: false };
const judges = new WeakMap();
const STORE_CALLS = ["create", "get", "touch", "end", "endBySid", "endBySub", "endAllForAccount", "readCookie", "cookieLines"];

function settings(options = {}, env = {}) {
  const { kit, secret } = options;
  const db = options.db ?? env.DB;
  if (!kit) throw new Error("handle: options.kit is required (createMemberSparkKit)");
  if (!db) throw new Error("handle: options.db (or env.DB) is required");
  if (typeof secret !== "string" || secret.length < 16) throw new Error("handle: options.secret must be at least 16 characters");
  for (const key of Object.keys(options.roads || {})) if (!(key in ROADS_ON)) throw new Error(`handle: unknown road "${key}"`);
  const store = options.store ?? d1SessionStore(db, { cookieName: options.cookieName ?? "app_session" });
  for (const call of STORE_CALLS) if (typeof store[call] !== "function") throw new Error(`handle: options.store has no ${call}() (see adapter-contract.js)`);
  const ms = (options.now ?? Date.now)();
  return {
    kit, db, secret, store,
    roads: { ...ROADS_ON, ...(options.roads || {}) },
    publicDevice: options.publicDevice === true,
    lengths: options.lengths ?? SESSION_LENGTHS,
    within: options.within ?? FRESH_WITHIN,
    ms, now: Math.floor(ms / 1000),
  };
}

function roadOf(pathname) {
  if (pathname === APP_ROUTES.signOut) return "signOut";
  if (pathname === APP_ROUTES.fedcm) return "fedcm";
  if (pathname === APP_ROUTES.completionScript) return "completionScript";
  if (pathname === APP_ROUTES.arrivalScript) return "arrivalScript";
  return routeName(pathname);
}

const clear = (name, path = "/") => `${name}=; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

function withCookies(response, lines) {
  const headers = new Headers(response.headers);
  for (const line of lines) headers.append("set-cookie", line);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function seeOther(location, lines = []) {
  return withCookies(new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } }), lines);
}

function json(body, lines = []) {
  return withCookies(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } }), lines);
}

// app-kit #35: every refusal handle() gives, on any road, is told to
// hooks.refused({ road, code, reason }, request) first, so an operator can
// see why a person was turned away. A log that fails changes no answer.
async function told(hooks, refusal, request) {
  if (!hooks.refused) return;
  try { await hooks.refused(refusal, request); } catch { /* the answer stands */ }
}

async function refuse(hooks, code, lines, { road, reason, request }) {
  await told(hooks, { road, code, reason }, request);
  return withCookies(refusalPages(hooks.pages?.refusals)(code), lines);
}

// A page that tells an opener or a parent frame its word (#30): no
// inline script, so it works under script-src 'self'. The word rides in
// data- attributes and the script is served at APP_ROUTES.completionScript.
function wordPage(type, returnTo, to, lines = []) {
  return withCookies(completionPage({ type, returnTo, to, title: WORDS.signInOrJoin, scriptSrc: APP_ROUTES.completionScript }), lines);
}

// The kit's pop-up and silent answers, rebuilt as that page with the
// kit's cookies kept (the cleared flow, the completion marker). A
// full-page answer is a redirect and goes back untouched.
function answerPage(done) {
  const lines = done.redirect.headers.getSetCookie();
  if (done.mode === "silent") {
    const type = done.identity ? POPUP_COMPLETE_TYPE : done.noAnswer ? SILENT_UNKNOWN_TYPE : done.failed ? POPUP_FAILED_TYPE : SILENT_REQUIRED_TYPE;
    return wordPage(type, done.returnTo, "parent", lines);
  }
  if (done.mode === "popup") {
    const type = done.identity ? POPUP_COMPLETE_TYPE : done.cancelled ? POPUP_CANCELLED_TYPE : POPUP_FAILED_TYPE;
    return wordPage(type, done.returnTo, "opener", lines);
  }
  return done.redirect;
}

// The silent check's no-answer (#887): the frame tells its parent the
// failed word, which the page-side checker hears as no answer.
function silentFailed(lines = []) {
  return wordPage(POPUP_FAILED_TYPE, "/", "parent", lines);
}

// ---- sealed cookie values (HMAC-SHA256 with the app's secret) ----
function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(text) {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}
async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
// Exported (app-kit #38): an app seals and reads its own notes the same
// way, and never copies the HMAC over purpose:body.
export async function seal(secret, purpose, value) {
  const body = b64url(new TextEncoder().encode(value));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(purpose + ":" + body));
  return `${body}.${b64url(sig)}`;
}
export async function unseal(secret, purpose, sealed) {
  if (!sealed) return null;
  const dot = sealed.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = sealed.slice(0, dot);
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sealed.slice(dot + 1)), new TextEncoder().encode(purpose + ":" + body));
    return ok ? new TextDecoder().decode(fromB64url(body)) : null;
  } catch {
    return null;
  }
}

// The nonce of the FedCM note this browser holds, while it stands; null
// for a missing, forged or spent-out note. Reading it does not spend it.
async function noteNonce(request, o) {
  let note = null;
  try { note = JSON.parse(await unseal(o.secret, "fedcm", readCookie(request, FEDCM_COOKIE))); } catch { note = null; }
  return note?.nonce && note.exp > o.now ? note.nonce : null;
}

// app-kit #38: an app's own road reads the kit's FedCM note through this.
export async function fedcmNonce(request, options, env) {
  return noteNonce(request, settings(options, env));
}

// ---- sessions ----
export async function currentSession(request, options, env) {
  const o = settings(options, env);
  const id = await o.store.readCookie(request);
  if (!id) return null;
  const record = await o.store.get(id);
  if (!isLive(record, o.now)) return null;
  await o.store.touch(id, o.now);
  return record;
}

// The app's own columns from hooks.started, kept on the record. A kit
// field may keep its value, and expires_at may move earlier (a session
// may be shortened, never lengthened); nothing else of the kit's changes.
function withColumns(record, columns) {
  for (const [key, value] of Object.entries(columns || {})) {
    if (!(key in record) || value === record[key]) continue;
    if (key === "expires_at" && Number.isInteger(value) && value < record.expires_at) continue;
    throw new Error(key === "expires_at" ? "hooks.started may shorten a session, never lengthen it" : `hooks.started may not change the session's ${key}`);
  }
  return { ...record, ...columns };
}

// The session cookie comes from the store, and the app's own cookies
// from hooks.started go out after it.
async function startSession(request, o, identity, account_id, method, hooks = {}, grant = null) {
  const was = await o.store.readCookie(request);
  if (was) await o.store.end(was);
  let record = newSession({
    id: crypto.randomUUID(), account_id, sub: identity.sub, sid: identity.sid ?? null, method,
    shared: isShared({ token: identity.shared_device, product: o.publicDevice }),
    now: o.now, lengths: o.lengths, ops: identity.ops ?? null,
  });
  // Fresh only as far as the centre's proof is: an ordinary sign-in on a
  // standing centre session of an hour ago is not a fresh proof.
  record.fresh_at = proofIsFresh(identity.auth_time, o.now, o.within) ? identity.auth_time : null;
  let own = [];
  if (hooks.started) {
    const { columns, setCookie } = (await hooks.started({ ...record }, identity, grant)) || {};
    record = withColumns(record, columns);
    own = setCookie || [];
  }
  await o.store.create(record);
  return { record, cookies: [...(await o.store.cookieLines(record, o.now)), ...own] };
}

// app-kit #36: a person is named by sub; no sub names no one.
const hasSub = (identity) => typeof identity?.sub === "string" && identity.sub !== "";

async function accountFor(identity, hooks, o) {
  if (!hasSub(identity)) return null;
  const link = await o.db.prepare("SELECT local_id FROM account_links WHERE sub = ?").bind(identity.sub).first();
  if (link) return link.local_id;
  return hooks.account ? (await hooks.account(identity)) ?? null : null;
}

// The link before firstVisit (spec 01, "Moving to MemberSpark later").
// Only a verified centre email looks for a local account, and only one
// match links. { linked: local_id } | { none: true } | { refused: why }.
export async function linkLocalAccount(db, identity, { findLocal, now }) {
  if (identity.email_verified !== true) return { refused: "unverified" };
  const found = [...new Set(await findLocal(identity.email))];
  if (found.length === 0) return { none: true };
  if (found.length > 1) return { refused: "several" };
  const r = await db.prepare("INSERT INTO account_links (local_id, sub, linked_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(found[0], identity.sub, now).run();
  if (r.meta.changes !== 1) return { refused: "taken" };
  return { linked: found[0] };
}

// ---- fresh sign-in ----
// null: the act may run. Otherwise a 303 the app returns: the act is
// held and the person is sent to sign in again with max_age=0.
export async function requireFresh(request, act, options, env) {
  const o = settings(options, env);
  const session = await currentSession(request, options, env);
  const back = new URL(request.url);
  const returnTo = encodeURIComponent(safeReturnPath(back.pathname + back.search));
  if (!session) return seeOther(`${APP_ROUTES.signIn}?returnTo=${returnTo}`);
  const ask = await requireFreshSignIn(session, act, { within: o.within, db: o.db, secret: o.secret, now: o.now });
  if (!ask) return null;
  return seeOther(`${APP_ROUTES.signIn}?fresh=1&returnTo=${returnTo}`, [ask.cookie]);
}

// ---- first visit ----
// The grant waits beside the identity (#31), so hooks.started has it when
// the joining screen finishes.
async function holdArrival(o, identity, returnTo, method, grant) {
  const id = crypto.randomUUID();
  const kept = { ...identity };
  delete kept.hasOps;
  await o.db.prepare("INSERT INTO pending_arrivals (id, identity, return_to, method, created_at, expires_at, claimed_at, grant_json) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)")
    .bind(id, JSON.stringify(kept), returnTo, method, o.now, o.now + ARRIVAL_SECONDS, grant ? JSON.stringify(grant) : null).run();
  const cookie = `${ARRIVAL_COOKIE}=${await seal(o.secret, "arrival", id)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ARRIVAL_SECONDS}`;
  return { arrival: { id, identity: kept, returnTo, expires_at: o.now + ARRIVAL_SECONDS }, cookie };
}

// The product's joining screen made account_id for the pending arrival:
// the session starts and the person goes on. At most once.
export async function finishFirstVisit(request, account_id, hooks, options, env) {
  const o = settings(options, env);
  const id = await unseal(o.secret, "arrival", readCookie(request, ARRIVAL_COOKIE));
  const row = id && await o.db.prepare(
    "UPDATE pending_arrivals SET claimed_at = ? WHERE id = ? AND claimed_at IS NULL AND expires_at > ? RETURNING identity, return_to, method, grant_json",
  ).bind(o.now, id, o.now).first();
  if (!row) return refuse(hooks, "expired", [clear(ARRIVAL_COOKIE)], { road: "firstVisit", reason: "no pending arrival stands, or it was spent or ran out", request });
  const grant = row.grant_json ? JSON.parse(row.grant_json) : null;
  const { cookies } = await startSession(request, o, JSON.parse(row.identity), account_id, row.method, hooks, grant);
  return seeOther(safeReturnPath(row.return_to), [...cookies, clear(ARRIVAL_COOKIE)]);
}

// ---- the roads ----
// Callback recovery (#690): a callback that cannot finish is not the
// person's fault. Signed in here already: on to the start. Otherwise one
// automatic restart; a second failure in a row is the failed page. Both
// carry on to the page the journey began on, when its flow named one (#34).
async function recover(request, hooks, o, options, env, returnTo, why) {
  const to = returnTo ? safeReturnPath(returnTo) : "/";
  if (await currentSession(request, options, env)) return seeOther(to);
  if (readCookie(request, RETRY_COOKIE)) return refuse(hooks, "failed", [clear(RETRY_COOKIE, "/auth/memberspark")], { road: "callback", reason: "the callback failed again after its one restart: " + why, request });
  const restart = APP_ROUTES.signIn + "?again=1" + (to === "/" ? "" : "&returnTo=" + encodeURIComponent(to));
  return seeOther(restart, [`${RETRY_COOKIE}=1; Path=/auth/memberspark; HttpOnly; Secure; SameSite=Lax; Max-Age=${RETRY_SECONDS}`]);
}

async function callbackRoad(request, hooks, o, options, env) {
  let done;
  try {
    done = await o.kit.callback(request);
  } catch (err) {
    // A silent frame's parent listens for a word, so a silent answer is
    // the failed word first, even from an unknown issuer (#37).
    if (err?.mode === "silent") return silentFailed();
    // #97: a hidden frame whose flow cookie the browser withheld (the
    // centre's prompt=none answer reaches the callback by a cross-site
    // hop) learned nothing; its parent hears the failed word at once,
    // never a sign-in restart inside the frame.
    if (request.headers.get("sec-fetch-dest") === "iframe") return silentFailed();
    if (err?.unknownIssuer) {
      return htmlResponse(signInNotReturnPage({ productName: hooks.pages?.productName ?? "Home", homeUrl: "/" }), 400);
    }
    if (o.roads.recover) return recover(request, hooks, o, options, env, err?.returnTo, String(err?.message || err));
    if (err?.noFlow) return seeOther(APP_ROUTES.signIn + "?again=1");
    return refuse(hooks, "failed", [], { road: "callback", reason: String(err?.message || err), request });
  }
  // The word outcomes (a decline, a popup failure, the silent verdicts)
  // carry no identity: the kit's own word, as a page with no inline script.
  if (!done.identity) return answerPage(done);
  const flowLines = done.redirect.headers.getSetCookie();
  const extra = o.roads.recover && readCookie(request, RETRY_COOKIE) ? [clear(RETRY_COOKIE, "/auth/memberspark")] : [];
  const identity = done.identity;
  if (!hasSub(identity)) return refuse(hooks, "failed", flowLines, { road: "callback", reason: "the identity is incomplete: it carries no sub", request });
  if (done.fresh && !proofIsFresh(identity.auth_time, o.now, o.within)) return refuse(hooks, "needs_fresh_sign_in", flowLines, { road: "callback", reason: "a fresh sign-in was asked for, and the proof is older than the window", request });
  const method = done.mode === "popup" ? "popup" : done.mode === "silent" ? "silent" : "page";
  let account_id = await accountFor(identity, hooks, o);
  // A background check signs in a person already known, and nothing more.
  if (!account_id && method === "silent") return silentFailed(flowLines);
  if (!account_id && hooks.findLocal) {
    const linked = await linkLocalAccount(o.db, identity, { findLocal: hooks.findLocal, now: o.now });
    if (linked.refused) return refuse(hooks, "not_allowed", flowLines, { road: "callback", reason: "linking a local account was refused: " + linked.refused, request });
    if (linked.linked) account_id = linked.linked;
  }
  if (!account_id) {
    if (!hooks.firstVisit) return refuse(hooks, "not_allowed", flowLines, { road: "callback", reason: "a person this product does not know, and it has no firstVisit hook", request });
    const { arrival, cookie } = await holdArrival(o, identity, safeReturnPath(done.returnTo), method, done.grant ?? null);
    return withCookies(await hooks.firstVisit(arrival, request), [...flowLines, cookie, ...extra]);
  }
  const { record, cookies } = await startSession(request, o, identity, account_id, method, hooks, done.grant ?? null);
  if (done.fresh) {
    const act = await claimHeldAct(o.db, request, { account_id, now: o.now, secret: o.secret });
    const lines = [...cookies, clear(HELD_ACT_COOKIE), ...extra];
    if (act && hooks.resume) return withCookies(await hooks.resume(act, record, request), [...flowLines, ...lines]);
    return withCookies(answerPage(done), lines);
  }
  return withCookies(answerPage(done), [...cookies, ...extra]);
}

async function signOutRoad(request, o) {
  if (request.method !== "POST") return new Response("Sign out with the sign-out button.", { status: 405, headers: { allow: "POST" } });
  const origin = new URL(request.url).origin;
  const from = request.headers.get("origin");
  if (from && from !== origin) return new Response("Sign-out refused from another site.", { status: 403 });
  const id = await o.store.readCookie(request);
  const session = id ? await o.store.get(id) : null;
  if (id) await o.store.end(id);
  return seeOther(o.kit.signOutUrl(session?.sid ?? null, origin + APP_ROUTES.signedOut), await o.store.cookieLines(null, o.now));
}

function eventsRoad(request, hooks, o) {
  const handlers = { ...(hooks.eventHandlers || {}) };
  const theirs = handlers["account.deleted"];
  // The kit has confirmed the deletion with the centre before this runs.
  handlers["account.deleted"] = async (event) => {
    const account_id = await accountFor({ sub: event.sub }, hooks, o);
    if (account_id) {
      await o.store.endAllForAccount(account_id);
      if (hooks.erase) await hooks.erase(account_id);
    }
    await o.db.prepare("DELETE FROM account_links WHERE sub = ?").bind(event.sub).run();
    if (theirs) await theirs(event);
  };
  return o.kit.events(request, handlers);
}

// FedCM (#954, moved in from GrabASpot): the GET seals a fresh nonce into
// a note the browser carries back with the POST, so a token minted for
// another ask, or another product, is refused on its nonce alone. The
// POST signs in a person already known, and nothing more: the token
// carries no verified email, so nothing links and no joining begins.
async function fedcmRoad(request, hooks, o) {
  const path = "/auth/memberspark";
  if (request.method === "GET") {
    const nonce = crypto.randomUUID();
    const note = await seal(o.secret, "fedcm", JSON.stringify({ nonce, exp: o.now + FEDCM_SECONDS }));
    // #93: the ask names the centre's config and this product, so the page holds no setting
    return json({ nonce, configURL: o.kit.issuer + "/fedcm/config.json", clientId: o.kit.clientId }, [`${FEDCM_COOKIE}=${note}; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=${FEDCM_SECONDS}`]);
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
  const from = request.headers.get("origin");
  if (from && from !== new URL(request.url).origin) return new Response("Refused from another site.", { status: 403 });
  const no = async (lines, code, reason) => {
    await told(hooks, { road: "fedcm", code, reason }, request);
    return json({ signedIn: false }, lines);
  };
  const nonce = await noteNonce(request, o);
  if (!nonce) return no([], "expired", "no FedCM note stands: never asked for, already spent, or past its ten minutes");
  const spent = [clear(FEDCM_COOKIE, path)];
  let body;
  try { body = await request.json(); } catch { return no(spent, "failed", "the FedCM answer is not JSON"); }
  if (!judges.has(o.kit)) judges.set(o.kit, fedcmJudge({ issuer: o.kit.issuer, audience: o.kit.clientId, fetchImpl: o.kit.fetch }));
  let claims;
  try {
    claims = await judges.get(o.kit)(body?.token, { nonce, now: o.ms });
  } catch (err) {
    return no(spent, "failed", "the FedCM token was refused: " + String(err?.message || err));
  }
  const identity = {
    sub: claims.sub, sid: claims.sid, name: claims.name, email: claims.email, iss: claims.iss,
    initials: claims.initials, initials_combo: claims.initials_combo, auth_time: claims.auth_time,
    ms_method: claims.ms_method, shared_device: claims.shared_device === true, email_verified: false,
  };
  const account_id = await accountFor(identity, hooks, o);
  if (!account_id) return no(spent, "not_allowed", "a person this product does not know; FedCM signs in only people already known");
  const { cookies } = await startSession(request, o, identity, account_id, "silent", hooks, null);
  return json({ signedIn: true }, [...spent, ...cookies]);
}

// app-kit #99 (#98): the product's own sign-in address, when it names
// one, is the kit's sign-in road itself, so no product shows a button
// page between a person and MemberSpark. It must be a path of the
// product's own, and not one of the kit's addresses.
function signInPageOf(options) {
  const page = options.signInPage;
  if (page === undefined) return null;
  if (typeof page !== "string" || !page.startsWith("/") || page.startsWith("//") || page.includes("\\") || roadOf(page)) {
    throw new Error("handle: options.signInPage must be a path of the product's own, such as \"/sign-in\", and not a kit address");
  }
  return page;
}

export async function handle(request, env, ctx, hooks = {}, options = {}) {
  const pathname = new URL(request.url).pathname;
  const road = roadOf(pathname) ?? (pathname === signInPageOf(options) ? "signIn" : null);
  if (!road || road === "signedOut") return null; // signedOut: the product's own page
  const o = settings(options, env);
  if (!o.roads[road]) return null;
  const url = new URL(request.url);
  switch (road) {
    case "signIn": {
      const fresh = url.searchParams.get("fresh") === "1";
      // app-kit #99: a restart the kit itself sends (again=1, after a
      // callback that lost its flow) goes to MemberSpark's own screen,
      // never prompt=none: a browser that does not carry the flow cookie
      // back would otherwise ride prompt=none round and round with no
      // person in it.
      const interactive = url.searchParams.get("again") === "1";
      return o.kit.signIn(request, { returnTo: url.searchParams.get("returnTo") || "/", ...(fresh ? { maxAge: 0 } : {}), ...(interactive ? { interactive } : {}) });
    }
    case "popup": return o.kit.startPopupSignIn(request);
    case "silent": return o.kit.startSilentCheck(request);
    case "initiateLogin": return o.kit.initiateLogin(request);
    case "callback": return callbackRoad(request, hooks, o, options, env);
    case "signOut": return signOutRoad(request, o);
    case "backchannelLogout": return o.kit.backchannelLogout(request, async ({ sub, sid }) => { await (sid == null ? o.store.endBySub(sub) : o.store.endBySid(sid)); });
    case "events": return eventsRoad(request, hooks, o);
    case "fedcm": return fedcmRoad(request, hooks, o);
    case "completionScript": return completionScriptResponse();
    case "arrivalScript": return arrivalScriptResponse();
    default: return null;
  }
}
