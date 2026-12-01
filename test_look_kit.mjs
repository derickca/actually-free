// The look-kit suite (issue #65): the site's footer and the Ops
// header's account control are app-kit ui-memberspark's, not the
// site's own. Reads the built files generate.py wrote, so run
// generate.py first (the Build Tests runner's site suite does).
//
// Run: node test_look_kit.mjs
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const kit = (p) => pathToFileURL(join(ROOT, "vendor/app-kit/ui-memberspark", p));
const { siteFooterHtml } = await import(kit("footer.js"));
const { UI_MEMBERSPARK_FOOTER_CSS } = await import(kit("footer-styles.js"));
const { UI_MEMBERSPARK_ACCOUNT_CSS } = await import(kit("styles.js"));
const { INITIALS_FONT_FILE, uiMembersparkInitialsCss } = await import(kit("initials-styles.js"));

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log("PASS " + name);
  } else {
    failed++;
    console.log("FAIL " + name + (extra ? " — " + extra : ""));
  }
}
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

const pin = JSON.parse(read("app-kit.pin.json"));
check(
  "the pin takes ui-memberspark, at app-kit main 6c622f7 or later",
  pin.kits.includes("ui-memberspark") &&
    "vendor/app-kit/ui-memberspark/test/class-name.test.mjs" in pin.files,
  JSON.stringify(pin.kits)
);

const pages = ["index.html", "suggest.html", "what-is-free.html", "about.html", "help.html", "404.html"];
const year = new Date().getUTCFullYear();
for (const page of pages) {
  const html = read(page);
  const footer = (html.match(/<footer class="ms-footer[\s\S]*?<\/footer>/) || [""])[0];
  check(page + ": the footer is the kit's family footer", Boolean(footer));
  check(
    page + ": About, Feedback and Help, in that order",
    /About<\/a><\/li><li><a [^>]*>Feedback<\/a><\/li><li><a [^>]*>Help<\/a>/.test(footer)
  );
  check(
    page + ": the closing block — product and year, By MemberSpark, the motto",
    footer.includes(`Actually Free © ${year}`) &&
      footer.includes('By <a href="https://memberspark.ca">MemberSpark</a>') &&
      footer.includes("Crafted by makers, for makers.") &&
      footer.includes('<div class="ms-footer__bar" aria-hidden="true">')
  );
  check(
    page + ": the site's own words stand above the closing block",
    footer.includes('<div class="ms-footer__above">') &&
      footer.includes("The fine print:") &&
      footer.includes("We count clicks, not people.")
  );
  check(
    page + ": the site's own closing lines are gone",
    !html.includes('class="made-by"') && !html.includes('class="maker-tagline"')
  );
}
{
  const html = read("index.html");
  const footer = (html.match(/<footer class="ms-footer[\s\S]*?<\/footer>/) || [""])[0];
  const above = (footer.match(/<div class="ms-footer__above">([\s\S]*?)<\/div><div class="ms-footer__bar"/) || ["", ""])[1];
  check(
    "the footer is exactly the kit's markup around the site's words",
    footer ===
      siteFooterHtml({
        product: "Actually Free",
        year,
        links: { about: "/about", feedback: "/suggest", help: "/help" },
        above,
      })
  );
}

const css = read("assets/styles.css");
check("the stylesheet carries the kit's footer styles", css.includes(UI_MEMBERSPARK_FOOTER_CSS));
check("the stylesheet carries the kit's account control styles", css.includes(UI_MEMBERSPARK_ACCOUNT_CSS));
check(
  "the stylesheet carries the kit's initials styles, with the kit's font served",
  css.includes(uiMembersparkInitialsCss({ fontUrl: "/assets/fonts/" + INITIALS_FONT_FILE })) &&
    existsSync(join(ROOT, "assets/fonts", INITIALS_FONT_FILE))
);
check(
  "the site's own account button styles are deleted",
  !css.includes(".ops-account-btn") && !css.includes(".ops-menu") && !css.includes(".ops-mark")
);
check(
  "no page header carries \"Logged in with\"",
  pages.every((p) => !/logged in with/i.test(read(p)))
);

// Issue #75: the signed-out account control is the kit's sign-in
// arrow, never a word and never a dashed ring (MS-LOOK-9). This site
// has no signed-in person, so no header may carry a sign-in word, and
// the kit's account drawing holds no dashed ring.
check(
  "no page header carries a visible sign-in word",
  pages.every((p) => {
    const header = (read(p).match(/<header[\s\S]*?<\/header>/) || [""])[0];
    return !/sign[ -]?in|log[ -]?in/i.test(header.replace(/<[^>]*>/g, " "));
  })
);
check(
  "the kit's account drawing holds no dashed ring",
  !/dasharray/i.test(read("vendor/app-kit/ui-memberspark/account.js")) &&
    !/dasharray/i.test(UI_MEMBERSPARK_ACCOUNT_CSS)
);
check("the pin is app-kit v1.9.0 (031b9b3)", pin.commit.startsWith("031b9b3"));
// Issue #77: app-kit v1.6.1 styles the account menu itself, a small
// panel under the icon, short rows, no bullets. This site shows no
// menu (no signed-in person), so it must carry the kit's menu rules
// and none of its own that could fight them.
check(
  "the stylesheet carries the kit's menu panel rules: no bullets, under the icon",
  css.includes(UI_MEMBERSPARK_ACCOUNT_CSS) && /list-style:\s*none/.test(UI_MEMBERSPARK_ACCOUNT_CSS) &&
    /\[data-ak-account-menu\]/.test(UI_MEMBERSPARK_ACCOUNT_CSS) && /position:\s*absolute/.test(UI_MEMBERSPARK_ACCOUNT_CSS)
);
check(
  "no page draws a menu with a name or email, and the site adds no menu styles of its own",
  pages.every((p) => !/data-ak-account-menu|data-ak-account-who/.test(read(p))) &&
    !/\.(account|header)-menu\b/.test(css.replace(UI_MEMBERSPARK_ACCOUNT_CSS, ""))
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
