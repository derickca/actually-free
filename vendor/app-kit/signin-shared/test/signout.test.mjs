// Sign-out (spec 01 "Sign-out"): one road ends the local session and
// serves the signed-out page in the product's words; it carries the
// switch-account warning.
import test from "node:test";
import assert from "node:assert/strict";
import { d1 } from "./d1-stand-in.mjs";
import { migrate } from "./migrations.mjs";
import { d1SessionStore } from "../d1-sessions.js";
import { newSession } from "../sessions.js";
import { signOut, SWITCH_ACCOUNT_WARNING, switchAccountWarning } from "../signout.js";

const NOW = 1_800_000_000;
const PAGE = { title: "You have signed out", body: "See you soon." };

async function setup() {
  const db = await migrate(d1());
  const store = d1SessionStore(db);
  await store.create(newSession({ id: "so-this", account_id: "acct-test-ada", method: "email_link", shared: false, now: NOW }));
  await store.create(newSession({ id: "so-other-device", account_id: "acct-test-ada", method: "passkey", shared: false, now: NOW }));
  return store;
}

function post(cookie) {
  return new Request("https://app.test/auth/sign-out", { method: "POST", headers: { cookie, origin: "https://app.test" } });
}

test("the switch-account warning says the spec's words", () => {
  assert.equal(SWITCH_ACCOUNT_WARNING, "Until you sign out, anyone using this browser continues as you.");
  assert.match(switchAccountWarning(), /Until you sign out, anyone using this browser continues as you\./);
});

test("sign-out ends this browser's session only, clears its cookie and serves the product's page", async () => {
  const store = await setup();
  const r = await signOut(post("app_session=so-this"), { store, cookieName: "app_session", page: PAGE });
  assert.equal(r.status, 200);
  assert.equal(await store.get("so-this"), null);
  assert.notEqual(await store.get("so-other-device"), null);
  assert.match(r.headers.get("set-cookie"), /^app_session=; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=0$/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const html = await r.text();
  assert.match(html, /You have signed out/);
  assert.match(html, /See you soon\./);
});

test("sign-out with no session still clears the cookie and serves the page", async () => {
  const store = await setup();
  const r = await signOut(post(""), { store, cookieName: "app_session", page: PAGE });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie"), /Max-Age=0/);
});

test("sign-out by GET, or from another site, is refused and ends nothing", async () => {
  const store = await setup();
  const get = await signOut(new Request("https://app.test/auth/sign-out", { headers: { cookie: "app_session=so-this" } }), { store, cookieName: "app_session", page: PAGE });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("allow"), "POST");
  const cross = await signOut(new Request("https://app.test/auth/sign-out", { method: "POST", headers: { cookie: "app_session=so-this", origin: "https://evil.test" } }), { store, cookieName: "app_session", page: PAGE });
  assert.equal(cross.status, 403);
  assert.notEqual(await store.get("so-this"), null);
});

test("a page shell renders the signed-out page in the product's look (#68)", async () => {
  const store = await setup();
  const seen = [];
  const shell = (title, main, info) => { seen.push({ title, info }); return `<html><body class="product">${main}</body></html>`; };
  const res = await signOut(post("app_session=so-this"), { store, cookieName: "app_session", page: PAGE, shell });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<body class="product"><main><h1>You have signed out<\/h1>/);
  assert.deepEqual(seen, [{ title: PAGE.title, info: { kind: "signed_out", status: 200 } }]);
  assert.equal(await store.get("so-this"), null);
});
