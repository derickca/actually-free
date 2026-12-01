// app-kit #141, corrected #144 (owner 2026-11-29; agents-policy EV-SIGN-9):
// "Sign-out never stands in a user header". Signed in, the Account control is
// the person's initials opening a menu of the person's name and the app's own
// rows, with no sign-out of any kind in it. Sign out stands once, at the foot of
// the account page: signOutHtml, MemberSpark's sign-out, a POST to handle()'s
// sign-out road.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { accountMenuHtml, signOutHtml, UI_MEMBERSPARK_ACCOUNT_CSS, uiMembersparkInitialsCss, INITIALS_FONT_FILE } from "../index.js";
import { UI_SHARED_CSS } from "../../ui-shared/index.js";
import { launchBrowser } from "../../ui-shared/test/browser.mjs";

const base = { id: "acct", letters: "TP", combo: "Lagoon Rings", name: "Test Person", items: [{ href: "/account", label: "Your details" }, { href: "/orders?a&b", label: "Orders <new>" }] };

test("accountMenuHtml: the initials button opens ui-shared's menu, named by its letters and Account", () => {
  const html = accountMenuHtml(base);
  assert.match(html, /^<div class="ms-account-menu" data-ak-ui data-ak-account data-ms-account-in>/);
  assert.match(html, /<button type="button" class="ms-account ms-account--in" data-ak-account-button aria-haspopup="true" aria-expanded="false" aria-controls="acct-menu" aria-label="TP, Account"><svg viewBox="0 0 100 100" aria-hidden="true">/);
  assert.match(html, /<ul id="acct-menu" data-ak-account-menu hidden>/);
});

test("accountMenuHtml: the app's rows only (no name line, #163), and no sign-out in the header (EV-SIGN-9)", () => {
  const html = accountMenuHtml(base);
  assert.match(html, /<ul id="acct-menu" data-ak-account-menu hidden><li><a href="\/account">Your details<\/a><\/li><li><a href="\/orders\?a&amp;b">Orders &lt;new&gt;<\/a><\/li><\/ul><\/div>$/);
  assert.doesNotMatch(html, /sign[\s-]*out|data-ms-sign-out|<form|data-ms-account-name|Test Person/i);
});

test("accountMenuHtml: an app row that is any sign-out is refused", () => {
  for (const item of [
    { href: "/logout", label: "Leave" },
    { href: "/auth/memberspark/sign-out", label: "Bye" },
    { href: "/x", label: "Sign out everywhere" },
    { href: "/x", label: "Sign out" },
    { href: "/x", label: "Log out" },
    { href: "/x", label: "Sign-out" },
  ]) {
    assert.throws(() => accountMenuHtml({ ...base, items: [base.items[0], item] }), /Sign out stands at the foot of the account page/, JSON.stringify(item));
  }
});

test("accountMenuHtml: one destination is the plain link, not a one-line menu; an id is required", () => {
  const html = accountMenuHtml({ id: "a", letters: "A", items: [{ href: "/account", label: "Account" }] });
  assert.match(html, /^<a class="ms-account ms-account--in" href="\/account" aria-label="A, Account"/);
  assert.doesNotMatch(html, /data-ak-account-menu/);
  assert.doesNotMatch(accountMenuHtml({ id: "a", letters: "A", items: base.items }), /data-ms-account-name/, "no name, no name row");
  assert.throws(() => accountMenuHtml({ letters: "A", items: base.items }), /needs an id/);
});

test("signOutHtml: the account page's one Sign out, MemberSpark's, posting to handle()'s road", () => {
  const html = signOutHtml();
  assert.match(html, /^<form method="post" action="\/auth\/memberspark\/sign-out" data-ak-ui data-ms-sign-out><button type="submit"><svg[^>]*aria-hidden="true"[^]*<\/svg>Sign out<\/button><\/form>$/);
  assert.match(signOutHtml({ action: "/shop/sign-out" }), /action="\/shop\/sign-out"/);
  assert.throws(() => signOutHtml({ action: "https://evil.example/out" }), /action must be a path of the app's own/);
});

const CONTROL_JS = readFileSync(new URL("../../ui-shared/account-control.js", import.meta.url), "utf8");
const CSS = UI_SHARED_CSS + UI_MEMBERSPARK_ACCOUNT_CSS + uiMembersparkInitialsCss({ fontUrl: "/fonts/" + INITIALS_FONT_FILE });
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${CSS} body { margin: 0; } header { display: flex; justify-content: flex-end; }</style></head><body>
<header>${accountMenuHtml(base)}</header><main>${signOutHtml()}</main>
<script type="module">import { wireAccountControl } from "/account-control.js"; wireAccountControl(document.querySelector("[data-ak-account]"));</script></body></html>`;

test("in Chromium at 390 px: the 44 px initials button opens the menu on screen; the page's Sign out is a 44 px target", async (t) => {
  const browser = await launchBrowser();
  if (!browser) { t.skip("no Chromium on this machine"); return; }
  const server = http.createServer((req, res) => {
    if (req.url === "/account-control.js") { res.setHeader("content-type", "text/javascript"); res.end(CONTROL_JS); return; }
    res.setHeader("content-type", "text/html"); res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const closed = await page.evaluate(() => ({ hidden: document.querySelector("[data-ak-account-menu]").hidden, border: getComputedStyle(document.querySelector(".ms-account--in")).borderTopWidth, size: [document.querySelector(".ms-account--in").getBoundingClientRect().width, document.querySelector(".ms-account--in").getBoundingClientRect().height] }));
  assert.equal(closed.hidden, true);
  assert.equal(closed.border, "0px", "the button draws no box of its own");
  assert.deepEqual(closed.size, [44, 44]);
  await page.click(".ms-account--in");
  const open = await page.evaluate(() => {
    const out = document.querySelector("[data-ms-sign-out] button").getBoundingClientRect();
    const menu = document.querySelector("[data-ak-account-menu]").getBoundingClientRect();
    return { expanded: document.querySelector(".ms-account--in").getAttribute("aria-expanded"), out: [out.left, out.right, out.height], menu: [menu.left, menu.right], bullets: getComputedStyle(document.querySelector("[data-ak-account-menu]")).listStyleType };
  });
  assert.equal(open.expanded, "true");
  assert.ok(open.menu[0] >= 0 && open.menu[1] <= 390, `the menu stands on screen: ${open.menu}`);
  assert.ok(open.out[0] >= 0 && open.out[1] <= 390, `Sign out stands on screen: ${open.out}`);
  assert.ok(open.out[2] >= 44, `Sign out is a 44 px target: ${open.out[2]}`);
  assert.equal(open.bullets, "none");
});
