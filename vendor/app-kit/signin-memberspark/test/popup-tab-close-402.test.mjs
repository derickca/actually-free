// #402: the kit's completion page closes whatever window it
// stands in. The page judged its shape from the flow cookie's
// mode alone: any journey that started at the pop-up start
// completed with the completion page in whatever window the
// journey ran in, and its script called window.close()
// unconditionally. A product page script that honours the
// browser kit's { mode: "redirect" } answer by sending the
// whole tab to the answer's address — the pop-up start, as the
// contract described — runs the journey in the tab with a
// popup-mode flow. A tab the browser counts as script-closable
// (opened by another page's link or script — the MemberSpark
// hub's tile tab is exactly that) obeys the close and vanishes;
// an ordinary tab refuses and strands the person on the
// completion page. The session mints either way.
//
// The guard: the completion page (and the word pages, which
// share its shape) closes only when the window is genuinely
// the pop-up the kit opened — it carries the opener-given
// window name "memberspark-sign-in", and its opener reads as
// standing at the page's own origin (a cross-origin opener
// refuses the read, which is itself the answer). Where the
// marks do not stand, the page does not close: it takes the
// journey onward standing in the tab, to the same destination
// the full-page road's redirect names — the completion page
// to the return path, the word pages to the page the flow
// began on.
//
// The browser part drives the genuine kit in Chromium against
// the fake MemberSpark served over HTTP: a hub page on the
// centre's origin opens the tab (the lost-tab case), an
// ordinary tab goes to the pop-up start itself, a genuine
// pop-up still closes, and a decline in a sent tab lands back
// on the page the flow began on instead of vanishing.
// Run: node --test kit/test/popup-tab-close-402.test.mjs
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

async function popupJourney(kit, fake, { returnTo = "/deep/page" } = {}) {
  const start = await kit.startPopupSignIn(
    new Request(PRODUCT + "/auth/memberspark/popup?returnTo=" + encodeURIComponent(returnTo)));
  const cookie = setCookies(start).map((c) => c.split(";")[0]).join("; ");
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  return { done: await kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } })), cookie };
}

// ---- the pages' shape: the close is guarded ----

test("the completion page's script carries the window-identity guard", async () => {
  const { fake, kit } = await rig();
  const { done } = await popupJourney(kit, fake);
  const html = await done.redirect.text();
  assert.match(html, /window\.name/, "the script reads its own window name");
  assert.match(html, /memberspark-sign-in/, "the script names the opener-given window name");
  assert.match(html, /window\.opener/, "the script reads its opener");
  assert.match(html, /location\.replace/, "the script carries the standing-in-the-tab road onward");
});

test("the decline word page carries the same guard", async () => {
  const { fake, kit } = await rig();
  const start = await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup?returnTo=/deep/page"));
  const cookie = setCookies(start).map((c) => c.split(";")[0]).join("; ");
  const flow = JSON.parse(Buffer.from(cookie.split("=")[1], "base64url").toString("utf8"));
  const back = new URL(REDIRECT);
  back.search = new URLSearchParams({ error: "access_denied", state: flow.state, iss: fake.issuer }).toString();
  const done = await kit.callback(new Request(back.toString(), { headers: { cookie } }));
  assert.equal(done.cancelled, true);
  const html = await done.redirect.text();
  assert.match(html, /window\.name/, "the word page's script reads its own window name");
  assert.match(html, /memberspark-sign-in/, "the word page's script names the opener-given window name");
  assert.match(html, /location\.replace/, "the word page carries the standing-in-the-tab road onward");
});

test("the full-page road is unchanged: its callback redirects, no completion page", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/auth/memberspark/sign-in"), { returnTo: "/deep/page" });
  const cookie = setCookies(start).map((c) => c.split(";")[0]).join("; ");
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const done = await kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie } }));
  assert.equal(done.redirect.status, 302);
  assert.equal(done.redirect.headers.get("location"), "/deep/page");
});

// ---- the real browser: the tab, the pop-up, the decline ----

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
    if (url.pathname === "/hub") {
      // The hub: MemberSpark's own tiles in miniature — a page on
      // the centre's origin whose link opens the product in a new
      // tab. A tab opened this way is script-closable.
      res.setHeader("content-type", "text/html");
      res.end(`<!doctype html><title>hub</title><script>
        window.__openTab = (address) => window.open(address, "_blank");
      </script>`);
      return;
    }
    if (url.pathname === "/oauth2/authorize" && !url.searchParams.has("go")) {
      const onward = new URL(url);
      onward.searchParams.set("go", "1");
      res.setHeader("content-type", "text/html");
      res.end(`<!doctype html><title>the door</title><a id="continue" href="${onward.pathname + onward.search}">Continue</a>`);
      return;
    }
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
  const pageHtml = `<!doctype html><title>product</title><script type="module">
    import { createMemberSparkBrowserKit } from "/kit.js";
    window.__events = [];
    const page = createMemberSparkBrowserKit({ clientId: "rigproduct", redirectUri: location.origin + "/auth/memberspark/callback" });
    const handlers = {
      onDone: (p) => window.__events.push(["done", p]),
      onFailed: () => window.__events.push(["failed"]),
      onCancelled: () => window.__events.push(["cancelled"]),
    };
    page.resume(handlers);
    window.__start = () => page.signIn({ returnTo: "/deep", ...handlers, onDone: (p) => window.__events.push(["attempt-done", p]) });
  </script>`;
  const product = await serve(async (req, res) => {
    const url = new URL(req.url, "http://product.invalid");
    const here = `http://127.0.0.1:${product.address().port}`;
    const full = new URL(url.pathname + url.search, here);
    if (url.pathname === "/kit.js") {
      res.setHeader("content-type", "text/javascript");
      res.end(kitSource);
      return;
    }
    if (url.pathname === "/" || url.pathname === "/deep") {
      res.setHeader("content-type", "text/html");
      res.end(pageHtml);
      return;
    }
    if (url.pathname.startsWith("/auth/memberspark/")) {
      const headers = {};
      if (req.headers.cookie) headers.cookie = req.headers.cookie;
      const resp = await productKit.route(new Request(full.toString(), { headers }), {
        // The hook runs for every callback answer; a decline or
        // a failure carries no identity, and the hook stands
        // down for those, as a product's would.
        onIdentity: (identity) => { if (identity) sessionSub = identity.sub; },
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
  return { centre, product, centreOrigin, productOrigin };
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

test("in a real browser: a sent tab survives its completion, a genuine pop-up still closes", async (t) => {
  const rigInfo = await chromiumRig();
  if (!rigInfo) { t.skip("no Chromium rig on this machine"); return; }
  const { centre, product, centreOrigin, productOrigin } = await browserRig();
  const browser = await rigInfo.chromium.launch({ executablePath: rigInfo.exe, args: ["--no-sandbox"] });
  try {
    // Case A — the lost tab: the hub opens a tab, and the tab is
    // sent to the pop-up start (a page script's redirect answer
    // honoured literally). The completion must not close it:
    // the person stands signed in, in the tab, on the return
    // path.
    {
      const context = await browser.newContext();
      const hub = await context.newPage();
      await hub.goto(centreOrigin + "/hub");
      const [tab] = await Promise.all([
        context.waitForEvent("page", { timeout: 8000 }),
        hub.evaluate((address) => window.__openTab(address),
          productOrigin + "/auth/memberspark/popup?returnTo=/deep"),
      ]);
      await tab.waitForSelector("#continue");
      const marks = await tab.evaluate(() => ({
        name: window.name,
        openerOrigin: (() => { try { return window.opener ? window.opener.location.origin : null; } catch { return "refused"; } })(),
      }));
      assert.equal(marks.name, ""); // neither of the pop-up's marks stands
      assert.equal(marks.openerOrigin, centreOrigin); // the opener is the hub, not the product page
      await tab.click("#continue");
      await tab.waitForURL("**/deep", { timeout: 8000 });
      assert.equal(tab.isClosed(), false);
      assert.equal(new URL(tab.url()).pathname, "/deep");
      const cookies = await context.cookies(productOrigin);
      assert.ok(cookies.some((c) => c.name === "rig_session"), "the session the callback made stands — the person is signed in");
      await context.close();
    }
    // Case B — an ordinary tab, opened by nobody's script, goes
    // to the pop-up start itself. The close a browser refuses
    // must not strand the person on the completion page: the
    // journey completes standing in the tab.
    {
      const context = await browser.newContext();
      const tab = await context.newPage();
      await tab.goto(productOrigin + "/auth/memberspark/popup?returnTo=/deep");
      await tab.waitForSelector("#continue");
      await tab.click("#continue");
      await tab.waitForURL("**/deep", { timeout: 8000 });
      assert.equal(tab.isClosed(), false);
      assert.equal(new URL(tab.url()).pathname, "/deep");
      const cookies = await context.cookies(productOrigin);
      assert.ok(cookies.some((c) => c.name === "rig_session"), "the session the callback made stands");
      await context.close();
    }
    // Case C — the genuine pop-up: opened by the kit under its
    // name, over the product's own page. Completion still posts
    // its word and closes the window; the opener hears it.
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(productOrigin + "/");
      const [popup] = await Promise.all([
        page.waitForEvent("popup", { timeout: 8000 }),
        page.evaluate(() => window.__start()),
      ]);
      const popupName = await popup.evaluate(() => window.name).catch(() => null);
      await popup.waitForSelector("#continue");
      const closed = popup.waitForEvent("close", { timeout: 8000 });
      await popup.click("#continue");
      await closed;
      assert.equal(popupName, "memberspark-sign-in");
      const events = await until(async () => {
        const seen = await page.evaluate(() => window.__events);
        return seen.length ? seen : null;
      });
      assert.deepEqual(events, [["attempt-done", "/deep"]]);
      await context.close();
    }
    // Case D — a decline in a sent tab: the word page must not
    // close the tab either; the person lands back on the page
    // the flow began on, and no session was made.
    {
      const context = await browser.newContext();
      const hub = await context.newPage();
      await hub.goto(centreOrigin + "/hub");
      const [tab] = await Promise.all([
        context.waitForEvent("page", { timeout: 8000 }),
        hub.evaluate((address) => window.__openTab(address),
          productOrigin + "/auth/memberspark/popup?returnTo=/deep"),
      ]);
      await tab.waitForSelector("#continue");
      const state = new URL(tab.url()).searchParams.get("state");
      assert.ok(state, "the door address carries the journey's state");
      const decline = new URL(productOrigin + "/auth/memberspark/callback");
      decline.search = new URLSearchParams({ error: "access_denied", state, iss: centreOrigin }).toString();
      await tab.goto(decline.toString());
      await tab.waitForURL("**/deep", { timeout: 8000 });
      assert.equal(tab.isClosed(), false);
      assert.equal(new URL(tab.url()).pathname, "/deep");
      const cookies = await context.cookies(productOrigin);
      assert.equal(cookies.some((c) => c.name === "rig_session"), false);
      await context.close();
    }
  } finally {
    await browser.close();
    centre.close();
    product.close();
  }
});
