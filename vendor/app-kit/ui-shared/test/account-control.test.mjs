// app-kit #81, spec 02 "ui-shared/": the account control's menu and
// focus behaviour, the reduced-motion rule and the one stylesheet,
// driven in a real Chromium. The page loads the kit's own module and
// stylesheet from a local server, exactly as an app serves them.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { accountControlHtml, UI_SHARED_CSS } from "../index.js";
import { launchBrowser } from "./browser.mjs";

const MODULE = readFileSync(new URL("../account-control.js", import.meta.url), "utf8");

test("accountControlHtml: a button with aria-expanded false and aria-controls, the menu hidden right after it", () => {
  const html = accountControlHtml({ id: "acct", label: "Account", button: "<span>AB</span>", items: [{ href: "/account", label: "Your account" }, { href: "/x?a=1&b=2", label: "<Sign out>" }] });
  assert.match(html, /^<div data-ak-ui data-ak-account>/);
  assert.match(html, /<button type="button" data-ak-account-button aria-haspopup="true" aria-expanded="false" aria-controls="acct-menu" aria-label="Account"><span>AB<\/span><\/button><ul id="acct-menu" data-ak-account-menu hidden>/);
  assert.match(html, /<li><a href="\/x\?a=1&amp;b=2">&lt;Sign out&gt;<\/a><\/li>/);
  assert.ok(html.indexOf("data-ak-account-button") < html.indexOf("data-ak-account-menu"), "the menu follows its button, so Tab order is kept");
});

test("accountControlHtml shows who is signed in above the menu's links, escaped and not a link (litfish #540)", () => {
  const html = accountControlHtml({ id: "acct", label: "Account · a@b.ca", who: "a<b>@b.ca", items: [{ href: "/account", label: "Account" }] });
  assert.match(html, /<ul id="acct-menu" data-ak-account-menu hidden><li data-ak-account-who>a&lt;b&gt;@b.ca<\/li><li><a href="\/account">Account<\/a><\/li><\/ul>/);
  assert.doesNotMatch(accountControlHtml({ id: "acct", label: "Account", items: [] }), /data-ak-account-who/, "no who, no line");
});

test("accountControlHtml refuses an id that is not a plain name and a control with no label", () => {
  assert.throws(() => accountControlHtml({ id: 'a"b', label: "Account", items: [] }), /id/);
  assert.throws(() => accountControlHtml({ id: "acct", items: [] }), /label/);
});

test("accountControlHtml takes a class for the look to style, and escapes it", () => {
  assert.match(accountControlHtml({ id: "a", label: "Account", className: 'ms-account "x"', items: [] }), /^<div class="ms-account &quot;x&quot;" data-ak-ui data-ak-account>/);
});

test("the stylesheet keeps a hidden menu hidden and stops every kit motion under reduced motion", () => {
  assert.match(UI_SHARED_CSS, /\[data-ak-account-menu\]\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(UI_SHARED_CSS, /@media \(prefers-reduced-motion: reduce\)/);
  assert.ok(UI_SHARED_CSS.length < 2000, "one small stylesheet");
});

const PAGE = (body) => `<!doctype html><html><head><meta charset="utf-8"><style>${UI_SHARED_CSS}
.spin { transition: transform 2s linear; animation: pulse 2s infinite; } @keyframes pulse { to { opacity: .2; } }</style></head>
<body><a href="#before" id="before">before</a>${body}<a href="#after" id="after">after</a>
<script type="module">import { wireAccountControls } from "/account-control.js"; window.__controls = wireAccountControls(document);</script></body></html>`;

const CONTROL = accountControlHtml({ id: "acct", label: "Account", button: "AB", items: [{ href: "#one", label: "One" }, { href: "#two", label: "Two" }] });

async function rig(t, body = CONTROL, contextOptions = {}) {
  const browser = await launchBrowser();
  if (!browser) { t.skip("no Chromium on this machine"); return null; }
  const server = http.createServer((req, res) => {
    if (req.url === "/account-control.js") { res.setHeader("content-type", "text/javascript"); res.end(MODULE); return; }
    res.setHeader("content-type", "text/html"); res.end(PAGE(body));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const page = await (await browser.newContext(contextOptions)).newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__controls);
  t.after(async () => { await browser.close(); server.close(); });
  return page;
}

const state = (page) => page.evaluate(() => ({
  expanded: document.querySelector("[data-ak-account-button]").getAttribute("aria-expanded"),
  hidden: document.querySelector("[data-ak-account-menu]").hidden,
  shown: getComputedStyle(document.querySelector("[data-ak-account-menu]")).display !== "none",
  focus: document.activeElement === document.body ? "" : document.activeElement.id || document.activeElement.textContent,
}));

test("in Chromium: the button opens and closes the menu, and aria-expanded says which", async (t) => {
  const page = await rig(t); if (!page) return;
  assert.deepEqual(await state(page), { expanded: "false", hidden: true, shown: false, focus: "" });
  await page.click("[data-ak-account-button]");
  assert.deepEqual(await state(page), { expanded: "true", hidden: false, shown: true, focus: "AB" });
  await page.click("[data-ak-account-button]");
  assert.equal((await state(page)).expanded, "false");
  assert.equal((await state(page)).shown, false);
});

test("in Chromium: Enter on the focused button opens it, Tab walks into the menu in order, then out, and leaving closes it", async (t) => {
  const page = await rig(t); if (!page) return;
  await page.focus("#before");
  await page.keyboard.press("Tab");
  assert.equal((await state(page)).focus, "AB");
  await page.keyboard.press("Enter");
  assert.equal((await state(page)).expanded, "true");
  await page.keyboard.press("Tab");
  assert.equal((await state(page)).focus, "One");
  await page.keyboard.press("Tab");
  assert.equal((await state(page)).focus, "Two");
  assert.equal((await state(page)).expanded, "true", "moving inside the menu keeps it open");
  await page.keyboard.press("Tab");
  assert.deepEqual(await state(page), { expanded: "false", hidden: true, shown: false, focus: "after" });
});

test("in Chromium: Escape closes the menu and gives focus back to the button", async (t) => {
  const page = await rig(t); if (!page) return;
  await page.click("[data-ak-account-button]");
  await page.keyboard.press("Tab");
  assert.equal((await state(page)).focus, "One");
  await page.keyboard.press("Escape");
  assert.deepEqual(await state(page), { expanded: "false", hidden: true, shown: false, focus: "AB" });
});

test("in Chromium: a click elsewhere on the page closes the menu", async (t) => {
  const page = await rig(t); if (!page) return;
  await page.click("[data-ak-account-button]");
  await page.mouse.click(5, 300);
  assert.equal((await state(page)).expanded, "false");
});

test("in Chromium: wiring twice adds no second listener, and the handle opens, closes and lets go", async (t) => {
  const page = await rig(t); if (!page) return;
  const r = await page.evaluate(async () => {
    const { wireAccountControls } = await import("/account-control.js");
    const again = wireAccountControls(document);
    const btn = document.querySelector("[data-ak-account-button]");
    btn.click();
    const afterClick = btn.getAttribute("aria-expanded");
    const [c] = window.__controls;
    c.close(); const closed = btn.getAttribute("aria-expanded");
    c.open(); const opened = btn.getAttribute("aria-expanded");
    c.destroy(); btn.click(); const afterDestroy = btn.getAttribute("aria-expanded");
    return { again: again.length, afterClick, closed, opened, afterDestroy };
  });
  assert.deepEqual(r, { again: 0, afterClick: "true", closed: "false", opened: "true", afterDestroy: "true" });
});

test("in Chromium: under prefers-reduced-motion every kit motion stops; without it, it runs", async (t) => {
  const body = CONTROL.replace("<button", '<span class="spin" id="spin">*</span><button');
  const read = (page) => page.evaluate(() => { const s = getComputedStyle(document.getElementById("spin")); return { anim: s.animationName, dur: s.transitionDuration }; });
  const still = await rig(t, body, { reducedMotion: "reduce" }); if (!still) return;
  assert.deepEqual(await read(still), { anim: "none", dur: "0s" });
  const moving = await rig(t, body, { reducedMotion: "no-preference" });
  assert.deepEqual(await read(moving), { anim: "pulse", dur: "2s" });
});

test("prefersReducedMotion reads the window's own media query, and says false where there is none", async () => {
  const { prefersReducedMotion } = await import("../account-control.js");
  assert.equal(prefersReducedMotion({ matchMedia: (q) => ({ matches: q === "(prefers-reduced-motion: reduce)" }) }), true);
  assert.equal(prefersReducedMotion({ matchMedia: () => ({ matches: false }) }), false);
  assert.equal(prefersReducedMotion({}), false);
});
