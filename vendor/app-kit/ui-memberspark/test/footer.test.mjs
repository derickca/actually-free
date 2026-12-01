// app-kit #84, spec 02 "ui-memberspark/": the site footer, to
// agents-policy standards/product/memberspark-family/look.md
// MS-LOOK-34 to -39. The email footer is not this one (services/mail).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { siteFooterHtml, UI_MEMBERSPARK_FOOTER_CSS, FOOTER_STRIPES } from "../index.js";
import { launchBrowser } from "../../ui-shared/test/browser.mjs";

const text = (html) => html.replace(/<svg[^]*?<\/svg>/g, "[flag]").replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

test("MS-LOOK-34: exactly three links, About, Feedback, Help, in that order, and no Terms or Privacy", () => {
  const html = siteFooterHtml({ product: "GallerySpark", year: 2026 });
  const links = [...html.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(links.slice(0, 3), [["/about", "About"], ["/feedback", "Feedback"], ["/help", "Help"]]);
  assert.doesNotMatch(html, /Terms|Privacy|Policy/i);
  const nav = html.match(/<nav[^]*?<\/nav>/)[0];
  assert.equal([...nav.matchAll(/<a /g)].length, 3);
});

test("the app names where its three pages stand", () => {
  const html = siteFooterHtml({ product: "GallerySpark", year: 2026, links: { about: "/a?x&y", feedback: "/f", help: "/h" } });
  assert.match(html, /<a href="\/a\?x&amp;y">About<\/a>[^]*<a href="\/f">Feedback<\/a>[^]*<a href="\/h">Help<\/a>/);
  assert.throws(() => siteFooterHtml({ product: "X", year: 2026, links: { about: "/a", help: "/h" } }), /feedback/);
});

test("MS-LOOK-35 and -39: the seven-stripe bar, then the three lines, MemberSpark a link to memberspark.ca with the flag right after", () => {
  const html = siteFooterHtml({ product: "Grab <A> Spot", year: 2026 });
  assert.equal(text(html.slice(html.indexOf('class="ms-footer__closing"'))).replace(/^[^|]*\|/, ""),
    "Grab &lt;A&gt; Spot © 2026|By |MemberSpark|[flag], a BC non-profit|Crafted by makers, for makers.|");
  assert.match(html, /By <a href="https:\/\/memberspark\.ca">MemberSpark<\/a><svg class="ms-footer__flag"[^>]*role="img" aria-label="Canadian flag"/);
  const bar = html.match(/<div class="ms-footer__bar" aria-hidden="true">([^]*?)<\/div>/)[1];
  assert.equal([...bar.matchAll(/<span><\/span>/g)].length, 7);
  assert.ok(html.indexOf("ms-footer__links") < html.indexOf("ms-footer__bar") && html.indexOf("ms-footer__bar") < html.indexOf("ms-footer__closing"));
  assert.deepEqual(FOOTER_STRIPES, ["#a4bc45", "#00eeb9", "#07b9a7", "#372f8f", "#eb208c", "#f9552c", "#fa8c2e"]);
});

test("MS-LOOK-39: MemberSpark's own footer has no By MemberSpark line and no link to itself", () => {
  const html = siteFooterHtml({ own: true, year: 2026 });
  assert.equal(text(html.slice(html.indexOf('class="ms-footer__closing"'))).replace(/^[^|]*\|/, ""),
    "MemberSpark © 2026|A BC non-profit [flag]|Crafted by makers, for makers.|");
  assert.doesNotMatch(html, /memberspark\.ca|By MemberSpark/);
});

test("MS-LOOK-38: an Admin console carries no footer", () => {
  assert.equal(siteFooterHtml({ product: "GallerySpark", year: 2026, admin: true }), "");
});

test("MS-LOOK-35: the block follows the site's alignment, centred or left, and nothing else", () => {
  assert.match(siteFooterHtml({ product: "P", year: 2026 }), /^<footer class="ms-footer" data-ak-ui>/);
  assert.match(siteFooterHtml({ product: "P", year: 2026, align: "center" }), /^<footer class="ms-footer ms-footer--center" data-ak-ui>/);
  assert.throws(() => siteFooterHtml({ product: "P", year: 2026, align: "right" }), /align/);
});

test("MS-LOOK-37: the property's own words, and the affiliate sentence verbatim, stand above the block", () => {
  const html = siteFooterHtml({ product: "P", year: 2026, affiliate: true, above: "<p>Our own words.</p>" });
  const above = html.indexOf("Our own words."), amazon = html.indexOf("As an Amazon Associate I earn from qualifying purchases.");
  assert.ok(above > html.indexOf("</nav>") && above < html.indexOf("ms-footer__bar"));
  assert.ok(amazon > 0 && amazon < html.indexOf("ms-footer__bar"));
});

test("a footer needs its product and a four-digit year; two footers keep their flag drawings apart", () => {
  assert.throws(() => siteFooterHtml({ year: 2026 }), /product/);
  assert.throws(() => siteFooterHtml({ product: "P", year: "26" }), /year/);
  assert.match(siteFooterHtml({ product: "P", year: 2026, prefix: "f2" }), /id="f2-flag-clip"/);
});

test("in Chromium: seven equal stripes in the standard's colours, the flag at text height, links a tap tall, and centring that centres", async (t) => {
  const browser = await launchBrowser();
  if (!browser) { t.skip("no Chromium on this machine"); return; }
  const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><style>${UI_MEMBERSPARK_FOOTER_CSS} body { margin: 0; width: 600px; font: 16px sans-serif; }</style></head><body>${body}</body></html>`;
  const bodies = { "/left": siteFooterHtml({ product: "P", year: 2026 }), "/center": siteFooterHtml({ product: "P", year: 2026, align: "center" }) };
  const server = http.createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(page(bodies[req.url] || "")); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => { await browser.close(); server.close(); });
  const tab = await browser.newPage();
  const base = `http://127.0.0.1:${server.address().port}`;
  const read = () => tab.evaluate(() => {
    const stripes = [...document.querySelectorAll(".ms-footer__bar > span")].map((s) => ({ c: getComputedStyle(s).backgroundColor, w: Math.round(s.getBoundingClientRect().width * 10) / 10 }));
    const barWidth = document.querySelector(".ms-footer__bar").getBoundingClientRect().width;
    const flag = document.querySelector(".ms-footer__flag").getBoundingClientRect().height;
    const line = parseFloat(getComputedStyle(document.querySelector(".ms-footer__closing p")).fontSize);
    const link = document.querySelector(".ms-footer__links a").getBoundingClientRect().height;
    const range = document.createRange(); range.selectNodeContents(document.querySelector(".ms-footer__product")); const closing = range.getBoundingClientRect();
    return { stripes, barWidth, flag, line, link, productLeft: closing.left, productRight: closing.right, align: getComputedStyle(document.querySelector(".ms-footer__closing")).textAlign };
  });
  await tab.goto(base + "/left");
  const left = await read();
  const rgb = (h) => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
  assert.deepEqual(left.stripes.map((s) => s.c), FOOTER_STRIPES.map(rgb));
  assert.ok(left.stripes.every((s) => Math.abs(s.w - left.stripes[0].w) <= 0.2) && left.stripes[0].w > 10, "seven equal stripes");
  assert.ok(Math.abs(left.stripes.reduce((n, s) => n + s.w, 0) - left.barWidth) < 1, "the seven fill the bar");
  assert.ok(Math.abs(left.flag - left.line) < 1, `the flag at text height: ${left.flag} against ${left.line}`);
  assert.ok(left.link >= 44, "each link a tap tall");
  assert.equal(left.align, "start");
  await tab.goto(base + "/center");
  const centre = await read();
  assert.equal(centre.align, "center");
  assert.ok(centre.productLeft > left.productLeft + 50, "the centred block stands centred");
});

test("#155: newTab opens the MemberSpark link in a new tab and says so, in the app's own words", () => {
  const plain = siteFooterHtml({ product: "GrabASpot", year: 2026 });
  assert.match(plain, /<a href="https:\/\/memberspark\.ca">MemberSpark<\/a>/, "off by default: the family markup is unchanged");
  assert.doesNotMatch(plain, /target=|new tab/);
  const html = siteFooterHtml({ product: "GrabASpot", year: 2026, newTab: true });
  const a = html.match(/<a [^>]*href="https:\/\/memberspark\.ca"[^>]*>[^]*?<\/a>/)[0];
  assert.match(a, /target="_blank"/);
  assert.match(a, /rel="noopener noreferrer"/);
  assert.match(a, /MemberSpark<span class="ms-footer__note"> \(opens in a new tab\)<\/span><\/a>/);
  const fr = siteFooterHtml({ product: "GrabASpot", year: 2026, newTab: true, words: { newTab: "(s'ouvre dans un nouvel onglet)" } });
  assert.match(fr, /<span class="ms-footer__note"> \(s\x26#39;ouvre dans un nouvel onglet\)<\/span>/);
  assert.equal([...html.matchAll(/target="_blank"/g)].length, 1, "only the off-site link; the three site links stay in the tab");
  assert.throws(() => siteFooterHtml({ product: "X", year: 2026, newTab: true, words: { newTab: "" } }), /words\.newTab/);
  assert.throws(() => siteFooterHtml({ product: "X", year: 2026, newTab: "yes" }), /newTab/);
});

test("#155: MemberSpark's own site has no link to itself, so newTab changes nothing there", () => {
  assert.equal(siteFooterHtml({ product: "x", own: true, year: 2026, newTab: true }), siteFooterHtml({ product: "x", own: true, year: 2026 }));
});

test("#155: the spoken note is hidden from sight but not from a screen reader", () => {
  assert.match(UI_MEMBERSPARK_FOOTER_CSS, /\.ms-footer__note\s*{[^}]*position:\s*absolute/);
});
