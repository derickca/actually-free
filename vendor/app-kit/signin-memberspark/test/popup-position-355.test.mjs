// #355: the pop-up door must open centred over the window the
// person is using. The kit used to hand the browser a features
// string with size only ("popup=yes,width=480,height=640"), so the
// browser placed the window by its own rule — cascade, last
// position, another display — and the door landed far from the
// click, as the owner found in use.
//
// The opener now takes a `geometry` power: a read of the opener
// window's own screen position and outer size, plus the available
// rect of the screen it sits on. At open time the kit centres the
// 480x640 door over the opener, clamps the result inside that
// available rect, and passes left/top with the size. Callers who
// hand no geometry power (or whose read abstains) keep the size-only
// string exactly as before.
//
// Browser placement remains a request: a browser may adjust it
// (user settings, OS tiling, headless shells). What this check pins
// is the request the kit makes from the opener's real geometry —
// the browser part below drives the real kit in Chromium from an
// opener window at a known offset and reads back both the features
// the kit handed the genuine window.open and the pop-up that
// actually opened (its size is honoured exactly).
// Run: node --test kit/test/popup-position-355.test.mjs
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

function featuresOf(opened) {
  const out = {};
  for (const part of opened.features.split(",")) {
    const [k, v] = part.split("=");
    const n = Number(v);
    out[k.trim()] = v !== undefined && !Number.isNaN(n) ? n : v;
  }
  return out;
}

// Open one sign-in through the fake powers and return what the
// opener handed window.open.
async function openWith(powers) {
  const kit = await rig();
  let opened = null;
  const page = kit.forBrowser({
    open: (url, name, features) => { opened = { url, name, features }; return { closed: false }; },
    addMessageListener: () => {},
    ...powers,
  });
  const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {} });
  return { answer, opened };
}

test("the door is asked to open centred over the opener window", async () => {
  // Opener at (300,150), 1000x700, on a 1920x1080 screen: the
  // opener's centre is (800,500), so the 480x640 door's corner is
  // (800-240, 500-320) = (560,180).
  const { answer, opened } = await openWith({
    geometry: () => ({ left: 300, top: 150, width: 1000, height: 700, availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080 }),
  });
  assert.equal(answer.mode, "popup");
  const f = featuresOf(opened);
  assert.equal(f.popup, "yes");
  assert.equal(f.width, 480);
  assert.equal(f.height, 640);
  assert.equal(f.left, 560);
  assert.equal(f.top, 180);
});

test("centring holds on a second display: the offset is the opener's own screen's", async () => {
  // Opener on a second display whose available rect starts at
  // x=1920: opener at (2220,150), 1000x700. Centre (2720,500);
  // the door's corner is (2480,180) — on that display, not the
  // first one's.
  const { opened } = await openWith({
    geometry: () => ({ left: 2220, top: 150, width: 1000, height: 700, availLeft: 1920, availTop: 0, availWidth: 1920, availHeight: 1080 }),
  });
  const f = featuresOf(opened);
  assert.equal(f.left, 2480);
  assert.equal(f.top, 180);
});

test("an opener near the screen's edge clamps the door inside the available space", async () => {
  // Opener hugging the right and bottom edges: unclamped centring
  // would put the corner at (1660,710), past the 1920x1080 screen.
  // The door must sit at (1920-480, 1080-640) = (1440,440).
  const { opened } = await openWith({
    geometry: () => ({ left: 1700, top: 800, width: 400, height: 300, availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080 }),
  });
  const f = featuresOf(opened);
  assert.equal(f.left, 1440);
  assert.equal(f.top, 440);
});

test("a geometry read that abstains keeps the size-only request, unchanged", async () => {
  const { answer, opened } = await openWith({ geometry: () => null });
  assert.equal(answer.mode, "popup");
  assert.equal(opened.features, "popup=yes,width=480,height=640");
});

test("no geometry power at all keeps the size-only request, unchanged", async () => {
  const { answer, opened } = await openWith({});
  assert.equal(answer.mode, "popup");
  assert.equal(opened.features, "popup=yes,width=480,height=640");
});

test("a half-readable geometry read abstains rather than guessing a position", async () => {
  const { opened } = await openWith({
    geometry: () => ({ left: 300, top: 150, width: NaN, height: 700, availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080 }),
  });
  assert.equal(opened.features, "popup=yes,width=480,height=640");
});

test("the #356 guard stands: a context that cannot pop up opens no window, position or not", async () => {
  const kit = await rig();
  let opened = null;
  const page = kit.forBrowser({
    open: (url, name, features) => { opened = { url, name, features }; return { closed: false }; },
    addMessageListener: () => {},
    canPopup: () => false,
    geometry: () => ({ left: 300, top: 150, width: 1000, height: 700, availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080 }),
  });
  const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {} });
  assert.equal(answer.mode, "redirect");
  assert.equal(opened, null);
});

test("the blocked fallback stands: a window that does not open still answers the full-page road", async () => {
  const kit = await rig();
  let blockedWords = null;
  const page = kit.forBrowser({
    open: () => null,
    addMessageListener: () => {},
    geometry: () => ({ left: 300, top: 150, width: 1000, height: 700, availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080 }),
    canPopup: () => true,
  });
  const answer = page.signIn({ returnTo: "/deep/page", onDone: () => {}, onBlocked: (words) => { blockedWords = words; } });
  assert.equal(answer.mode, "redirect");
  assert.ok(blockedWords);
});

// The real-browser part: the genuine kit, in Chromium, from an
// opener window standing at a known offset. The features captured
// are the ones the kit hands the genuine window.open (the capture
// delegates, so a real pop-up opens — its 480x640 size is measured
// back through CDP). Where the browser finally sets the window is
// the browser's own policy and is NOT asserted: headless Chromium
// demonstrably overrides a requested left/top (probe recorded on
// #355), which is exactly the stated limit of any placement
// request. Skips itself where no Chromium + playwright-core rig is
// at hand (the kit suite runs in places without a browser).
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

test("in a real browser the kit asks for the centre of the opener's real geometry, and a real pop-up opens at the asked size", async (t) => {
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
      window.__asked = null;
      const realOpen = window.open.bind(window);
      window.open = (url, name, features) => { window.__asked = features; return realOpen(url, name, features); };
      const kit = createMemberSparkBrowserKit({ clientId: "rig", redirectUri: location.origin + "/auth/callback" });
      window.__signIn = () => kit.signIn({ returnTo: "/", onDone: () => {} });
    </script>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const browser = await rigInfo.chromium.launch({
    executablePath: rigInfo.exe,
    args: ["--window-position=300,150", "--window-size=1000,700", "--no-sandbox"],
  });
  try {
    // A 1920x1080 screen with a 1000x700 opener standing at
    // (300,150): the centred corner (560,180) sits clear of every
    // clamp, so this case proves centring itself, not the clamp.
    const context = await browser.newContext({
      screen: { width: 1920, height: 1080 },
      viewport: { width: 1000, height: 700 },
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const openerGeo = await page.evaluate(() => ({
      x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight,
      al: window.screen.availLeft, at: window.screen.availTop,
      aw: window.screen.availWidth, ah: window.screen.availHeight,
    }));
    // The opener really stands at the offset this rig launched it
    // at — otherwise the geometry below proves nothing.
    assert.equal(openerGeo.x, 300);
    assert.equal(openerGeo.y, 150);
    const [popup] = await Promise.all([
      page.waitForEvent("popup", { timeout: 8000 }),
      page.evaluate(() => window.__signIn()),
    ]);
    const asked = await page.evaluate(() => window.__asked);
    assert.ok(asked, "the kit handed the genuine window.open a features string");
    const f = featuresOf({ features: asked });
    const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
    const wantLeft = clamp(Math.round(openerGeo.x + (openerGeo.w - 480) / 2),
      openerGeo.al, openerGeo.al + openerGeo.aw - 480);
    const wantTop = clamp(Math.round(openerGeo.y + (openerGeo.h - 640) / 2),
      openerGeo.at, openerGeo.at + openerGeo.ah - 640);
    assert.equal(f.left, wantLeft, `asked left ${f.left}, opener centre wants ${wantLeft}`);
    assert.equal(f.top, wantTop, `asked top ${f.top}, opener centre wants ${wantTop}`);
    await popup.waitForLoadState().catch(() => {});
    const session = await popup.context().newCDPSession(popup);
    const { windowId } = await session.send("Browser.getWindowForTarget");
    const { bounds } = await session.send("Browser.getWindowBounds", { windowId });
    assert.equal(bounds.width, 480);
    assert.equal(bounds.height, 640);
    await session.detach();
  } finally {
    await browser.close();
    server.close();
  }
});
