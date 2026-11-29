// The kit's own suite (Spec 4): the kit wired to the fake MemberSpark,
// run with node --test. No network, no real MemberSpark, no secrets.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit, WORDS, POPUP_COMPLETE_TYPE, ROUTES, routeName } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

// The kit is configured the way the README and the factory's own
// error tell a product to configure it (#262): the issuer is read
// from the provider's discovery document, fetched through the
// provider's own fetch. The address the document is fetched from
// is the fake's; the issuer the kit holds is the document's —
// an independent read from the variable the fake answers and
// mints with. The old rig handed the kit `fake.issuer` directly,
// so both sides of every issuer judgement were the same variable
// and a configured-vs-actual split could never show.
async function discovered(fake) {
  const res = await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"));
  return res.json();
}

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  fake.seedOrganization({
    id: "org-1", name: "Test Org",
    members: [{ sub: "person-1", role: "admin", status: "active", paid_up_until: null }],
  });
  const discovery = await discovered(fake);
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}

// A rig that counts the kit's calls to the centre's key check,
// so a test can prove a refusal happened with no call home — or
// that a key really went home to be judged (#1094).
async function countingRig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const discovery = await discovered(fake);
  const state = { checks: 0 };
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => {
      if (String(url).includes("/ai-keys/check")) state.checks += 1;
      return fake.fetch(new Request(url, opts));
    },
  });
  return { fake, kit, state };
}

// The body the service sends a token in (#292): form-encoded, the
// field named for the token, as the service's own send posts it.
const asSent = (field, token) => ({
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: field + "=" + encodeURIComponent(token),
});

function cookieOf(response) {
  return response.headers.get("set-cookie") || "";
}

test("signIn redirects to MemberSpark with state, nonce and PKCE, kept in a cookie", async () => {
  const { kit } = await rig();
  const res = await kit.signIn(new Request(PRODUCT + "/private"));
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.pathname, "/oauth2/authorize");
  assert.ok(loc.searchParams.get("state"));
  assert.ok(loc.searchParams.get("nonce"));
  assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
  assert.ok(loc.searchParams.get("code_challenge"));
  assert.match(cookieOf(res), /__Host-ms_state_[A-Za-z0-9_-]+=/);
  assert.match(cookieOf(res), /HttpOnly/);
});

test("the full round trip returns the identity and clears the flow cookie", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const authorizeUrl = start.headers.get("location");
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(authorizeUrl + "&fake_sub=person-1"));
  assert.equal(atFake.status, 302);
  const back = atFake.headers.get("location");
  const done = await kit.callback(new Request(back, { headers: { cookie } }));
  assert.equal(done.identity.sub, "person-1");
  assert.equal(done.identity.name, "Test Person");
  assert.equal(done.identity.email, "person@example.test");
  assert.equal(done.identity.sid, "fake-session-1");
  assert.equal(done.identity.ms_method, "passkey");
  assert.equal(done.identity.shared_device, false);
  assert.match(cookieOf(done.redirect), /__Host-ms_state_[A-Za-z0-9_-]*=;/);
});

test("callback refuses a state that does not match and an iss that is not MemberSpark's", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const back = new URL(atFake.headers.get("location"));
  back.searchParams.set("state", "forged");
  await assert.rejects(kit.callback(new Request(back.toString(), { headers: { cookie } })), /state/);
  const back2 = new URL(atFake.headers.get("location"));
  back2.searchParams.set("iss", "https://evil.example.test");
  await assert.rejects(kit.callback(new Request(back2.toString(), { headers: { cookie } })), /iss/);
});

test("initiateLogin refuses a target off the product's own domain", async () => {
  const { fake, kit } = await rig();
  const bad = await kit.initiateLogin(new Request(
    PRODUCT + "/login?iss=" + encodeURIComponent(fake.issuer) + "&target_link_uri=" + encodeURIComponent("https://evil.example.test/x")));
  assert.equal(bad.status, 400);
  const good = await kit.initiateLogin(new Request(
    PRODUCT + "/login?iss=" + encodeURIComponent(fake.issuer) + "&target_link_uri=" + encodeURIComponent(PRODUCT + "/deep/page")));
  assert.equal(good.status, 302);
});

test("signOutUrl carries the sid as the hint and never an ID token", async () => {
  const { kit } = await rig();
  const url = new URL(kit.signOutUrl("session-9", PRODUCT + "/signed-out"));
  assert.equal(url.pathname, "/oauth2/logout");
  assert.equal(url.searchParams.get("client_id"), "testproduct");
  assert.equal(url.searchParams.get("logout_hint"), "session-9");
  assert.equal(url.searchParams.get("post_logout_redirect_uri"), PRODUCT + "/signed-out");
  assert.equal(url.searchParams.get("id_token_hint"), null);
});

test("backchannelLogout ends the session once; a replay does nothing", async () => {
  const { fake, kit } = await rig();
  const ended = [];
  const handler = (req) => kit.backchannelLogout(req, async (s) => { ended.push(s); });
  // Delivered the way the service delivers it: the fake's own send
  // lands in the handler, as the product's wired address would (#292).
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, opts) => handler(new Request(String(url), opts));
  let res1;
  try {
    res1 = await fake.sendLogout("https://product.example.test/backchannel",
      { clientId: "testproduct", sub: "person-1", sid: "sess-1" });
  } finally { globalThis.fetch = realFetch; }
  assert.equal(res1.status, 200);
  assert.deepEqual(ended, [{ sub: "person-1", sid: "sess-1" }]);
  const token = fake.sentTo[fake.sentTo.length - 1].token;
  const res2 = await handler(new Request("https://product.example.test/backchannel",
    { method: "POST", ...asSent("logout_token", token) }));
  assert.equal(res2.status, 400);
  assert.equal(ended.length, 1);
  // The raw body still reads, for compatibility. Only the minted
  // token is wanted, so the send goes to "x" — an address that
  // fails before any network, the way the events sends below mint
  // theirs. A plausible-but-unused address is not safe here:
  // sendLogout awaits the fetch it is handed, and on a machine
  // whose only way out is a proxy, a connection to a host that
  // does not exist can neither complete nor be refused, so the
  // await never returns and the whole suite hangs (#446).
  await fake.sendLogout("x",
    { clientId: "testproduct", sub: "person-1", sid: "sess-raw" }).catch(() => {});
  const rawToken = fake.sentTo[fake.sentTo.length - 1].token;
  const res3 = await handler(new Request("https://product.example.test/backchannel", { method: "POST", body: rawToken }));
  assert.equal(res3.status, 200);
  assert.deepEqual(ended[1], { sub: "person-1", sid: "sess-raw" });
});

test("events reach their handlers; account.deleted is confirmed by the 410 first", async () => {
  const { fake, kit } = await rig();
  const got = [];
  const handlers = {
    "membership.changed": async (e) => { got.push(["membership", e.organization_id]); },
    "account.deleted": async (e) => { got.push(["deleted", e.sub]); },
    "keys.rotated": async () => { got.push(["rotated", null]); },
  };
  const drive = async () => {
    const token = fake.sentTo[fake.sentTo.length - 1].token;
    return kit.events(new Request("https://product.example.test/events",
      { method: "POST", ...asSent("event_token", token) }), handlers);
  };
  await fake.sendEvent("x", { clientId: "testproduct", kind: "membership.changed", organization_id: "org-1", subs: ["person-1"] }).catch(() => {});
  assert.equal((await drive()).status, 200);
  await fake.sendEvent("x", { clientId: "testproduct", kind: "account.deleted", sub: "person-1" }).catch(() => {});
  assert.equal((await drive()).status, 400); // person-1 is not deleted at the fake: not confirmed
  fake.accounts.get("person-1").deleted = true;
  await fake.sendEvent("x", { clientId: "testproduct", kind: "account.deleted", sub: "person-1" }).catch(() => {});
  assert.equal((await drive()).status, 200);
  await fake.sendEvent("x", { clientId: "testproduct", kind: "keys.rotated" }).catch(() => {});
  assert.equal((await drive()).status, 200);
  assert.deepEqual(got, [["membership", "org-1"], ["deleted", "person-1"], ["rotated", null]]);
});

test("the membership calls answer from the fake", async () => {
  const { kit } = await rig();
  const account = await kit.members.account("person-1");
  assert.equal(account.name, "Test Person");
  const orgs = await kit.members.organizations("person-1");
  assert.equal(orgs[0].id, "org-1");
  assert.equal(orgs[0].role, "admin");
  const row = await kit.members.member("org-1", "person-1");
  assert.equal(row.status, "active");
  const all = await kit.members.members("org-1");
  assert.equal(all.length, 1);
  const updated = await kit.members.setPaidUpUntil("org-1", "person-1", "2027-03-31");
  assert.equal(updated.paid_up_until, "2027-03-31");
  const created = await kit.members.createOrganization("New Org", "2026-11", "id-token");
  assert.equal(created.name, "New Org");
  assert.equal(await kit.members.member("org-1", "nobody"), null);
});

test("aiKey: a read key works on a read route and is refused on an unmarked route", async () => {
  const { fake, kit } = await rig();
  const readKey = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "read" });
  const writeKey = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
  const req = (key) => new Request("https://product.example.test/api/things", { headers: { authorization: "Bearer " + key } });
  const read = await kit.aiKey(req(readKey), { access: "read" });
  assert.equal(read.sub, "person-1");
  assert.equal(read.access, "read");
  const refused = await kit.aiKey(req(readKey), undefined);
  assert.equal(refused.status, 401);
  const write = await kit.aiKey(req(writeKey), undefined);
  assert.equal(write.sub, "person-1");
  const unknown = await kit.aiKey(req("msk_testproduct_" + "A".repeat(16) + "_" + "B".repeat(32) + "_AAAAAA"), { access: "read" });
  assert.equal(unknown.status, 401);
});

test("aiKey sends another product's key to the centre check and the centre's answer decides", async () => {
  const { fake, kit, state } = await countingRig();
  const req = (key) => new Request("https://product.example.test/api/x", { headers: { authorization: "Bearer " + key } });
  // A key minted at another product whose list covers this one:
  // the string is not refused for its home segment — it goes to
  // the check, and the check's answer lets it in (#1094).
  const covering = await fake.mintAiKey({ clientId: "otherproduct", sub: "person-1", access: "read", covers: ["otherproduct", "testproduct"] });
  const letIn = await kit.aiKey(req(covering), { access: "read" });
  assert.equal(letIn.sub, "person-1");
  assert.equal(letIn.access, "read");
  assert.equal(state.checks, 1);
  // The answer carries the access with it: the same foreign read
  // key is refused on an unmarked route, which counts as a write.
  const refusedWrite = await kit.aiKey(req(covering), undefined);
  assert.equal(refusedWrite.status, 401);
  // A key minted at another product whose list does not cover
  // this one reaches the check too — and is refused by the
  // centre's answer, not by its string.
  const notCovering = await fake.mintAiKey({ clientId: "otherproduct", sub: "person-1", access: "read" });
  const refused = await kit.aiKey(req(notCovering), { access: "read" });
  assert.equal(refused.status, 401);
  assert.equal(state.checks, 2);
});

test("aiKey judges one key at each product's own level", async () => {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedClient({ clientId: "otherproduct", clientSecret: "other-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const discovery = await discovered(fake);
  const viaFake = (url, opts) => fake.fetch(new Request(url, opts));
  const reader = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT,
    issuer: discovery.issuer, fetch: viaFake,
  });
  const writer = createMemberSparkKit({
    clientId: "otherproduct", clientSecret: "other-secret", redirectUri: REDIRECT,
    issuer: discovery.issuer, fetch: viaFake,
  });
  const req = (key) => new Request("https://product.example.test/api/x", { headers: { authorization: "Bearer " + key } });
  // One key, two levels (#1101, the centre spec's R4): read at
  // testproduct, write at otherproduct — the centre's check
  // answers each caller at the level the key holds there, and
  // each product's gate judges that answer, never a level
  // carried across the key's list.
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", levels: { testproduct: "read", otherproduct: "write" } });
  const read = await reader.aiKey(req(key), { access: "read" });
  assert.equal(read.sub, "person-1");
  assert.equal(read.access, "read");
  const refusedWrite = await reader.aiKey(req(key), undefined);
  assert.equal(refusedWrite.status, 401);
  const write = await writer.aiKey(req(key), undefined);
  assert.equal(write.sub, "person-1");
  assert.equal(write.access, "write");
  const writeOnRead = await writer.aiKey(req(key), { access: "read" });
  assert.equal(writeOnRead.access, "write");
});

test("aiKey refuses a bad checksum with no service call", async () => {
  const { fake, kit, state } = await countingRig();
  const req = (key) => new Request("https://product.example.test/api/x", { headers: { authorization: "Bearer " + key } });
  const tamper = (key) => key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
  const mine = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "read" });
  const res = await kit.aiKey(req(tamper(mine)), { access: "read" });
  assert.equal(res.status, 401);
  // The checksum gate stands before the call home for a foreign
  // key too: covered or not, a string whose checksum fails is
  // refused locally and MemberSpark is never asked.
  const foreign = await fake.mintAiKey({ clientId: "otherproduct", sub: "person-1", access: "read", covers: ["otherproduct", "testproduct"] });
  const res2 = await kit.aiKey(req(tamper(foreign)), { access: "read" });
  assert.equal(res2.status, 401);
  assert.equal(state.checks, 0);
});

test("aiKey answers 503 with Retry-After when MemberSpark cannot be checked", async () => {
  const fake = await fakeMemberSpark();
  const discovery = await discovered(fake);
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "s", redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: async () => { throw new Error("down"); },
  });
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "read" });
  const res = await kit.aiKey(new Request("https://product.example.test/api/x", { headers: { authorization: "Bearer " + key } }), { access: "read" });
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "60");
});

test("the directions page carries the three answers and the check floor", async () => {
  const { kit } = await rig();
  const res = kit.directions(["Routes: GET /api/things (read)."], "2026-11-10 build 1");
  const text = await res.text();
  assert.ok(text.startsWith("Build: 2026-11-10 build 1"));
  assert.match(text, /401/);
  assert.match(text, /503 \(with Retry-After\)/);
  assert.match(text, /429 \(with Retry-After\)/);
  assert.match(text, /every 5 minutes/);
});

// R7 (#1106): the kit's directions shape states the kit's own
// limits and the road's standing, so every product serving the
// shape states them by standing — the unknown-key rate in
// numbers, the check memories and what they mean for a change
// at MemberSpark, and the owner's ruling in his words.
test("the directions page states the kit's limits and the no-public-access ruling (R7)", async () => {
  const { kit } = await rig();
  const res = kit.directions(["Routes: GET /api/things (read)."], "2026-11-10 build 1");
  const text = await res.text();
  assert.ok(text.includes("All API use need to be from real MemberSpark users. No public access."));
  assert.match(text, /twenty keys that fail the check from one address inside a minute/);
  assert.match(text, /a write key for a minute, a read key for five minutes, a refusal for a minute/);
  assert.match(text, /a revocation above all, can take that long to stand here/);
});

test("the popup opener opens the product's popup start address as a popup", async () => {
  const { kit } = await rig();
  let opened = null, heard = null;
  const page = kit.forBrowser({
    open: (url, name, features) => { opened = { url, name, features }; return { closed: false }; },
    addMessageListener: (fn) => { heard = fn; },
  });
  const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {} });
  assert.equal(answer.mode, "popup");
  const url = new URL(opened.url);
  assert.equal(url.origin, PRODUCT);
  assert.equal(url.pathname, "/auth/memberspark/popup");
  assert.equal(url.searchParams.get("returnTo"), "/deep/page");
  assert.equal(opened.name, "memberspark-sign-in");
  assert.match(opened.features, /popup=yes/);
  assert.equal(typeof heard, "function");
});

test("the popup opener learns of completion from its own origin only, once", async () => {
  const { kit } = await rig();
  let heard = null;
  const done = [];
  const page = kit.forBrowser({
    open: () => ({ closed: false }),
    addMessageListener: (fn) => { heard = fn; },
  });
  page.signIn({ returnTo: "/deep/page", onDone: (path) => done.push(path) });
  heard({ origin: "https://evil.example.test", data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  heard({ origin: PRODUCT, data: { type: "something-else", returnTo: "/deep/page" } });
  assert.deepEqual(done, []);
  heard({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  heard({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  assert.deepEqual(done, ["/deep/page"]);
});

test("a blocked popup falls back to the full redirect", async () => {
  const { kit } = await rig();
  const page = kit.forBrowser({
    open: () => null,
    addMessageListener: () => {},
  });
  const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {} });
  assert.equal(answer.mode, "redirect");
  const url = new URL(answer.url);
  assert.equal(url.origin, PRODUCT);
  assert.equal(url.pathname, "/auth/memberspark/popup");
  assert.equal(url.searchParams.get("returnTo"), "/deep/page");
});

test("the popup round trip answers with the completion page, never the redirect", async () => {
  const { fake, kit } = await rig();
  const start = await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup?returnTo=/deep/page"));
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get("location"));
  assert.equal(loc.pathname, "/oauth2/authorize");
  assert.equal([...loc.searchParams.keys()].some((k) => /mode|popup|display/i.test(k)), false);
  const cookie = cookieOf(start).split(";")[0];
  const flow = JSON.parse(new TextDecoder().decode(
    Uint8Array.from(atob(cookie.split("=")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
  assert.equal(flow.mode, "popup");
  assert.equal(flow.path, "/deep/page");
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const done = await kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } }));
  assert.equal(done.identity.sub, "person-1");
  assert.equal(done.redirect.status, 200);
  assert.equal(done.redirect.headers.get("location"), null);
  assert.match(done.redirect.headers.get("content-type"), /text\/html/);
  const pageHtml = await done.redirect.text();
  assert.match(pageHtml, /memberspark:sign-in-complete/);
  assert.match(pageHtml, /\/deep\/page/);
  assert.match(pageHtml, /postMessage/);
  assert.match(pageHtml, /window\.close\(\)/);
  assert.equal(pageHtml.includes("person-1"), false);
  assert.match(cookieOf(done.redirect), /__Host-ms_state_[A-Za-z0-9_-]*=;/);
});

// ---- the page-safe factory (MemberSpark#202) ----
//
// A browser page never holds the client secret, so the page-side
// half has its own factory: the same popup semantics, no secret.
// The factory binds the page's window at construction; the tests
// stand a fake window in its place.

function fakeWindow(openResult) {
  const win = {
    heard: null,
    opened: null,
    open(url, name, features) { win.opened = { url, name, features }; return openResult; },
    addEventListener(kind, fn) { if (kind === "message") win.heard = fn; },
    removeEventListener(kind, fn) { if (kind === "message" && win.heard === fn) win.heard = null; },
  };
  return win;
}

test("the page-safe factory constructs with no secret and opens the popup start address", async () => {
  const { createMemberSparkBrowserKit } = await import("../memberspark.js");
  const win = fakeWindow({ closed: false });
  globalThis.window = win;
  try {
    const page = createMemberSparkBrowserKit({ clientId: "testproduct", redirectUri: REDIRECT });
    const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {} });
    assert.equal(answer.mode, "popup");
    const url = new URL(win.opened.url);
    assert.equal(url.origin, PRODUCT);
    assert.equal(url.pathname, "/auth/memberspark/popup");
    assert.equal(url.searchParams.get("returnTo"), "/deep/page");
    assert.equal(win.opened.name, "memberspark-sign-in");
    assert.match(win.opened.features, /popup=yes/);
    assert.equal(typeof win.heard, "function");
  } finally {
    delete globalThis.window;
  }
});

test("the page-safe factory hears completion from its own origin only, once", async () => {
  const { createMemberSparkBrowserKit } = await import("../memberspark.js");
  const win = fakeWindow({ closed: false });
  globalThis.window = win;
  try {
    const done = [];
    const page = createMemberSparkBrowserKit({ clientId: "testproduct", redirectUri: REDIRECT });
    page.signIn({ returnTo: "/deep/page", onDone: (path) => done.push(path) });
    // The kit removes a settled attempt's listener (#212), so the
    // test holds its own reference to the listener it fires.
    const heard = win.heard;
    assert.equal(typeof heard, "function");
    heard({ origin: "https://evil.example.test", data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
    heard({ origin: PRODUCT, data: { type: "something-else", returnTo: "/deep/page" } });
    assert.deepEqual(done, []);
    heard({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
    heard({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
    assert.deepEqual(done, ["/deep/page"]);
    assert.equal(win.heard, null); // the settled listener came off the window
  } finally {
    delete globalThis.window;
  }
});

test("the page-safe factory falls back to the full redirect when the popup is blocked", async () => {
  const { createMemberSparkBrowserKit } = await import("../memberspark.js");
  const win = fakeWindow(null);
  globalThis.window = win;
  try {
    const page = createMemberSparkBrowserKit({ clientId: "testproduct", redirectUri: REDIRECT });
    const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {} });
    assert.equal(answer.mode, "redirect");
    const url = new URL(answer.url);
    assert.equal(url.origin, PRODUCT);
    assert.equal(url.pathname, "/auth/memberspark/popup");
    assert.equal(url.searchParams.get("returnTo"), "/deep/page");
  } finally {
    delete globalThis.window;
  }
});

test("the server factory demands an issuer; there is no default to inherit (#280)", async () => {
  assert.throws(
    () => createMemberSparkKit({ clientId: "x", clientSecret: "s", redirectUri: REDIRECT }),
    /issuer/,
  );
});

test("the server factory still demands the secret; the page-safe one never does", async () => {
  const { createMemberSparkBrowserKit } = await import("../memberspark.js");
  assert.throws(() => createMemberSparkKit({ clientId: "x", redirectUri: REDIRECT }), /clientSecret/);
  assert.throws(() => createMemberSparkBrowserKit({ redirectUri: REDIRECT }), /clientId/);
  assert.throws(() => createMemberSparkBrowserKit({ clientId: "x" }), /redirectUri/);
  const page = createMemberSparkBrowserKit({ clientId: "x", redirectUri: REDIRECT });
  assert.equal(typeof page.signIn, "function");
});

// ---- returnTo validation (MemberSpark#212) ----
//
// The kit validates returnTo at entry: a same-origin path only.
// The flow stands in the __Host-ms_state cookie as base64url JSON,
// and the response's Set-Cookie is readable at the START of the
// journey, so what the kit will later interpolate and redirect to
// is observable here, with no identity involved.

function flowOf(response) {
  const raw = cookieOf(response).split(";")[0].split("=")[1];
  return JSON.parse(new TextDecoder().decode(
    Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
}

function pageRig(openResult) {
  const listeners = new Set();
  const page = {
    opened: null,
    fire(event) { for (const fn of [...listeners]) fn(event); },
    listenerCount() { return listeners.size; },
  };
  page.powers = {
    open: (url, name, features) => { page.opened = { url, name, features }; return openResult; },
    addMessageListener: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    removeMessageListener: (fn) => listeners.delete(fn),
  };
  return page;
}

test("returnTo: an absolute URL is refused at the popup start", async () => {
  const { kit } = await rig();
  const res = await kit.startPopupSignIn(new Request(
    PRODUCT + "/auth/memberspark/popup?returnTo=" + encodeURIComponent("https://evil.example.test/x")));
  assert.equal(flowOf(res).path, "/");
});

test("returnTo: a script break-out payload is refused at the popup start", async () => {
  const { kit } = await rig();
  const res = await kit.startPopupSignIn(new Request(
    PRODUCT + "/auth/memberspark/popup?returnTo=" +
    encodeURIComponent("https://example.com/</script><b>")));
  const flow = flowOf(res);
  assert.equal(flow.path, "/");
  assert.equal(flow.path.includes("<"), false);
});

test("returnTo: a protocol-relative address is refused at the popup start", async () => {
  const { kit } = await rig();
  const res = await kit.startPopupSignIn(new Request(
    PRODUCT + "/auth/memberspark/popup?returnTo=" + encodeURIComponent("//evil.example.test")));
  assert.equal(flowOf(res).path, "/");
});

test("returnTo: a plain same-origin path survives the popup start", async () => {
  const { kit } = await rig();
  const res = await kit.startPopupSignIn(new Request(
    PRODUCT + "/auth/memberspark/popup?returnTo=" + encodeURIComponent("/somewhere?x=1")));
  assert.equal(flowOf(res).path, "/somewhere?x=1");
});

test("returnTo: hostile values are refused at the whole-page signIn too", async () => {
  const { kit } = await rig();
  for (const bad of ["https://evil.example.test/x", "//evil.example.test", "/\\evil.example.test",
    "/x</script><script>alert(1)</script>", "/x y"]) {
    const res = await kit.signIn(new Request(PRODUCT + "/private"), { returnTo: bad });
    assert.equal(flowOf(res).path, "/", "refused: " + bad);
  }
  const good = await kit.signIn(new Request(PRODUCT + "/private"), { returnTo: "/deep/page" });
  assert.equal(flowOf(good).path, "/deep/page");
});

test("the popup completion page cannot be broken out of by a stored hostile path", async () => {
  const { fake, kit } = await rig();
  // A flow written before validation stood (or by a hostile hand):
  // the stored path is hostile on its face. The escaping backstop
  // must keep the page's script element closed only by its own tag.
  // The real round trip runs, with the flow cookie poisoned between
  // the start and the callback — the fake's own state, nonce and
  // verifier ride along, so the exchange still completes.
  const hostile = "/x</script><script>alert(1)</script>";
  const enc = (bytes) => {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const start = await kit.startPopupSignIn(new Request(
    PRODUCT + "/auth/memberspark/popup?returnTo=/deep/page"));
  const poisonedCookie = "__Host-ms_state=" + enc(new TextEncoder().encode(
    JSON.stringify({ ...flowOf(start), path: hostile })));
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const done = await kit.callback(new Request(atFake.headers.get("location"),
    { headers: { cookie: poisonedCookie } }));
  const html = await done.redirect.text();
  // The stored hostile path never reaches the page in any form:
  // the callback re-validates the flow's path to "/" (the first
  // line of defence), and the payload's "<" escape stands as the
  // backstop for any value that ever did reach the interpolation.
  assert.equal(html.includes("alert(1)"), false);
  assert.equal(html.includes("</script><script>"), false);
  assert.equal(html.includes("\\u003c"), false); // nothing needed escaping: the value was refused upstream
});

test("the fallback redirect never leaves the product for a stored off-site path", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const flow = flowOf(start);
  const enc = (bytes) => {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const poisonedCookie = "__Host-ms_state=" + enc(new TextEncoder().encode(
    JSON.stringify({ ...flow, path: "https://evil.example.test/x" })));
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const done = await kit.callback(new Request(atFake.headers.get("location"),
    { headers: { cookie: poisonedCookie } }));
  assert.equal(done.redirect.status, 302);
  assert.equal(done.redirect.headers.get("location"), "/");
});

test("an abandoned popup attempt leaves no listener, and onDone cannot run twice", async () => {
  const { kit } = await rig();
  const rigPage = pageRig({ closed: false });
  const page = kit.forBrowser(rigPage.powers);
  const done = [];
  page.signIn({ returnTo: "/stale/path", onDone: (p) => done.push(["first", p]) });
  page.signIn({ returnTo: "/fresh/path", onDone: (p) => done.push(["second", p]) });
  assert.equal(rigPage.listenerCount(), 1);
  rigPage.fire({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/fresh/path" } });
  assert.deepEqual(done, [["second", "/fresh/path"]]);
  assert.equal(rigPage.listenerCount(), 0);
});

test("the settled words stand as ruled", () => {
  assert.equal(WORDS.signInOrJoin, "Sign in or join");
  assert.equal(WORDS.yourAccount, "Your MemberSpark account");
  assert.equal(WORDS.signOut, "Sign out");
});

// ---- the route table (MemberSpark#193) ----
//
// The kit names the product's own addresses, so no product spells
// them for itself. The sign-in entry answers under both spellings:
// the canonical hyphenated one, and the unhyphenated standing alias
// products already serve — neither 404s. This rig wires the
// canonical callback address, the shape the README names.

async function rig193() {
  const fake = await fakeMemberSpark();
  const redirectUri = PRODUCT + "/auth/memberspark/callback";
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const discovery = await discovered(fake);
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri,
    issuer: discovery.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}

test("ROUTES names the canonical product-side addresses", () => {
  assert.equal(ROUTES.signIn, "/auth/memberspark/sign-in");
  assert.equal(ROUTES.popup, "/auth/memberspark/popup");
  assert.equal(ROUTES.callback, "/auth/memberspark/callback");
  assert.equal(ROUTES.initiateLogin, "/auth/memberspark/initiate-login");
  assert.equal(ROUTES.signedOut, "/auth/memberspark/signed-out");
  assert.equal(ROUTES.backchannelLogout, "/auth/memberspark/backchannel-logout");
  assert.equal(ROUTES.events, "/auth/memberspark/events");
});

test("routeName answers both spellings of the sign-in entry, and no other drift", () => {
  assert.equal(routeName("/auth/memberspark/sign-in"), "signIn");
  assert.equal(routeName("/auth/memberspark/signin"), "signIn");
  assert.equal(routeName("/auth/memberspark/popup"), "popup");
  assert.equal(routeName("/auth/memberspark/callback"), "callback");
  assert.equal(routeName("/auth/memberspark/initiate-login"), "initiateLogin");
  assert.equal(routeName("/auth/memberspark/signed-out"), "signedOut");
  assert.equal(routeName("/auth/memberspark/backchannel-logout"), "backchannelLogout");
  assert.equal(routeName("/auth/memberspark/events"), "events");
  assert.equal(routeName("/auth/memberspark/nope"), null);
  assert.equal(routeName("/private"), null);
});

test("route starts the journey at the canonical sign-in spelling", async () => {
  const { kit } = await rig193();
  const res = await kit.route(new Request(PRODUCT + "/auth/memberspark/sign-in?returnTo=/account"));
  assert.equal(res.status, 302);
  assert.equal(new URL(res.headers.get("location")).pathname, "/oauth2/authorize");
  assert.match(cookieOf(res), /__Host-ms_state_[A-Za-z0-9_-]+=/);
});

test("route starts the journey at the alias spelling too — never a 404", async () => {
  const { kit } = await rig193();
  const res = await kit.route(new Request(PRODUCT + "/auth/memberspark/signin?returnTo=/account"));
  assert.equal(res.status, 302);
  assert.equal(new URL(res.headers.get("location")).pathname, "/oauth2/authorize");
  assert.match(cookieOf(res), /__Host-ms_state_[A-Za-z0-9_-]+=/);
});

test("the alias spelling carries the whole round trip through route", async () => {
  const { fake, kit } = await rig193();
  const start = await kit.route(new Request(PRODUCT + "/auth/memberspark/signin?returnTo=/account"));
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const seen = [];
  const res = await kit.route(new Request(atFake.headers.get("location"), { headers: { cookie } }),
    { onIdentity: async (identity) => { seen.push(identity.sub); } });
  assert.deepEqual(seen, ["person-1"]);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/account");
});

test("route answers the popup start with a popup journey", async () => {
  const { kit } = await rig193();
  const res = await kit.route(new Request(PRODUCT + "/auth/memberspark/popup?returnTo=/deep/page"));
  assert.equal(res.status, 302);
  const cookie = cookieOf(res).split(";")[0];
  const flow = JSON.parse(new TextDecoder().decode(
    Uint8Array.from(atob(cookie.split("=")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
  assert.equal(flow.mode, "popup");
  assert.equal(flow.path, "/deep/page");
});

test("route answers initiate-login and refuses an off-domain target", async () => {
  const { fake, kit } = await rig193();
  const bad = await kit.route(new Request(PRODUCT + "/auth/memberspark/initiate-login?iss=" +
    encodeURIComponent(fake.issuer) + "&target_link_uri=" + encodeURIComponent("https://evil.example.test/x")));
  assert.equal(bad.status, 400);
});

test("route answers the back-channel logout address", async () => {
  const { fake, kit } = await rig193();
  const ended = [];
  // Minted to "x", never delivered — only the token is wanted,
  // for the #446 reason the backchannelLogout test above states.
  await fake.sendLogout("x", { clientId: "testproduct", sub: "person-1", sid: "sess-1" }).catch(() => {});
  const token = fake.sentTo[fake.sentTo.length - 1].token;
  const res = await kit.route(new Request(PRODUCT + "/auth/memberspark/backchannel-logout",
    { method: "POST", ...asSent("logout_token", token) }), { endSessions: async (s) => { ended.push(s); } });
  assert.equal(res.status, 200);
  assert.deepEqual(ended, [{ sub: "person-1", sid: "sess-1" }]);
});

test("route leaves paths the kit does not own to the product", async () => {
  const { kit } = await rig193();
  assert.equal(await kit.route(new Request(PRODUCT + "/auth/memberspark/signed-out")), null);
  assert.equal(await kit.route(new Request(PRODUCT + "/private")), null);
  assert.equal(await kit.route(new Request(PRODUCT + "/auth/memberspark/nope")), null);
});

test("a callback whose answer names another issuer is refused at the issuer check (#242)", async () => {
  // The production shape the drill used to hide: the service's
  // issuer (the API host) differs from the address the product was
  // configured with (the site host). The fake answers as the
  // service does — its own issuer — and the kit, configured with
  // the site host, must refuse the answer at its first check,
  // naming the issuer, rather than reaching the state check or
  // spending the code.
  const { fake } = await rig();
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: "https://memberspark.ca",
    apiBase: fake.issuer + "/api/v1",
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const back = atFake.headers.get("location");
  await assert.rejects(
    () => kit.callback(new Request(back, { headers: { cookie } })),
    /the answer's iss is not MemberSpark's/,
  );
});

// ---- the issuer is read from the discovery document (MemberSpark#262) ----
//
// The rigs above configure the kit from the fake's discovery
// document, so the issuer the kit judges against is the value in
// the document's JSON — not the variable the fake answers and
// mints with. These two checks stand the splits the old rig could
// not express, one at each of the kit's two issuer judgements.

test("a discovery document naming another issuer stops the round trip at the answer (#262)", async () => {
  // The document names the API-shaped address; the fake still
  // answers with its own. Configured from the document, as a
  // product is told to configure itself, the kit must refuse the
  // answer: the value it was given and the value the provider
  // answered with are different reads now, and they disagree.
  const fake = await fakeMemberSpark({ discoveryIssuer: "https://api.memberspark.test" });
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const discovery = await discovered(fake);
  assert.equal(discovery.issuer, "https://api.memberspark.test");
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  await assert.rejects(
    () => kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } })),
    /the answer's iss is not MemberSpark's/,
  );
});

test("a token minted under another issuer is refused at the token's own check (#262)", async () => {
  // The answers carry the discovered issuer, so the journey
  // reaches the exchange; the token — signed by the key the kit
  // trusts, so the signature check passes — names the site host
  // instead: the production split of 2026-11-11, standing in the
  // token. The refusal must be the token's issuer judgement.
  const fake = await fakeMemberSpark({ tokenIssuer: "https://memberspark.ca" });
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const discovery = await discovered(fake);
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  await assert.rejects(
    () => kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } })),
    /iss is not the MemberSpark address given/,
  );
});
