// app-kit #152 (owner ruling 2026-11-30, agents-policy DECISIONS.md "the account icon opens a menu
// only for people with admin places"; AK-1a): the app passes the signed-in person's admin places;
// none is the plain account link, some is a menu of Account first, then each place, no sign-out.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { accountItems, UI_SHARED_CSS } from "../index.js";
import { accountMenuHtml, UI_MEMBERSPARK_ACCOUNT_CSS, uiMembersparkInitialsCss, INITIALS_FONT_FILE } from "../../ui-memberspark/index.js";
import { localAccountHtml } from "../../ui-local/index.js";
import { launchBrowser } from "./browser.mjs";

const places = [{ name: "Ops", href: "/ops" }, { name: "Admin <more>", href: "/admin" }];
const base = { id: "acct", letters: "TP", combo: "Lagoon Rings" };

test("accountItems: Account first, then each place by name in the order given; empty list is Account alone", () => {
  assert.deepEqual(accountItems({ adminPlaces: places }), [{ href: "/account", label: "Account" }, { href: "/ops", label: "Ops" }, { href: "/admin", label: "Admin <more>" }]);
  assert.deepEqual(accountItems({ adminPlaces: [], accountHref: "/me", accountLabel: "Mon compte" }), [{ href: "/me", label: "Mon compte" }]);
  assert.deepEqual(accountItems({}), [{ href: "/account", label: "Account" }]);
});

test("accountItems: a malformed place or any sign-out is refused", () => {
  assert.throws(() => accountItems({ adminPlaces: [{ name: "", href: "/x" }] }), /name/);
  assert.throws(() => accountItems({ adminPlaces: [{ name: "Ops" }] }), /href/);
  assert.throws(() => accountItems({ adminPlaces: "ops" }), /list/);
  assert.throws(() => accountItems({ adminPlaces: [{ name: "Sign out", href: "/x" }] }), /Sign out/);
  assert.throws(() => accountItems({ adminPlaces: [{ name: "Leave", href: "/logout" }] }), /Sign out/);
});

test("ui-memberspark: no admin places is the plain link to the account page, as today", () => {
  for (const adminPlaces of [[], undefined]) {
    const html = accountMenuHtml({ ...base, adminPlaces });
    assert.match(html, /^<a class="ms-account ms-account--in" href="\/account" aria-label="TP, Account"/);
    assert.doesNotMatch(html, /data-ak-account-menu|<button/);
  }
});

test("ui-memberspark: two places make a menu, Account first, no sign-out", () => {
  const html = accountMenuHtml({ ...base, adminPlaces: places });
  assert.match(html, /<button type="button" class="ms-account ms-account--in" data-ak-account-button aria-haspopup="true" aria-expanded="false" aria-controls="acct-menu"/);
  assert.match(html, /<ul id="acct-menu" data-ak-account-menu hidden><li><a href="\/account">Account<\/a><\/li><li><a href="\/ops">Ops<\/a><\/li><li><a href="\/admin">Admin &lt;more&gt;<\/a><\/li><\/ul>/);
  assert.doesNotMatch(html, /sign[\s-]*out|<form/i);
});

test("ui-local: the same two cases", () => {
  const mark = "<b>M</b>";
  const none = localAccountHtml({ signedIn: true, mark, adminPlaces: [] });
  assert.match(none, /^<a href="\/account"/);
  assert.doesNotMatch(none, /data-ak-account-menu/);
  const some = localAccountHtml({ signedIn: true, mark, adminPlaces: places });
  assert.match(some, /aria-haspopup="true"/);
  assert.match(some, /data-ak-account-menu hidden><li><a href="\/account">Account<\/a><\/li><li><a href="\/ops">Ops<\/a><\/li><li><a href="\/admin">Admin &lt;more&gt;<\/a><\/li><\/ul>/);
  assert.doesNotMatch(some, /sign[\s-]*out/i);
});

const CONTROL_JS = readFileSync(new URL("../account-control.js", import.meta.url), "utf8");
const CSS = UI_SHARED_CSS + UI_MEMBERSPARK_ACCOUNT_CSS + uiMembersparkInitialsCss({ fontUrl: "/fonts/" + INITIALS_FONT_FILE });
const page = (adminPlaces) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${CSS} body { margin: 0; } header { display: flex; justify-content: flex-end; }</style></head><body>
<header>${accountMenuHtml({ ...base, adminPlaces })}</header><main style="height:240px"><p id="outside" style="margin-top:200px">Page</p></main>
<script type="module">import { wireAccountControls } from "/account-control.js"; wireAccountControls(document);</script></body></html>`;

async function serve(t, html) {
  const server = http.createServer((req, res) => {
    if (req.url === "/account-control.js") { res.setHeader("content-type", "text/javascript"); res.end(CONTROL_JS); return; }
    res.setHeader("content-type", "text/html"); res.end(html);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/`;
}

test("in Chromium: the menu opens, Escape closes it and returns focus, a click outside closes it; screenshots at 390 and 1280", async (t) => {
  const browser = await launchBrowser();
  if (!browser) { t.skip("no Chromium on this machine"); return; }
  t.after(() => browser.close());
  const url = await serve(t, page(places));
  const url0 = await serve(t, page([]));
  for (const width of [390, 1280]) {
    const p = await browser.newPage({ viewport: { width, height: 400 } });
    await p.goto(url);
    const btn = "[data-ak-account-button]";
    assert.equal(await p.getAttribute(btn, "aria-haspopup"), "true", "the button says it opens a menu");
    assert.equal(await p.getAttribute(btn, "aria-expanded"), "false");
    await p.click(btn);
    assert.equal(await p.getAttribute(btn, "aria-expanded"), "true");
    const box = await p.evaluate(() => { const r = document.querySelector("[data-ak-account-menu]").getBoundingClientRect(); return [r.left, r.right]; });
    assert.ok(box[0] >= 0 && box[1] <= width, `the menu stands on screen at ${width}: ${box}`);
    if (process.env.AK_SHOTS) await p.screenshot({ path: `${process.env.AK_SHOTS}/menu-${width}.png` });
    await p.keyboard.press("Escape");
    assert.equal(await p.getAttribute(btn, "aria-expanded"), "false");
    assert.equal(await p.evaluate(() => document.activeElement.hasAttribute("data-ak-account-button")), true, "focus returns to the button");
    await p.click(btn);
    await p.click("#outside");
    assert.equal(await p.getAttribute(btn, "aria-expanded"), "false", "a click outside closes it");
    const q = await browser.newPage({ viewport: { width, height: 400 } });
    await q.goto(url0);
    assert.equal(await q.locator("button").count(), 0);
    if (process.env.AK_SHOTS) await q.screenshot({ path: `${process.env.AK_SHOTS}/link-${width}.png` });
  }
});
