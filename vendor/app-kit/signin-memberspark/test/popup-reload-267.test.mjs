// #267: reloading or leaving the product page while its sign-in
// pop-up stands open must not lose the completion. The completion
// word is posted to the opener WINDOW, but the listener lived in
// the opener DOCUMENT — a reload destroyed it, the word posted
// into a void, the pop-up closed, and the page went on showing
// signed out while the product's session cookie stood valid.
//
// The recovery has two halves, both pinned here:
//  - A standing hearing: the page-side opener gains `resume()`,
//    which arms the same origin-gated listener signIn uses,
//    without opening a window. A page that loads (or reloads, or
//    is navigated back to) while a journey from this browser may
//    be in flight arms it, and a completion landing afterwards is
//    heard by the document now standing.
//  - A completion marker: callback()'s pop-up completion also
//    sets a script-readable cookie at the product's origin
//    (__Host-ms_completed, the return path and the moment, no
//    identity, five minutes). A completion that landed while no
//    document stood to hear it leaves that trace; resume() reads
//    it on arming, clears it, and fires onDone once — an honest
//    recovery, because the session the product made at callback
//    time genuinely stands behind it. A listener that hears the
//    word itself clears the marker, so one completion is never
//    recovered twice. The flow cookie stays HttpOnly throughout:
//    no script-readable place holds the journey's secrets.
//
// The browser part drives the genuine kit on both halves in
// Chromium — a real opener reload, a real navigation away and
// back, and a completion landing in the reload gap — against the
// fake MemberSpark served over HTTP, held at a door page so the
// journey can be interrupted mid-flight.
// Run: node --test kit/test/popup-reload-267.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createMemberSparkKit, createMemberSparkBrowserKit, POPUP_COMPLETE_TYPE } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";
const MARKER = "__Host-ms_completed";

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

function setCookies(res) {
  return typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
}

// Drive one pop-up journey through the fake and return the
// callback's answer.
async function popupJourney(kit, fake, { returnTo = "/deep/page" } = {}) {
  const start = await kit.startPopupSignIn(
    new Request(PRODUCT + "/auth/memberspark/popup?returnTo=" + encodeURIComponent(returnTo)));
  const cookie = setCookies(start).map((c) => c.split(";")[0]).join("; ");
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  return kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } }));
}

// A cookie jar standing in for document.cookie, plus the message
// listener slot, as forBrowser powers.
function jarPage(kit, jar) {
  const heard = {};
  const page = kit.forBrowser({
    open: () => ({ closed: false }),
    addMessageListener: (fn) => { heard.fn = fn; return () => { heard.fn = null; }; },
    canPopup: () => true,
    readCookie: (name) => (jar.has(name) ? jar.get(name) : null),
    writeCookie: (str) => {
      const [pair, ...attrs] = str.split(";").map((s) => s.trim());
      const at = pair.indexOf("=");
      const name = pair.slice(0, at), value = pair.slice(at + 1);
      if (attrs.some((a) => /^max-age=0$/i.test(a))) jar.delete(name);
      else jar.set(name, value);
    },
  });
  return { page, heard };
}

function markerValue(returnTo) {
  const json = JSON.stringify({ returnTo, at: Math.floor(Date.now() / 1000) });
  return Buffer.from(json, "utf8").toString("base64url");
}

// ---- the marker: callback leaves a script-readable trace ----

test("a pop-up completion sets the completion marker beside the cleared flow cookie", async () => {
  const { fake, kit } = await rig();
  const done = await popupJourney(kit, fake);
  assert.equal(done.identity.sub, "person-1");
  const cookies = setCookies(done.redirect);
  const marker = cookies.find((c) => c.startsWith(MARKER + "="));
  assert.ok(marker, "the completion marker stands among the answer's cookies");
  assert.doesNotMatch(marker, /HttpOnly/i); // script-readable: the reloaded page must be able to read it
  assert.match(marker, /Max-Age=300/);
  const value = marker.split(";")[0].slice(MARKER.length + 1);
  const named = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  assert.equal(named.returnTo, "/deep/page");
  assert.equal(typeof named.at, "number");
  assert.equal(JSON.stringify(named).includes("person-1"), false); // no identity rides in it
  assert.ok(cookies.some((c) => /^__Host-ms_state_[A-Za-z0-9_-]*=;/.test(c)), "the flow cookie is still cleared");
});

test("a full-page completion sets no marker — its callback redirects the page itself", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/auth/memberspark/sign-in?returnTo=/deep/page"));
  const cookie = setCookies(start).map((c) => c.split(";")[0]).join("; ");
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const done = await kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } }));
  assert.equal(setCookies(done.redirect).some((c) => c.startsWith(MARKER + "=")), false);
});

test("a pop-up decline sets no marker — only a completion leaves the trace", async () => {
  const { fake, kit } = await rig();
  const start = await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup?returnTo=/deep/page"));
  const cookie = setCookies(start).map((c) => c.split(";")[0]).join("; ");
  const flow = JSON.parse(Buffer.from(cookie.split("=")[1], "base64url").toString("utf8"));
  const back = new URL(REDIRECT);
  back.search = new URLSearchParams({ error: "access_denied", state: flow.state, iss: fake.issuer }).toString();
  const done = await kit.callback(new Request(back.toString(), { headers: { cookie } }));
  assert.equal(done.cancelled, true);
  assert.equal(setCookies(done.redirect).some((c) => c.startsWith(MARKER + "=")), false);
});

// ---- the standing hearing: resume() ----

test("resume hears a completion word from the kit's own origin, once", async () => {
  const { kit } = await rig();
  const { page, heard } = jarPage(kit, new Map());
  const calls = [];
  page.resume({ onDone: (p) => calls.push(p) });
  assert.equal(typeof heard.fn, "function");
  const fn = heard.fn; // a word already in flight can still reach a settled listener; the guard must refuse it
  fn({ origin: "https://evil.example.test", data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  fn({ origin: PRODUCT, data: { type: "something-else", returnTo: "/deep/page" } });
  assert.deepEqual(calls, []);
  fn({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  fn({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  assert.deepEqual(calls, ["/deep/page"]);
});

test("resume routes the failed and cancelled words to their own handlers", async () => {
  const { kit } = await rig();
  const { page, heard } = jarPage(kit, new Map());
  const calls = [];
  const handlers = {
    onDone: () => calls.push("done"),
    onFailed: () => calls.push("failed"),
    onCancelled: () => calls.push("cancelled"),
  };
  page.resume(handlers);
  heard.fn({ origin: PRODUCT, data: { type: "memberspark:sign-in-failed" } });
  assert.deepEqual(calls, ["failed"]);
  page.resume(handlers);
  heard.fn({ origin: PRODUCT, data: { type: "memberspark:sign-in-cancelled" } });
  assert.deepEqual(calls, ["failed", "cancelled"]);
});

test("resume with a standing marker recovers the completion once and clears the marker", async () => {
  const { kit } = await rig();
  const jar = new Map([[MARKER, markerValue("/deep/page")]]);
  const { page } = jarPage(kit, jar);
  const calls = [];
  page.resume({ onDone: (p) => calls.push(p) });
  await new Promise((r) => setTimeout(r, 10)); // the recovery fires just after arming
  assert.deepEqual(calls, ["/deep/page"]);
  assert.equal(jar.has(MARKER), false);
  const again = [];
  page.resume({ onDone: (p) => again.push(p) });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(again, []); // consumed: a later page load does not recover it twice
});

test("a completion heard as a word clears the marker — one completion is never recovered twice", async () => {
  const { kit } = await rig();
  const jar = new Map([[MARKER, markerValue("/deep/page")]]);
  const { page, heard } = jarPage(kit, jar);
  const calls = [];
  // The word arrives through a live attempt while the marker from
  // the callback response already stands in the jar.
  page.signIn({ returnTo: "/deep/page", onDone: (p) => calls.push(p) });
  heard.fn({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  assert.deepEqual(calls, ["/deep/page"]);
  assert.equal(jar.has(MARKER), false);
});

test("resume and signIn share the one live listener: a completion fires once, through the live attempt", async () => {
  const { kit } = await rig();
  const { page, heard } = jarPage(kit, new Map());
  const calls = [];
  page.resume({ onDone: () => calls.push("standing") });
  const standing = heard.fn;
  page.signIn({ returnTo: "/deep/page", onDone: () => calls.push("attempt") });
  assert.notEqual(heard.fn, standing); // the attempt's listener replaced the standing one
  heard.fn({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  assert.deepEqual(calls, ["attempt"]);
});

test("resume's stop handle retires its listener", async () => {
  const { kit } = await rig();
  const { page, heard } = jarPage(kit, new Map());
  const calls = [];
  const stop = page.resume({ onDone: (p) => calls.push(p) });
  assert.equal(typeof heard.fn, "function");
  stop();
  assert.equal(heard.fn, null);
});

test("a marker carrying a hostile return path is sanitised before it reaches onDone", async () => {
  const { kit } = await rig();
  const jar = new Map([[MARKER, markerValue("https://evil.example.test/x")]]);
  const { page } = jarPage(kit, jar);
  const calls = [];
  page.resume({ onDone: (p) => calls.push(p) });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, ["/"]);
});

test("a garbage marker is ignored and cleared, never fired", async () => {
  const { kit } = await rig();
  const jar = new Map([[MARKER, "not-a-marker"]]);
  const { page } = jarPage(kit, jar);
  const calls = [];
  page.resume({ onDone: (p) => calls.push(p) });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, []);
  assert.equal(jar.has(MARKER), false);
});

test("resume without cookie powers still hears words — marker recovery is simply absent", async () => {
  const { kit } = await rig();
  const heard = {};
  const page = kit.forBrowser({
    open: () => ({ closed: false }),
    addMessageListener: (fn) => { heard.fn = fn; return () => { heard.fn = null; }; },
    canPopup: () => true,
  });
  const calls = [];
  page.resume({ onDone: (p) => calls.push(p) });
  heard.fn({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
  assert.deepEqual(calls, ["/deep/page"]);
});

test("the browser kit factory exposes resume bound to its page", async () => {
  const { page } = jarPage(await rig().then((r) => r.kit), new Map());
  assert.equal(typeof page.resume, "function"); // forBrowser surface
  const browserKit = createMemberSparkBrowserKit({ clientId: "x", redirectUri: REDIRECT });
  assert.equal(typeof browserKit.resume, "function"); // page-bound surface
});

// ---- the real browser: reload, navigate away, the gap ----
//
// The genuine kit on both halves. The product server runs the
// kit's route() the way a product Worker does and makes a session
// cookie when an identity arrives; the centre is the fake served
// over HTTP, with one door page interposed at the authorize
// address so the journey stands open while the opener is
// reloaded or navigated. Skips itself where no Chromium rig is
// at hand, the way #355's browser part does.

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

function serve(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      Promise.resolve(handler(req, res)).catch(() => { res.statusCode = 500; res.end("rig error"); });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function passThrough(res, resp) {
  const cookies = typeof resp.headers.getSetCookie === "function" ? resp.headers.getSetCookie() : [];
  res.statusCode = resp.status;
  for (const [k, v] of resp.headers) if (k !== "set-cookie") res.setHeader(k, v);
  if (cookies.length) res.setHeader("set-cookie", cookies);
  res.end(await resp.text());
}

async function browserRig() {
  let fakeHandle = null;
  const centre = await serve(async (req, res) => {
    const url = new URL(req.url, "http://centre.invalid");
    if (url.pathname === "/oauth2/authorize" && !url.searchParams.has("go")) {
      // The door page: the journey stands here until the person
      // continues — the interruption window for the cases below.
      const onward = new URL(url);
      onward.searchParams.set("go", "1");
      res.setHeader("content-type", "text/html");
      res.end(`<!doctype html><title>the door</title><a id="continue" href="${onward.pathname + onward.search}">Continue</a>`);
      return;
    }
    // The fake is handed the request whole — method and body
    // included: the token exchange is a POST, and a stand-in that
    // rebuilds the request from its address alone answers it 404.
    const init = { method: req.method, headers: req.headers };
    if (req.method !== "GET" && req.method !== "HEAD") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      init.body = Buffer.concat(chunks);
    }
    await passThrough(res, await fakeHandle(new Request(url.toString().replace("http://centre.invalid", centreOrigin), init)));
  });
  const centreOrigin = `http://127.0.0.1:${centre.address().port}`;
  const fake = await fakeMemberSpark({ issuer: centreOrigin });
  fakeHandle = fake.fetch;

  const kitSource = fs.readFileSync(new URL("../memberspark.js", import.meta.url), "utf8");
  let productKit = null;
  let sessionSub = null;
  const pageHtml = (armSnippet) => `<!doctype html><title>product</title><script type="module">
    import { createMemberSparkBrowserKit } from "/kit.js";
    window.__events = [];
    const page = createMemberSparkBrowserKit({ clientId: "rigproduct", redirectUri: location.origin + "/auth/memberspark/callback" });
    const handlers = {
      onDone: (p) => { window.__events.push(["done", p]); document.title = "signed-in"; },
      onFailed: () => window.__events.push(["failed"]),
      onCancelled: () => window.__events.push(["cancelled"]),
    };
    window.__arm = () => { page.resume(handlers); window.__armed = true; };
    window.__start = () => page.signIn({ returnTo: "/deep", ...handlers, onDone: (p) => window.__events.push(["attempt-done", p]) });
    window.__jar = () => document.cookie;
    ${armSnippet}
  </script>`;
  const product = await serve(async (req, res) => {
    const url = new URL(req.url, "http://product.invalid");
    const here = url.origin === "http://product.invalid" ? `http://127.0.0.1:${product.address().port}` : null;
    const full = new URL(url.pathname + url.search, here);
    if (url.pathname === "/kit.js") {
      res.setHeader("content-type", "text/javascript");
      res.end(kitSource);
      return;
    }
    if (url.pathname === "/" || url.pathname === "/other") {
      res.setHeader("content-type", "text/html");
      res.end(pageHtml("window.__arm();"));
      return;
    }
    if (url.pathname === "/slow") {
      res.setHeader("content-type", "text/html");
      res.end(pageHtml("setTimeout(() => window.__arm(), 1500);"));
      return;
    }
    if (url.pathname.startsWith("/auth/memberspark/")) {
      const headers = {};
      if (req.headers.cookie) headers.cookie = req.headers.cookie;
      const resp = await productKit.route(new Request(full.toString(), { headers }), {
        onIdentity: (identity) => { sessionSub = identity.sub; },
      });
      if (!resp) { res.statusCode = 404; res.end("not a kit route"); return; }
      if (sessionSub) {
        resp.headers.append("set-cookie", `rig_session=${sessionSub}; Path=/; HttpOnly; SameSite=Lax`);
        sessionSub = null;
      }
      await passThrough(res, resp);
      return;
    }
    res.statusCode = 404;
    res.end("nope");
  });
  const productOrigin = `http://127.0.0.1:${product.address().port}`;
  const redirectUri = productOrigin + "/auth/memberspark/callback";
  fake.seedClient({ clientId: "rigproduct", clientSecret: "rig-secret", redirectUri });
  productKit = createMemberSparkKit({
    clientId: "rigproduct", clientSecret: "rig-secret", redirectUri,
    issuer: centreOrigin, apiBase: centreOrigin + "/api/v1", fetch: globalThis.fetch,
  });
  return { centre, product, productOrigin };
}

async function until(fn, timeout = 6000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeout) return null;
    await new Promise((r) => setTimeout(r, 100));
  }
}

test("in a real browser: reload, navigate-away-and-back, and a completion in the gap all reach the person", async (t) => {
  const rigInfo = await chromiumRig();
  if (!rigInfo) { t.skip("no Chromium rig on this machine"); return; }
  const { centre, product, productOrigin } = await browserRig();
  const browser = await rigInfo.chromium.launch({ executablePath: rigInfo.exe, args: ["--no-sandbox"] });
  try {
    // Case A — reload mid-journey: the reloaded document hears
    // the word through its standing hearing.
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(productOrigin + "/");
      const [popup] = await Promise.all([
        page.waitForEvent("popup", { timeout: 8000 }),
        page.evaluate(() => window.__start()),
      ]);
      await popup.waitForSelector("#continue");
      await page.reload();
      assert.ok(await until(() => page.evaluate(() => window.__armed === true)), "the reloaded page armed its hearing");
      const closed = popup.waitForEvent("close", { timeout: 8000 });
      await popup.click("#continue");
      await closed;
      const events = await until(async () => {
        const seen = await page.evaluate(() => window.__events);
        return seen.length ? seen : null;
      });
      assert.deepEqual(events, [["done", "/deep"]]);
      const cookies = await context.cookies(productOrigin);
      assert.ok(cookies.some((c) => c.name === "rig_session"), "the product session the callback made stands in the browser");
      await context.close();
    }
    // Case B — navigate away and back mid-journey: the document
    // standing when the word lands hears it.
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(productOrigin + "/");
      const [popup] = await Promise.all([
        page.waitForEvent("popup", { timeout: 8000 }),
        page.evaluate(() => window.__start()),
      ]);
      await popup.waitForSelector("#continue");
      await page.goto(productOrigin + "/other");
      await page.goto(productOrigin + "/");
      assert.ok(await until(() => page.evaluate(() => window.__armed === true)), "the returned-to page armed its hearing");
      const closed = popup.waitForEvent("close", { timeout: 8000 });
      await popup.click("#continue");
      await closed;
      const events = await until(async () => {
        const seen = await page.evaluate(() => window.__events);
        return seen.length ? seen : null;
      });
      assert.deepEqual(events, [["done", "/deep"]]);
      await context.close();
    }
    // Case C — the completion lands in the reload gap, before
    // the new document arms: nothing hears the word (the pop-up
    // is already closed), and the recovery comes from the marker
    // the callback left — once, and not again on a later load.
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(productOrigin + "/slow");
      const [popup] = await Promise.all([
        page.waitForEvent("popup", { timeout: 8000 }),
        page.evaluate(() => window.__start()),
      ]);
      await popup.waitForSelector("#continue");
      await page.reload(); // back to /slow: arming stands 1500ms away
      const closed = popup.waitForEvent("close", { timeout: 8000 });
      await popup.click("#continue");
      await closed;
      const atClose = await page.evaluate(() => window.__events);
      assert.deepEqual(atClose, []); // the word posted with no document armed to hear it
      const events = await until(async () => {
        const seen = await page.evaluate(() => window.__events);
        return seen.length ? seen : null;
      }, 8000);
      assert.deepEqual(events, [["done", "/deep"]]); // recovered from the marker alone
      const jar = await page.evaluate(() => window.__jar());
      assert.equal(jar.includes(MARKER), false); // consumed
      await page.reload();
      assert.ok(await until(() => page.evaluate(() => window.__armed === true), 8000), "the next load armed");
      await new Promise((r) => setTimeout(r, 400));
      assert.deepEqual(await page.evaluate(() => window.__events), []); // not recovered twice
      await context.close();
    }
  } finally {
    await browser.close();
    centre.close();
    product.close();
  }
});
