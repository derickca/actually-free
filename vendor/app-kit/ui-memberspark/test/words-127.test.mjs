// app-kit #127: the app's own words for the footer's links and spoken
// names, and for the sign-in arrow's name, so a French page reads French. The
// kit writes no French itself, and the closing block never changes
// (MS-LOOK-35). The French here is the test's own, not the kit's.
import test from "node:test";
import assert from "node:assert/strict";
import { siteFooterHtml, accountSignedOutHtml } from "../index.js";

const FR = { about: "À propos", feedback: "Commentaires", help: "Aide", nav: "Pied de page", flag: "Drapeau du Canada" };

test("words name the three links, in the standard's order, and the nav and flag's spoken names", () => {
  const html = siteFooterHtml({ product: "RoadmapSpark", year: 2026, words: FR });
  const links = [...html.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(links.slice(0, 3), [["/about", "À propos"], ["/feedback", "Commentaires"], ["/help", "Aide"]]);
  assert.match(html, /<nav aria-label="Pied de page">/);
  assert.match(html, /role="img" aria-label="Drapeau du Canada"/);
  assert.doesNotMatch(html, /aria-label="Footer"|Canadian flag|>About<|>Help</);
});

test("MS-LOOK-35: words leave the closing block as it is", () => {
  const closing = (html) => html.match(/<div class="ms-footer__closing">[^]*$/)[0].replace(/aria-label="[^"]*"/, "");
  const en = siteFooterHtml({ product: "RoadmapSpark", year: 2026 });
  const fr = siteFooterHtml({ product: "RoadmapSpark", year: 2026, words: FR });
  assert.equal(closing(fr), closing(en));
  assert.match(fr, /RoadmapSpark © 2026[^]*By <a href="https:\/\/memberspark.ca">MemberSpark<\/a>[^]*, a BC non-profit[^]*Crafted by makers, for makers\./);
});

test("words are each optional, English by default, escaped, and never empty", () => {
  const html = siteFooterHtml({ product: "RoadmapSpark", year: 2026, words: { help: "Aide & <soutien>" } });
  assert.match(html, />About<[^]*>Feedback<[^]*>Aide &amp; &lt;soutien&gt;</);
  assert.match(html, /aria-label="Footer"[^]*aria-label="Canadian flag"/);
  assert.throws(() => siteFooterHtml({ product: "X", year: 2026, words: { about: "" } }), /words\.about/);
  assert.throws(() => siteFooterHtml({ product: "X", year: 2026, words: { motto: "Fait par" } }), /words\.motto/);
});

test("accountSignedOutHtml takes the app's own accessible name for Sign in, escaped, never visible (#159)", () => {
  assert.match(accountSignedOutHtml({ label: "Se connecter" }), /aria-label="Se connecter"/);
  assert.match(accountSignedOutHtml({ label: "A <b>" }), /aria-label="A &lt;b&gt;"/);
  assert.match(accountSignedOutHtml(), /aria-label="Sign in"/);
  assert.doesNotMatch(accountSignedOutHtml({ label: "Se connecter" }), />Se connecter</);
});
