// #265: closing the sign-in pop-up by hand ended nothing. The
// opener registered a listener for the completion word and
// removed it only when a word arrived or a new attempt superseded
// it; nothing watched the pop-up window, so a closed pop-up left
// the page listening forever, with no outcome the page could
// answer.
//
// The opener now watches its own pop-up: a closed-state poll runs
// while the attempt stands, through an `every` timer power in the
// same family as the open/listen powers (forBrowserFromWindow
// binds it from the page's window; the ambient timers are the
// default where no power is handed in). A window that reads
// closed with no word heard settles the attempt — listener
// removed, watch stopped — and answers the new onAbandoned
// callback: the attempt ended as an abandonment, a different fact
// from the door decline (#359's onCancelled, proved by its word)
// and from a failure. Entry 147's rule stands throughout: a close
// posts no word and none is waited for; the watch reads the
// window's closed state, a local fact.
// Run: node --test kit/test/popup-abandoned-265.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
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

// A page whose timers the test drives by hand: `every` collects
// the tick instead of running it, and tick() fires what stands.
// open() hands back the queued fake windows in order, so a test
// can stand two attempts' pop-ups side by side.
function pageRig(kit, wins) {
  const heard = { fn: null };
  const timers = new Set();
  const queue = [...wins];
  const page = kit.forBrowser({
    open: () => queue.shift(),
    addMessageListener: (fn) => { heard.fn = fn; return () => { heard.fn = null; }; },
    canPopup: () => true,
    every: (ms, fn) => { const t = { fn }; timers.add(t); return () => { timers.delete(t); }; },
  });
  const tick = () => { for (const t of [...timers]) t.fn(); };
  return { page, heard, timers, tick };
}

function wired(calls) {
  return {
    returnTo: "/deep/page",
    onDone: () => calls.push("done"),
    onFailed: () => calls.push("failed"),
    onCancelled: () => calls.push("cancelled"),
    onAbandoned: () => calls.push("abandoned"),
  };
}

test("a pop-up closed by hand settles the attempt as abandoned — listener gone, watch stopped, exactly once", async () => {
  const kit = await rig();
  const win = { closed: false };
  const { page, heard, timers, tick } = pageRig(kit, [win]);
  const calls = [];
  const answer = page.signIn(wired(calls));
  assert.equal(answer.mode, "popup");
  // While the attempt stands, the watch stands with it.
  assert.equal(timers.size, 1);
  tick();
  assert.deepEqual(calls, []);
  // The person closes the window. No word is posted by anyone.
  win.closed = true;
  tick();
  assert.deepEqual(calls, ["abandoned"]);
  assert.equal(heard.fn, null);
  assert.equal(timers.size, 0);
  // And it does not fire again.
  tick();
  assert.deepEqual(calls, ["abandoned"]);
});

test("completion heard first: the watch stops with the word, and the window's later close is not an abandonment", async () => {
  const kit = await rig();
  const win = { closed: false };
  const { page, heard, timers, tick } = pageRig(kit, [win]);
  const calls = [];
  page.signIn(wired(calls));
  assert.equal(timers.size, 1);
  heard.fn({ origin: PRODUCT, data: { type: "memberspark:sign-in-complete", returnTo: "/deep/page" } });
  assert.deepEqual(calls, ["done"]);
  assert.equal(timers.size, 0);
  // The callback page closes the pop-up after posting, as it does.
  win.closed = true;
  tick();
  assert.deepEqual(calls, ["done"]);
});

test("a decline heard first answers the decline, never an abandonment, when the window then closes", async () => {
  const kit = await rig();
  const win = { closed: false };
  const { page, heard, timers, tick } = pageRig(kit, [win]);
  const calls = [];
  page.signIn(wired(calls));
  assert.equal(timers.size, 1);
  heard.fn({ origin: PRODUCT, data: { type: "memberspark:sign-in-cancelled" } });
  assert.deepEqual(calls, ["cancelled"]);
  assert.equal(timers.size, 0);
  win.closed = true;
  tick();
  assert.deepEqual(calls, ["cancelled"]);
});

test("a failure heard first answers the failure, never an abandonment, when the window then closes", async () => {
  const kit = await rig();
  const win = { closed: false };
  const { page, heard, timers, tick } = pageRig(kit, [win]);
  const calls = [];
  page.signIn(wired(calls));
  assert.equal(timers.size, 1);
  heard.fn({ origin: PRODUCT, data: { type: "memberspark:sign-in-failed" } });
  assert.deepEqual(calls, ["failed"]);
  assert.equal(timers.size, 0);
  win.closed = true;
  tick();
  assert.deepEqual(calls, ["failed"]);
});

test("a superseded attempt's watch dies with it: its window closing later abandons nothing", async () => {
  const kit = await rig();
  const winA = { closed: false };
  const winB = { closed: false };
  const { page, timers, tick } = pageRig(kit, [winA, winB]);
  const calls = [];
  page.signIn({ ...wired(calls), returnTo: "/stale/path" });
  page.signIn({ ...wired(calls), returnTo: "/fresh/path" });
  // Only the live attempt's watch stands (#212's one live attempt).
  assert.equal(timers.size, 1);
  winA.closed = true;
  tick();
  assert.deepEqual(calls, []);
  // The live attempt's own close still answers.
  winB.closed = true;
  tick();
  assert.deepEqual(calls, ["abandoned"]);
});

test("a manual close with no onAbandoned wired still settles the attempt", async () => {
  const kit = await rig();
  const win = { closed: false };
  const { page, heard, timers, tick } = pageRig(kit, [win]);
  page.signIn({ returnTo: "/deep/page", onDone: () => {} });
  assert.equal(timers.size, 1);
  win.closed = true;
  tick();
  assert.equal(heard.fn, null);
  assert.equal(timers.size, 0);
});

test("a window that stays open across many ticks abandons nothing", async () => {
  const kit = await rig();
  const win = { closed: false };
  const { page, timers, tick } = pageRig(kit, [win]);
  const calls = [];
  page.signIn(wired(calls));
  for (let i = 0; i < 5; i++) tick();
  assert.deepEqual(calls, []);
  assert.equal(timers.size, 1);
});

test("a window that never opens starts no watch — the blocked road is unchanged", async () => {
  const kit = await rig();
  const timers = new Set();
  const page = kit.forBrowser({
    open: () => null,
    addMessageListener: (fn) => () => {},
    canPopup: () => true,
    every: (ms, fn) => { const t = { fn }; timers.add(t); return () => { timers.delete(t); }; },
  });
  const calls = [];
  const answer = page.signIn({ ...wired(calls), onBlocked: () => calls.push("blocked") });
  assert.equal(answer.mode, "redirect");
  assert.deepEqual(calls, ["blocked"]);
  assert.equal(timers.size, 0);
});

test("a context that cannot pop up starts no watch — the full-page road is unchanged", async () => {
  const kit = await rig();
  let opened = false;
  const timers = new Set();
  const page = kit.forBrowser({
    open: () => { opened = true; return { closed: false }; },
    addMessageListener: (fn) => () => {},
    canPopup: () => false,
    every: (ms, fn) => { const t = { fn }; timers.add(t); return () => { timers.delete(t); }; },
  });
  const answer = page.signIn(wired([]));
  assert.equal(answer.mode, "redirect");
  assert.equal(opened, false);
  assert.equal(timers.size, 0);
});

test("with no timer power handed in, the ambient watch still settles a manual close", async () => {
  const kit = await rig();
  const win = { closed: false };
  const heard = { fn: null };
  const page = kit.forBrowser({
    open: () => win,
    addMessageListener: (fn) => { heard.fn = fn; return () => { heard.fn = null; }; },
    canPopup: () => true,
  });
  let abandoned = 0;
  page.signIn({ returnTo: "/deep/page", onDone: () => {}, onAbandoned: () => { abandoned += 1; } });
  win.closed = true;
  const deadline = Date.now() + 3000;
  while (abandoned === 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(abandoned, 1);
  assert.equal(heard.fn, null);
});

// The real-browser part: the genuine kit in Chromium, a real
// pop-up opened and then closed the way a person closes it. While
// the pop-up stands open, no abandonment may fire; once it is
// closed, the opener's attempt ends as an abandonment. Skips
// itself where no Chromium + playwright-core rig is at hand.
async function chromiumRig() {
  const pwDir = path.join(process.env.HOME, "workspace/tools/playwright");
  const cache = path.join(process.env.HOME, ".cache/ms-playwright");
  if (!fs.existsSync(path.join(pwDir, "node_modules/playwright-core"))) return null;
  const builds = fs.existsSync(cache)
    ? fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort()
    : [];
  if (!builds.length) return null;
  const exe = path.join(cache, builds[builds.length - 1], "chrome-linux64/chrome");
  if (!fs.existsSync(exe)) return null;
  const require = createRequire(path.join(pwDir, "probe.cjs"));
  const { chromium } = require("playwright-core");
  return { chromium, exe };
}

test("in a real browser, closing the pop-up by hand ends the opener's attempt as an abandonment", async (t) => {
  const rigInfo = await chromiumRig();
  if (!rigInfo) { t.skip("no Chromium rig on this machine"); return; }
  const kitSource = fs.readFileSync(new URL("../memberspark.js", import.meta.url), "utf8");
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    if (req.url === "/kit.js") {
      res.setHeader("content-type", "text/javascript");
      res.end(kitSource);
      return;
    }
    res.end(`<!doctype html><title>opener</title><script type="module">
      import { createMemberSparkBrowserKit } from "/kit.js";
      window.__abandoned = 0;
      const kit = createMemberSparkBrowserKit({ clientId: "rig", redirectUri: location.origin + "/auth/callback" });
      window.__signIn = () => kit.signIn({ returnTo: "/", onDone: () => {}, onAbandoned: () => { window.__abandoned += 1; } });
    </script>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const browser = await rigInfo.chromium.launch({ executablePath: rigInfo.exe, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const [popup] = await Promise.all([
      page.waitForEvent("popup", { timeout: 8000 }),
      page.evaluate(() => window.__signIn()),
    ]);
    // Control: while the pop-up stands open — well past two poll
    // ticks — the attempt must still stand.
    await page.waitForTimeout(1300);
    assert.equal(await page.evaluate(() => window.__abandoned), 0);
    await popup.close();
    await page.waitForFunction(() => window.__abandoned === 1, null, { timeout: 5000 });
    // And exactly once.
    await page.waitForTimeout(1300);
    assert.equal(await page.evaluate(() => window.__abandoned), 1);
  } finally {
    await browser.close();
    server.close();
  }
});
