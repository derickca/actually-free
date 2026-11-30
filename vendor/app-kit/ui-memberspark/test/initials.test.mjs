// app-kit #83, spec 02 "ui-memberspark/", signed in: the initials are
// MemberSpark's and live here now (owner 2026-11-28, "app-kit's full
// layout"): initialsSvg, the twelve combos with Aurora the default, the
// picker and its stylesheet, and the Bricolage Grotesque font shipped
// with the kit. signin-memberspark re-exports them until v2.0.0.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import * as signin from "../../signin-memberspark/memberspark.js";
import {
  INITIALS_COMBOS, DEFAULT_INITIALS_COMBO, initialsSvg, initialsPicker,
  accountSignedInHtml, uiMembersparkInitialsCss, INITIALS_FONT_FILE, UI_MEMBERSPARK_ACCOUNT_CSS,
} from "../index.js";
import { UI_SHARED_CSS } from "../../ui-shared/index.js";
import { launchBrowser } from "../../ui-shared/test/browser.mjs";

const FONT = new URL("../fonts/" + INITIALS_FONT_FILE, import.meta.url);

test("signin-memberspark's initials are ui-memberspark's own, not a second copy", () => {
  assert.equal(signin.initialsSvg, initialsSvg);
  assert.equal(signin.initialsPicker, initialsPicker);
  assert.equal(signin.INITIALS_COMBOS, INITIALS_COMBOS);
  assert.equal(signin.DEFAULT_INITIALS_COMBO, DEFAULT_INITIALS_COMBO);
  const src = readFileSync(new URL("../../signin-memberspark/memberspark.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /INITIALS_BODIES|<radialGradient/, "the drawing lives in ui-memberspark alone");
});

test("the twelve combos, Aurora the default, and an unknown combo draws Aurora", () => {
  assert.equal(INITIALS_COMBOS.length, 12);
  assert.equal(DEFAULT_INITIALS_COMBO, "Aurora");
  assert.equal(initialsSvg("No Such", "AB", "p"), initialsSvg("Aurora", "AB", "p"));
});

test("accountSignedInHtml: the person's initials on their combo, in the Account control, named by its letters and Account", () => {
  const html = accountSignedInHtml({ letters: "T<", combo: "Lagoon Rings" });
  assert.match(html, /^<a class="ms-account ms-account--in" href="\/account" aria-label="T&lt;, Account" data-ak-ui data-ms-account-in><svg viewBox="0 0 100 100" aria-hidden="true">/);
  assert.match(html, />T&lt;<\/text>/);
  assert.match(html, /fill="#b8146d"/, "Lagoon Rings' ground");
  assert.match(html, /id="hdr-clip"/);
  assert.match(accountSignedInHtml({ letters: "A", combo: null }), /fill="#372f8f"/, "no pick stands on Aurora");
  assert.match(accountSignedInHtml({ letters: "A", href: "/me?a&b", label: "Your account", prefix: "h2" }), /href="\/me\?a&amp;b" aria-label="A, Your account"[^]*id="h2-clip"/);
});

test("the kit ships the Bricolage Grotesque file and its licence", () => {
  assert.ok(existsSync(FONT), "the font file stands in ui-memberspark/fonts/");
  assert.equal(readFileSync(FONT).subarray(0, 4).toString("latin1"), "wOF2");
  assert.match(readFileSync(new URL("../fonts/Bricolage-Grotesque-OFL.txt", import.meta.url), "utf8"), /SIL Open Font License, Version 1\.1/);
});

test("the stylesheet loads the font from where the app serves the kit, draws the signed-in mark at 20px, and carries the picker", () => {
  const css = uiMembersparkInitialsCss({ fontUrl: "/kit/ui-memberspark/fonts/" + INITIALS_FONT_FILE });
  assert.match(css, new RegExp(`@font-face \\{ font-family: 'Bricolage Grotesque'; font-style: normal; font-weight: 600 800; font-display: swap; src: url\\('/kit/ui-memberspark/fonts/${INITIALS_FONT_FILE}'\\) format\\('woff2'\\); \\}`));
  for (const cls of [".ms-account--in > svg", ".ms-picker__grid", ".ms-picker__option", ".ms-picker__option input", ".ms-picker__option:has(input:checked)", ".ms-picker__option:focus-within", ".ms-picker__mark > svg", ".ms-picker__name"]) {
    assert.ok(css.includes(cls + " {"), `${cls} is styled`);
  }
  assert.throws(() => uiMembersparkInitialsCss({ fontUrl: "x') ; }" }), /fontUrl/);
  assert.throws(() => uiMembersparkInitialsCss({}), /fontUrl/);
});

const CSS = UI_SHARED_CSS + UI_MEMBERSPARK_ACCOUNT_CSS + uiMembersparkInitialsCss({ fontUrl: "/fonts/" + INITIALS_FONT_FILE });
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS} body { margin: 20px; }</style></head><body>
${accountSignedInHtml({ letters: "TP", combo: "Mint Glow" })}
${initialsPicker({ current: "Contour", letters: "TP", action: "/account/initials" })}</body></html>`;

test("in Chromium: the signed-in mark stands 20px in the 44px control, the font loads from the kit, and the picker shows the twelve with the pick marked", async (t) => {
  const browser = await launchBrowser();
  if (!browser) { t.skip("no Chromium on this machine"); return; }
  const server = http.createServer((req, res) => {
    if (req.url === "/fonts/" + INITIALS_FONT_FILE) { res.setHeader("content-type", "font/woff2"); res.end(readFileSync(FONT)); return; }
    res.setHeader("content-type", "text/html"); res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const m = await page.evaluate(async () => {
    await document.fonts.load("800 34px 'Bricolage Grotesque'");
    const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.width, r.height]; };
    const checked = document.querySelector(".ms-picker__option:has(input:checked)");
    const plain = document.querySelector(".ms-picker__option:not(:has(input:checked))");
    return {
      control: box(".ms-account--in"), mark: box(".ms-account--in > svg"), pickerMark: box(".ms-picker__mark > svg"),
      font: document.fonts.check("800 34px 'Bricolage Grotesque'") && [...document.fonts].some((f) => f.family.includes("Bricolage") && f.status === "loaded"),
      options: document.querySelectorAll(".ms-picker__option").length,
      current: checked.querySelector(".ms-picker__name").textContent,
      marked: getComputedStyle(checked).borderTopColor !== getComputedStyle(plain).borderTopColor,
      radioHidden: getComputedStyle(checked.querySelector("input")).opacity,
    };
  });
  assert.deepEqual(m.control, [44, 44]);
  assert.deepEqual(m.mark, [20, 20]);
  assert.deepEqual(m.pickerMark, [56, 56]);
  assert.equal(m.font, true, "Bricolage Grotesque loaded from the kit's own file");
  assert.equal(m.options, 12);
  assert.equal(m.current, "Contour");
  assert.equal(m.marked, true, "the current pick carries the accent edge");
  assert.equal(m.radioHidden, "0");
});

test("accountSignedInHtml: the link's name starts with the drawn letters, so the visible label is in the name (WCAG 2.5.3, #135)", () => {
  assert.match(accountSignedInHtml({ letters: "TM", combo: "Mint Waves" }), / aria-label="TM, Account" /);
  assert.match(accountSignedInHtml({ letters: "TM", combo: "Mint Waves", label: "Your details and sign-in" }), / aria-label="TM, Your details and sign-in" /);
  assert.match(accountSignedInHtml({ letters: "T<", combo: null }), / aria-label="T&lt;, Account" /);
  assert.match(accountSignedInHtml({ letters: "", combo: null }), / aria-label="Account" /, "no letters drawn, no prefix");
});
