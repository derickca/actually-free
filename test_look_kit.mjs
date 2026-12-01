// The look-kit suite (issues #65 and #80): the site's footer is
// app-kit ui-memberspark's, not the site's own. The site is
// content-only: no account control, no sign-in code. Reads the built files generate.py wrote, so run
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
check(
  "the stylesheet carries no account, initials or ops styles",
  !/ak-account|ms-initials|\.ops-/.test(css) && !existsSync(join(ROOT, "assets/fonts"))
);
check(
  "no page carries a sign-in word in its header or an account control",
  pages.every((p) => {
    const header = (read(p).match(/<header[\s\S]*?<\/header>/) || [""])[0];
    return !/sign[ -]?in|log[ -]?in|logged in/i.test(header.replace(/<[^>]*>/g, " ")) &&
      !/data-ak-account/.test(read(p));
  })
);
check(
  "no pin record, sign-in kit or account drawing is vendored",
  !existsSync(join(ROOT, "app-kit.pin.json")) &&
    !existsSync(join(ROOT, "vendor/app-kit/signin-shared")) &&
    !existsSync(join(ROOT, "vendor/app-kit/ui-memberspark/account.js"))
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
