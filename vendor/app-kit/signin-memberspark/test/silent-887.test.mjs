// #887: the kit's half of the silent check road — the
// arrival check of the Site and Email Standards, Part 11,
// Part A. On arrival the product's page asks, in the
// background, whether the person is signed in with
// MemberSpark: a prompt=none authorize through the product's
// own silent start address, ridden in a hidden frame, with
// the callback answering in the pop-up road's message shape
// — the completion word for a code, a sign-in-required word
// for login_required — posted to the parent window, which is
// the page that asked. No page is shown to the person on any
// path, and no window is opened or closed.
//
// Run: node --test kit/test/silent-887.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit, POPUP_COMPLETE_TYPE, SILENT_REQUIRED_TYPE, ROUTES } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

async function discovered(fake) {
  const res = await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"));
  return res.json();
}

async function rig() {
  const fake = await fakeMemberSpark();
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
  return { fake, kit };
}

function cookieOf(response) {
  return response.headers.get("set-cookie") || "";
}
function flowOf(response) {
  const raw = cookieOf(response).split(";")[0].split("=").slice(1).join("=");
  return JSON.parse(new TextDecoder().decode(
    Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
}

test("the silent start builds a prompt=none authorize and marks the flow silent", async () => {
  const { kit } = await rig();
  const res = await kit.startSilentCheck(new Request(PRODUCT + "/"), { returnTo: "/deep/page" });
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.pathname, "/oauth2/authorize");
  assert.equal(loc.searchParams.get("prompt"), "none");
  assert.equal(loc.searchParams.get("client_id"), "testproduct");
  assert.equal(flowOf(res).mode, "silent");
});

test("a code answer completes in the frame: the word posts to the parent, and no window closes", async () => {
  const { fake, kit } = await rig();
  const start = await kit.startSilentCheck(new Request(PRODUCT + "/"), { returnTo: "/deep/page" });
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(start.headers.get("location")));
  assert.equal(atFake.status, 302);
  const done = await kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } }));
  assert.equal(done.silent, true);
  assert.equal(done.signedIn, true);
  assert.equal(done.identity.sub, "fake-person-1");
  const html = await done.redirect.text();
  assert.match(html, /memberspark:sign-in-complete/);
  assert.match(html, /window\.parent\.postMessage/);
  assert.doesNotMatch(html, /window\.close/);
  assert.doesNotMatch(html, /window\.opener/);
});

test("a login_required answer returns the sign-in-required word for the parent, with no identity", async () => {
  // #902's standing rule: a test for a protocol boundary
  // consumes what the other side actually emits. This case
  // used to hand-build the return — and supplied iss by
  // hand, which is why it passed while the centre's real
  // redirect carried none and died on the kit's issuer
  // refusal. It now drives the chain: the kit's start, the
  // fake's authorize answering as the centre answers (its
  // seeded silent answer carries the emitted parameters,
  // pinned on the centre's side by the service test), and
  // the kit's callback on that return's own address.
  const { fake, kit } = await rig();
  fake.seedSilent({ signedIn: false, storageAccess: "granted" });
  const start = await kit.startSilentCheck(new Request(PRODUCT + "/"), { returnTo: "/deep/page" });
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(start.headers.get("location")));
  assert.equal(atFake.status, 302);
  const back = new URL(atFake.headers.get("location"));
  assert.equal(back.searchParams.get("error"), "login_required");
  assert.equal(back.searchParams.get("iss"), fake.issuer);
  const done = await kit.callback(new Request(back.toString(), { headers: { cookie } }));
  assert.equal(done.silent, true);
  assert.equal(done.signedIn, false);
  assert.equal(done.identity, undefined);
  const html = await done.redirect.text();
  assert.match(html, /memberspark:sign-in-required/);
  assert.match(html, /window\.parent\.postMessage/);
  assert.doesNotMatch(html, /window\.close/);
});

test("the router serves the silent start address", async () => {
  const { kit } = await rig();
  const res = await kit.route(new Request(PRODUCT + ROUTES.silent + "?returnTo=/deep/page"));
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.searchParams.get("prompt"), "none");
});

// The page-side checker: fake powers in the popup powers'
// family — a frame power instead of the open power, the same
// listen powers, the same timer power for the no-answer bound.
function pageRig(kit) {
  const heard = { fn: null };
  const timers = new Set();
  const frames = [];
  const page = kit.silentForBrowser({
    frame: (address) => {
      const f = { address, removed: false };
      frames.push(f);
      return () => { f.removed = true; };
    },
    addMessageListener: (fn) => { heard.fn = fn; return () => { heard.fn = null; }; },
    every: (ms, fn) => { const t = { fn }; timers.add(t); return () => { timers.delete(t); }; },
  });
  const tick = (n = 1) => { for (let i = 0; i < n; i++) for (const t of [...timers]) t.fn(); };
  return { page, heard, timers, frames, tick };
}

function wired(calls) {
  return {
    returnTo: "/deep/page",
    onSignedIn: (rt) => calls.push("in:" + rt),
    onSignedOut: () => calls.push("out"),
    onNoAnswer: () => calls.push("none"),
  };
}

test("the checker frames the silent start and answers signed-in on the completion word", async () => {
  const { kit } = await rig();
  const { page, heard, timers, frames } = pageRig(kit);
  const calls = [];
  page.checkSignedIn(wired(calls));
  assert.equal(frames.length, 1);
  const framed = new URL(frames[0].address);
  assert.equal(framed.origin + framed.pathname, PRODUCT + ROUTES.silent);
  assert.equal(framed.searchParams.get("returnTo"), "/deep/page");
  // A word from a foreign origin is not heard.
  heard.fn({ origin: "https://elsewhere.example.test", data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  assert.deepEqual(calls, []);
  heard.fn({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  assert.deepEqual(calls, ["in:/deep/page"]);
  assert.equal(frames[0].removed, true);
  assert.equal(heard.fn, null);
  assert.equal(timers.size, 0);
});

test("the checker answers signed-out on the sign-in-required word", async () => {
  const { kit } = await rig();
  const { page, heard, frames } = pageRig(kit);
  const calls = [];
  page.checkSignedIn(wired(calls));
  heard.fn({ origin: PRODUCT, data: { type: SILENT_REQUIRED_TYPE } });
  assert.deepEqual(calls, ["out"]);
  assert.equal(frames[0].removed, true);
  assert.equal(heard.fn, null);
});

test("the checker answers no-answer when the bound passes with no word heard", async () => {
  const { kit } = await rig();
  const { page, timers, frames, tick } = pageRig(kit);
  const calls = [];
  page.checkSignedIn(wired(calls));
  tick(25);
  assert.deepEqual(calls, ["none"]);
  assert.equal(frames[0].removed, true);
  assert.equal(timers.size, 0);
  // And it does not fire again.
  tick(25);
  assert.deepEqual(calls, ["none"]);
});

test("a failed word answers no-answer, never signed-out", async () => {
  const { kit } = await rig();
  const { page, heard } = pageRig(kit);
  const calls = [];
  page.checkSignedIn(wired(calls));
  heard.fn({ origin: PRODUCT, data: { type: "memberspark:sign-in-failed" } });
  assert.deepEqual(calls, ["none"]);
});
