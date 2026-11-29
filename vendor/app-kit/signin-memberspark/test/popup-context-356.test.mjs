// #356: the kit opener must not attempt a pop-up where a pop-up
// cannot work — a plain phone browser tab, an installed app's
// context, or an in-app web view. In those contexts the start takes
// the full-page road instead: the same { mode: "redirect", url }
// answer the blocked case returns, with no window opened. A desktop
// start still pops up. (Site standard Part 11 Part A; Spec 7, the
// pop-up door shape.)
// Run: node --test kit/test/popup-context-356.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit, createMemberSparkBrowserKit } from "../memberspark.js";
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

test("a start whose context cannot work as a pop-up takes the full-page road, opening no window", async () => {
  const kit = await rig();
  let opened = null;
  const page = kit.forBrowser({
    open: (url, name, features) => { opened = { url, name, features }; return { closed: false }; },
    addMessageListener: () => {},
    canPopup: () => false,
  });
  const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {} });
  assert.equal(answer.mode, "redirect");
  assert.equal(opened, null);
  const url = new URL(answer.url);
  assert.equal(url.origin, PRODUCT);
  assert.equal(url.pathname, "/auth/memberspark/popup");
  assert.equal(url.searchParams.get("returnTo"), "/deep/page");
});

test("a start whose context can work as a pop-up still pops up", async () => {
  const kit = await rig();
  let opened = null;
  const page = kit.forBrowser({
    open: (url, name, features) => { opened = { url, name, features }; return { closed: false }; },
    addMessageListener: () => {},
    canPopup: () => true,
  });
  const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {} });
  assert.equal(answer.mode, "popup");
  assert.ok(opened);
});

// The page-safe factory reads the context from the page's own
// window: matchMedia answers and the browser identity.
function fakeWindow({ ua, media = {}, navStandalone = false }) {
  const win = {
    heard: null,
    opened: null,
    navigator: { userAgent: ua, standalone: navStandalone },
    matchMedia: (q) => ({ matches: Boolean(media[q]), media: q }),
    open(url, name, features) { win.opened = { url, name, features }; return { closed: false }; },
    addEventListener(kind, fn) { if (kind === "message") win.heard = fn; },
    removeEventListener(kind, fn) { if (kind === "message" && win.heard === fn) win.heard = null; },
  };
  return win;
}

const PIXEL_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.4 Mobile Safari/537.36";
const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.4 Safari/537.36";

async function factoryAnswer(win) {
  globalThis.window = win;
  try {
    const page = createMemberSparkBrowserKit({ clientId: "testproduct", redirectUri: REDIRECT });
    return { answer: page.signIn({ returnTo: "/deep/page", onDone: () => {} }), win };
  } finally {
    delete globalThis.window;
  }
}

test("the page-safe factory: a plain phone browser tab takes the full-page road", async () => {
  const { answer, win } = await factoryAnswer(fakeWindow({
    ua: PIXEL_UA,
    media: { "(pointer: coarse)": true, "(max-width: 640px)": true },
  }));
  assert.equal(answer.mode, "redirect");
  assert.equal(win.opened, null);
});

test("the page-safe factory: a desktop browser still pops up", async () => {
  const { answer, win } = await factoryAnswer(fakeWindow({ ua: DESKTOP_UA }));
  assert.equal(answer.mode, "popup");
  assert.ok(win.opened);
});

test("the page-safe factory: an installed app's context takes the full-page road", async () => {
  const { answer, win } = await factoryAnswer(fakeWindow({
    ua: DESKTOP_UA,
    media: { "(display-mode: standalone)": true },
  }));
  assert.equal(answer.mode, "redirect");
  assert.equal(win.opened, null);
});

test("the page-safe factory: an Android web view takes the full-page road", async () => {
  const { answer, win } = await factoryAnswer(fakeWindow({
    ua: "Mozilla/5.0 (Linux; Android 14; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.4 Mobile Safari/537.36",
  }));
  assert.equal(answer.mode, "redirect");
  assert.equal(win.opened, null);
});
