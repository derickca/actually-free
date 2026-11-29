// app-kit #30: every page handle() returns that talks to an opener or a
// parent carries no inline script, so it works under the strict
// content-security policy (script-src 'self') GrabASpot, SocietySpark and
// the shop run. Each page is completionPage(): its word rides in data-
// attributes and the script is served from the app's own origin at
// APP_ROUTES.completionScript.
//
// The node part walks every such outcome through handle() against the
// fake MemberSpark. The browser part loads each page in Chromium under
// "Content-Security-Policy: script-src 'self'" and proves the word reaches
// the opener (or the parent frame), with an inline-script page beside them
// as the control that the policy is really enforced. Invented people only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createMemberSparkKit, POPUP_COMPLETE_TYPE, POPUP_FAILED_TYPE, POPUP_CANCELLED_TYPE, SILENT_REQUIRED_TYPE, SILENT_UNKNOWN_TYPE, POPUP_WINDOW_NAME } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";
import { handle, APP_ROUTES } from "../handle.js";
import { COMPLETION_SCRIPT } from "../../signin-shared/guards.js";
import { d1 } from "../../signin-shared/test/d1-stand-in.mjs";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/memberspark/callback";
const SEAL = crypto.randomUUID() + crypto.randomUUID();
const MIGRATIONS = new URL("../../signin-shared/migrations/", import.meta.url);
const CSP = "script-src 'self'";

async function rig({ accounts = { "person-1": "acct-1" } } = {}) {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT, issuer: fake.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const db = d1();
  for (const f of fs.readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    await db.exec(fs.readFileSync(new URL(f, MIGRATIONS), "utf8"));
  }
  const hooks = { account: async (identity) => accounts[identity.sub] ?? null, pages: { productName: "Test Product" } };
  const options = { kit, db, secret: SEAL };
  const jar = new Map();
  const send = async (p) => {
    const cookie = [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
    const res = await handle(new Request(PRODUCT + p, { headers: { cookie } }), {}, { waitUntil() {} }, hooks, options);
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const i = pair.indexOf("=");
      if (pair.slice(i + 1).trim() === "" || attrs.some((a) => /max-age=0\b/i.test(a.trim()))) jar.delete(pair.slice(0, i).trim());
      else jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    return res;
  };
  // The start, then the centre's door (or a hand-made answer), then the callback.
  async function answer(start, { error, code, sub = "person-1" } = {}) {
    const started = await send(start);
    const authorize = new URL(started.headers.get("location"));
    if (error || code) {
      const q = new URLSearchParams({ state: authorize.searchParams.get("state"), iss: fake.issuer });
      if (error) q.set("error", error);
      if (code) q.set("code", code);
      return send(APP_ROUTES.callback + "?" + q);
    }
    authorize.searchParams.set("fake_sub", sub);
    const door = await fake.fetch(new Request(authorize.toString()));
    const back = new URL(door.headers.get("location"));
    return send(back.pathname + back.search);
  }
  return { fake, send, answer };
}

const popupStart = APP_ROUTES.popup + "?returnTo=" + encodeURIComponent("/private");

// Every outcome that answers an opener or a parent, with the word it must carry.
const OUTCOMES = [
  { name: "pop-up sign-in complete", to: "opener", type: POPUP_COMPLETE_TYPE, returnTo: "/private", get: (r) => r.answer(popupStart) },
  { name: "pop-up declined", to: "opener", type: POPUP_CANCELLED_TYPE, get: (r) => r.answer(popupStart, { error: "access_denied" }) },
  { name: "pop-up failed", to: "opener", type: POPUP_FAILED_TYPE, get: (r) => r.answer(popupStart, { error: "server_error" }) },
  { name: "silent sign-in complete", to: "parent", type: POPUP_COMPLETE_TYPE, get: (r) => r.answer(APP_ROUTES.silent) },
  { name: "silent signed out", to: "parent", type: SILENT_REQUIRED_TYPE,
    get: (r) => { r.fake.seedSilent({ signedIn: false }); return r.answer(APP_ROUTES.silent); } },
  { name: "silent unknown", to: "parent", type: SILENT_UNKNOWN_TYPE,
    get: (r) => { r.fake.seedSilent({ signedIn: false, storageAccess: "withheld" }); return r.answer(APP_ROUTES.silent); } },
  { name: "silent refused", to: "parent", type: POPUP_FAILED_TYPE, get: (r) => r.answer(APP_ROUTES.silent, { error: "server_error" }) },
  { name: "silent, person not known", to: "parent", type: POPUP_FAILED_TYPE, accounts: {}, get: (r) => r.answer(APP_ROUTES.silent) },
  { name: "silent, exchange failed", to: "parent", type: POPUP_FAILED_TYPE, get: (r) => r.answer(APP_ROUTES.silent, { code: "not-a-code" }) },
];

async function pagesOf() {
  const out = [];
  for (const o of OUTCOMES) {
    const r = await rig(o.accounts ? { accounts: o.accounts } : {});
    const res = await o.get(r);
    out.push({ ...o, status: res.status, html: await res.text(), cookies: res.headers.getSetCookie() });
  }
  return out;
}

const attr = (html, name) => (html.match(new RegExp(`data-${name}="([^"]*)"`)) ?? [])[1];

test("every opener and parent page carries no inline script, only the served completion script", async () => {
  for (const p of await pagesOf()) {
    assert.equal(p.status, 200, p.name);
    const scripts = p.html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? [];
    assert.deepEqual(scripts, [`<script src="${APP_ROUTES.completionScript}"></script>`], p.name);
    assert.doesNotMatch(p.html, /\son\w+=|javascript:/i, p.name);
    assert.equal(attr(p.html, "type"), p.type, p.name);
    assert.equal(attr(p.html, "to"), p.to, p.name);
    if (p.returnTo) assert.equal(attr(p.html, "return-to"), p.returnTo, p.name);
  }
});

test("the pages keep the kit's cookies: the flow is cleared, and a pop-up completion leaves its marker", async () => {
  const pages = await pagesOf();
  const complete = pages.find((p) => p.name === "pop-up sign-in complete");
  assert.ok(complete.cookies.some((c) => c.startsWith("__Host-ms_completed=")), "completion marker");
  assert.ok(complete.cookies.some((c) => c.startsWith("app_session=")), "session cookie");
  const declined = pages.find((p) => p.name === "pop-up declined");
  assert.ok(declined.cookies.some((c) => /max-age=0/i.test(c)), "flow cookie cleared");
});

test("handle() serves the completion script from the app's own origin", async () => {
  const r = await rig();
  const res = await r.send(APP_ROUTES.completionScript);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /^text\/javascript/);
  assert.equal(await res.text(), COMPLETION_SCRIPT);
});

// ---- the browser part ----
function chromiumRig() {
  const roots = [
    process.env.APP_KIT_PLAYWRIGHT,
    path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "../.."),
    path.join(process.env.HOME || process.env.USERPROFILE || "", "workspace/tools/playwright"),
  ].filter(Boolean);
  let chromium = null;
  for (const root of roots) {
    try {
      chromium = createRequire(path.join(root, "probe.cjs"))("playwright-core").chromium;
      break;
    } catch { /* not here */ }
  }
  if (!chromium) return null;
  const caches = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "ms-playwright"),
    path.join(process.env.HOME || process.env.USERPROFILE || "", ".cache/ms-playwright"),
  ].filter((c) => c && fs.existsSync(c));
  for (const cache of caches) {
    const builds = fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const b of builds) {
      for (const exe of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux64/chrome", "chrome-linux/chrome"]) {
        if (fs.existsSync(path.join(cache, b, exe))) return { chromium, exe: path.join(cache, b, exe) };
      }
    }
  }
  return null;
}

const OPENER_JS = "window.words=[];window.addEventListener('message',function(e){window.words.push({origin:e.origin,data:e.data});});";
const INLINE_CONTROL = "<!doctype html><p>control</p><script>window.opener.postMessage({type:'inline-control'},window.location.origin);</script>";

test("in Chromium under script-src 'self', each page's word reaches its opener or parent", async (t) => {
  const found = chromiumRig();
  if (!found) { t.skip("no playwright-core and Chromium on this machine"); return; }
  const pages = await pagesOf();
  const r = await rig();
  const script = await (await r.send(APP_ROUTES.completionScript)).text();
  const browser = await found.chromium.launch({ executablePath: found.exe, headless: true });
  try {
    const context = await browser.newContext();
    await context.route(PRODUCT + "/**", (route) => {
      const p = new URL(route.request().url()).pathname;
      const html = (body) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": CSP }, body });
      if (p === "/opener") return html("<!doctype html><p>opener</p><script src=\"/opener.js\"></script>");
      if (p === "/opener.js") return route.fulfill({ status: 200, contentType: "text/javascript", body: OPENER_JS });
      if (p === APP_ROUTES.completionScript) return route.fulfill({ status: 200, contentType: "text/javascript", body: script });
      if (p === "/control") return html(INLINE_CONTROL);
      const m = p.match(/^\/answer\/(\d+)$/);
      if (m) return html(pages[Number(m[1])].html);
      return route.fulfill({ status: 200, contentType: "text/html", headers: { "content-security-policy": CSP }, body: "<!doctype html><p>onward</p>" });
    });
    const opener = await context.newPage();
    await opener.goto(PRODUCT + "/opener");

    // The control: an inline script under this policy never runs.
    const control = context.waitForEvent("page");
    await opener.evaluate((name) => { window.open("/control", name, "popup=yes,width=400,height=400"); }, POPUP_WINDOW_NAME);
    const controlPage = await control;
    await controlPage.waitForLoadState("load");
    await opener.waitForTimeout(500);
    assert.deepEqual(await opener.evaluate(() => window.words), [], "the policy blocks an inline script");
    await controlPage.close();

    for (const [i, p] of pages.entries()) {
      await opener.evaluate(() => { window.words = []; });
      if (p.to === "opener") {
        const popup = context.waitForEvent("page");
        await opener.evaluate(([url, name]) => { window.open(url, name, "popup=yes,width=400,height=400"); }, [`/answer/${i}`, POPUP_WINDOW_NAME]);
        const win = await popup;
        await opener.waitForFunction(() => window.words.length > 0, null, { timeout: 5000 });
        // The pop-up may close before a "close" listener could attach: poll.
        for (let waited = 0; !win.isClosed() && waited < 5000; waited += 50) await opener.waitForTimeout(50);
        assert.equal(win.isClosed(), true, p.name + ": the kit's own pop-up closes");
      } else {
        await opener.evaluate((url) => { const f = document.createElement("iframe"); f.src = url; document.body.appendChild(f); }, `/answer/${i}`);
        await opener.waitForFunction(() => window.words.length > 0, null, { timeout: 5000 });
        await opener.evaluate(() => document.querySelectorAll("iframe").forEach((f) => f.remove()));
      }
      const words = await opener.evaluate(() => window.words);
      assert.equal(words.length, 1, p.name);
      assert.equal(words[0].origin, PRODUCT, p.name);
      assert.equal(words[0].data.type, p.type, p.name);
      if (p.returnTo) assert.equal(words[0].data.returnTo, p.returnTo, p.name);
    }
  } finally {
    await browser.close();
  }
});
