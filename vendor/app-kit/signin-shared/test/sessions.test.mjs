// signin-shared sessions (spec 01 "Sessions", "Shared device"): the
// record, the lengths in one place, shared wins, shortening allowed and
// lengthening refused, and SocietySpark #118 (a shared sign-in never gets
// a persistent cookie). Test people are invented.
import test from "node:test";
import assert from "node:assert/strict";
import {
  SESSION_LENGTHS, METHODS, sessionLengths, isShared, newSession, isLive, sessionCookie,
} from "../sessions.js";

const NOW = 1_800_000_000;
const DAY = 86400;

test("the lengths sit in one place: shared is 1 hour idle with no persistence, not shared is 90 days", () => {
  assert.deepEqual(SESSION_LENGTHS, { sharedIdle: 3600, notShared: 90 * DAY });
  assert.ok(Object.isFrozen(SESSION_LENGTHS));
});

test("a product may shorten the lengths", () => {
  assert.deepEqual(sessionLengths({ sharedIdle: 900, notShared: 7 * DAY }), { sharedIdle: 900, notShared: 7 * DAY });
  assert.deepEqual(sessionLengths({ notShared: DAY }), { sharedIdle: 3600, notShared: DAY });
  assert.deepEqual(sessionLengths(), SESSION_LENGTHS);
});

test("a product may never lengthen them: FundingSpark's 24-hour shared session is refused", () => {
  assert.throws(() => sessionLengths({ sharedIdle: 24 * 3600 }), /shorten/);
  assert.throws(() => sessionLengths({ notShared: 91 * DAY }), /shorten/);
  assert.throws(() => sessionLengths({ sharedIdle: 0 }), /positive/);
  assert.throws(() => sessionLengths({ notShared: "90d" }), /positive/);
  assert.throws(() => sessionLengths({ idle: 60 }), /unknown/);
});

test("shared wins: the token says shared and the product says not, and the session gets the shared length", () => {
  assert.equal(isShared({ token: true, product: false }), true);
  assert.equal(isShared({ token: false, product: true }), true);
  assert.equal(isShared({ token: false, product: false }), false);
  assert.equal(isShared({}), false);
  const s = newSession({ id: "s1", account_id: "acct-test-ada", method: "popup", shared: isShared({ token: true, product: false }), now: NOW });
  assert.equal(s.shared, true);
  assert.equal(s.expires_at, NOW + 3600);
});

test("newSession builds the one record shape", () => {
  const s = newSession({ id: "s2", account_id: "acct-test-ada", sub: "ms-sub-test-1", sid: "ms-sid-test-1", method: "page", shared: false, now: NOW });
  assert.deepEqual(s, {
    id: "s2", account_id: "acct-test-ada", sub: "ms-sub-test-1", sid: "ms-sid-test-1", method: "page", shared: false,
    created_at: NOW, last_seen_at: NOW, expires_at: NOW + 90 * DAY, fresh_at: NOW, acting_token: null, ops: null,
  });
});

test("a local session has null sub and sid, and a product's shorter lengths apply", () => {
  const s = newSession({ id: "s3", account_id: "acct-test-bo", method: "email_link", shared: false, now: NOW, lengths: sessionLengths({ notShared: 30 * DAY }) });
  assert.equal(s.sub, null);
  assert.equal(s.sid, null);
  assert.equal(s.expires_at, NOW + 30 * DAY);
});

test("newSession refuses an unknown method, a missing account and a non-boolean shared", () => {
  assert.deepEqual(METHODS, ["popup", "page", "silent", "email_link", "passkey"]);
  assert.throws(() => newSession({ id: "x", account_id: "a", method: "password", shared: false, now: NOW }), /method/);
  assert.throws(() => newSession({ id: "x", method: "page", shared: false, now: NOW }), /account_id/);
  assert.throws(() => newSession({ id: "x", account_id: "a", method: "page", shared: "yes", now: NOW }), /shared/);
});

test("isLive is false at or after expires_at", () => {
  const s = newSession({ id: "s4", account_id: "a", method: "page", shared: true, now: NOW });
  assert.equal(isLive(s, NOW + 3599), true);
  assert.equal(isLive(s, NOW + 3600), false);
  assert.equal(isLive(null, NOW), false);
});

test("SocietySpark #118: a shared sign-in never receives a persistent cookie", () => {
  const s = newSession({ id: "s5", account_id: "a", method: "popup", shared: true, now: NOW });
  const c = sessionCookie("app_session", s, NOW);
  assert.doesNotMatch(c, /max-age|expires/i);
  assert.match(c, /^app_session=s5; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
});

test("a not-shared sign-in gets a cookie that lasts as long as the session", () => {
  const s = newSession({ id: "s6", account_id: "a", method: "page", shared: false, now: NOW });
  assert.equal(sessionCookie("app_session", s, NOW + 10), "app_session=s6; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + (90 * DAY - 10));
});
