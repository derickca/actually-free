// #327, kit side: a declined sign-in is not a failure, a failed pop-up
// journey tells its opener, the blocked pop-up announces itself, and
// the shared problem page carries the ruled pattern for products that
// do not supply their own. Run: node --test kit/test/error-327.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  createMemberSparkKit, createMemberSparkBrowserKit,
  POPUP_FAILED_TYPE, WORDS, signInProblemPage,
} from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT,
    issuer: fake.issuer, apiBase: fake.issuer + "/api/v1",
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}
const flowCookie = (flow) =>
  "__Host-ms_state=" + Buffer.from(JSON.stringify(flow)).toString("base64url");
const callbackReq = (fake, params, flow) => new Request(REDIRECT + "?" + new URLSearchParams(params), {
  headers: { cookie: flowCookie(flow) },
});

test("consent declined in a pop-up: the callback page posts the cancelled word, then closes (#359/#364)", async () => {
  const { fake, kit } = await rig();
  const flow = { state: "s1", nonce: "n1", verifier: "v1", path: "/boards", mode: "popup" };
  const out = await kit.callback(callbackReq(fake,
    { iss: fake.issuer, state: "s1", error: "access_denied" }, flow));
  assert.equal(out.cancelled, true);
  assert.equal(out.identity, undefined);
  const body = await out.redirect.text();
  // The word is posted by THIS page, at the product's own origin —
  // the only sender the opener's listener can hear. The door sends
  // the pop-up window here; it never posts the word itself.
  assert.match(body, /postMessage/);
  assert.match(body, /memberspark:sign-in-cancelled/);
  assert.match(body, /window\.close\(\)/);
  assert.doesNotMatch(body, /sign-in-complete/);
  assert.doesNotMatch(body, /sign-in-failed/);
});

test("a refused pop-up journey: the callback page posts the failed word, then closes (#359/#364)", async () => {
  const { fake, kit } = await rig();
  const flow = { state: "s1", nonce: "n1", verifier: "v1", path: "/boards", mode: "popup" };
  const out = await kit.callback(callbackReq(fake,
    { iss: fake.issuer, state: "s1", error: "server_error" }, flow));
  assert.equal(out.failed, true);
  assert.equal(out.cancelled, undefined);
  const body = await out.redirect.text();
  assert.match(body, /postMessage/);
  assert.match(body, /memberspark:sign-in-failed/);
  assert.match(body, /window\.close\(\)/);
  assert.doesNotMatch(body, /sign-in-complete/);
});

test("a refused full-page journey still throws for the caller's problem page", async () => {
  const { fake, kit } = await rig();
  const flow = { state: "s1", nonce: "n1", verifier: "v1", path: "/boards" };
  await assert.rejects(
    kit.callback(callbackReq(fake,
      { iss: fake.issuer, state: "s1", error: "server_error" }, flow)),
    /sign-in was refused: server_error/);
});

test("consent declined on a full-page journey redirects to the start page", async () => {
  const { fake, kit } = await rig();
  const flow = { state: "s1", nonce: "n1", verifier: "v1", path: "/boards" };
  const out = await kit.callback(callbackReq(fake,
    { iss: fake.issuer, state: "s1", error: "access_denied" }, flow));
  assert.equal(out.cancelled, true);
  assert.equal(out.redirect.status, 302);
  assert.equal(out.redirect.headers.get("location"), "/boards");
});

test("the failure word and the shared problem page carry the ruled pattern", () => {
  assert.equal(POPUP_FAILED_TYPE, "memberspark:sign-in-failed");
  assert.match(WORDS.signInFailed, /looking into it/);
  assert.match(WORDS.popupBlocked, /blocked the sign-in window/);
  const page = signInProblemPage({ productName: "FundingSpark", homeUrl: "https://fundingspark.ca/" });
  assert.match(page, /We're looking into the problem for you\./);
  assert.match(page, />FundingSpark<\/a>/);
  assert.doesNotMatch(page, /Back to|Try again|Reference:/);
});

test("the browser kit hears the failure word and calls onFailed", async () => {
  const listeners = [];
  const browser = createMemberSparkBrowserKit({ clientId: "testproduct", redirectUri: REDIRECT });
  const page = browser.forBrowser({
    open: () => ({}),
    addMessageListener: (fn) => { listeners.push(fn); return () => {}; },
    removeMessageListener: () => {},
  });
  let failed = 0;
  const out = page.signIn({ returnTo: "/boards", onFailed: () => { failed += 1; } });
  assert.equal(out.mode, "popup");
  for (const fn of listeners) fn({ origin: PRODUCT, data: { type: POPUP_FAILED_TYPE } });
  assert.equal(failed, 1);
});

test("a blocked pop-up announces itself before the page leaves", async () => {
  const browser = createMemberSparkBrowserKit({ clientId: "testproduct", redirectUri: REDIRECT });
  const page = browser.forBrowser({
    open: () => null,
    addMessageListener: () => () => {},
    removeMessageListener: () => {},
  });
  const notes = [];
  const out = page.signIn({ returnTo: "/boards", onBlocked: (note) => notes.push(note) });
  assert.equal(out.mode, "redirect");
  assert.equal(notes.length, 1);
  assert.match(notes[0], /blocked the sign-in window/);
});
