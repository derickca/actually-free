// #356 (widened, bridge Entries 112/147): a pop-up decline must be
// TOLD to the opener — the centre posts memberspark:sign-in-cancelled
// and the kit answers it through the new onCancelled callback. The
// word proves a decline; its absence proves nothing — a window the
// browser, the OS or a crash closes posts nothing, and the product's
// unknown-case handling stands untouched. The word rides the same
// origin gate as completion: the same word from any other origin is
// refused, so no third-party page can silence a real failure.
// Run: node --test kit/test/popup-cancelled-356.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  return createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT,
    issuer: fake.issuer, apiBase: fake.issuer + "/api/v1", fetch: fake.fetch,
  });
}

function pageWith(kit, heard) {
  return kit.forBrowser({
    open: () => ({ closed: false }),
    addMessageListener: (fn) => { heard.fn = fn; return () => { heard.fn = null; }; },
    canPopup: () => true,
  });
}

test("a decline word from the kit's own origin answers onCancelled, not onFailed or onDone", async () => {
  const kit = await rig();
  const heard = {};
  const calls = [];
  const page = pageWith(kit, heard);
  page.signIn({
    returnTo: "/deep/page",
    onDone: () => calls.push("done"),
    onFailed: () => calls.push("failed"),
    onCancelled: () => calls.push("cancelled"),
  });
  heard.fn({ origin: PRODUCT, data: { type: "memberspark:sign-in-cancelled" } });
  assert.deepEqual(calls, ["cancelled"]);
});

test("a decline word from any other origin is refused — nothing answers", async () => {
  const kit = await rig();
  const heard = {};
  const calls = [];
  const page = pageWith(kit, heard);
  page.signIn({
    returnTo: "/deep/page",
    onDone: () => calls.push("done"),
    onFailed: () => calls.push("failed"),
    onCancelled: () => calls.push("cancelled"),
  });
  heard.fn({ origin: "https://stranger.example.test", data: { type: "memberspark:sign-in-cancelled" } });
  assert.deepEqual(calls, []);
});

test("the door's own origin is refused for both words — the gate is not widened (#364)", async () => {
  const kit = await rig();
  const heard = {};
  const calls = [];
  const page = pageWith(kit, heard);
  page.signIn({
    returnTo: "/deep/page",
    onDone: () => calls.push("done"),
    onFailed: () => calls.push("failed"),
    onCancelled: () => calls.push("cancelled"),
  });
  // Production's shape before the #364 fix: the door posted both
  // words from MemberSpark's host (the fake's issuer origin here).
  // A page on that origin must not be able to silence a product's
  // failure — the words are only ever heard from the product's own
  // callback page, which is why the door routes the window there.
  const fake = await fakeMemberSpark();
  heard.fn({ origin: fake.issuer, data: { type: "memberspark:sign-in-cancelled" } });
  heard.fn({ origin: fake.issuer, data: { type: "memberspark:sign-in-failed" } });
  assert.deepEqual(calls, []);
});

test("a decline with no onCancelled wired changes nothing — the attempt still settles", async () => {
  const kit = await rig();
  const heard = {};
  const page = pageWith(kit, heard);
  page.signIn({ returnTo: "/deep/page", onDone: () => {} });
  heard.fn({ origin: PRODUCT, data: { type: "memberspark:sign-in-cancelled" } });
  assert.equal(heard.fn, null);
});
