// app-kit ui-memberspark: the site footer (MS-LOOK-34 to -39). The
// site's three links, About, Feedback and Help in that order, with no
// Terms and no policy link (those are reached from Help and Terms);
// then the closing block, which never changes: the seven-stripe bar
// and three lines,
//
//   <Product> © <year>
//   By MemberSpark [flag], a BC non-profit
//   Crafted by makers, for makers.
//
// "MemberSpark" links to memberspark.ca, the flag right after it at
// text height. MemberSpark's own site (`own`) says "A BC non-profit"
// with no By line and no link to itself. An Admin console (`admin`)
// carries no footer. The block follows the site's alignment.

export const FOOTER_STRIPES = ["#a4bc45", "#00eeb9", "#07b9a7", "#372f8f", "#eb208c", "#f9552c", "#fa8c2e"];
const AFFILIATE = "As an Amazon Associate I earn from qualifying purchases.";
const MOTTO = "Crafted by makers, for makers.";

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function flagSvg(prefix, name) {
  const clip = `${prefix}-flag-clip`;
  return `<svg class="ms-footer__flag" width="24" height="16" viewBox="0 0 36 24" role="img" aria-label="${escapeHtml(name)}">` +
    `<clipPath id="${clip}"><rect width="36" height="24" rx="3"/></clipPath><g clip-path="url(#${clip})">` +
    '<rect width="36" height="24" fill="#ffffff"/><rect width="9" height="24" fill="#d80621"/><rect x="27" width="9" height="24" fill="#d80621"/>' +
    '<g transform="translate(18 11.94) scale(0.003763)"><path fill="#d80621" d="m-90 2030 45-863a95 95 0 0 0-111-98l-859 151 116-320a65 65 0 0 0-20-73l-941-762 212-99a65 65 0 0 0 34-79l-186-572 542 115a65 65 0 0 0 73-38l105-247 423 454a65 65 0 0 0 111-57l-204-1052 327 189a65 65 0 0 0 91-27l332-652 332 652a65 65 0 0 0 91 27l327-189-204 1052a65 65 0 0 0 111 57l423-454 105 247a65 65 0 0 0 73 38l542-115-186 572a65 65 0 0 0 34 79l212 99-941 762a65 65 0 0 0-20 73l116 320-859-151a95 95 0 0 0-111 98l45 863z"/></g></g></svg>';
}

// The app's own words for the links and the spoken names, so a page in
// another language reads in it (#127). The kit writes none of its own,
// and the closing block is not among them: it never changes (MS-LOOK-35).
const WORDS = { about: "About", feedback: "Feedback", help: "Help", nav: "Footer", flag: "Canadian flag", newTab: "(opens in a new tab)" };

function footerWords(words) {
  for (const [k, v] of Object.entries(words)) {
    if (!(k in WORDS)) throw new Error(`siteFooterHtml words.${k} is not one of ${Object.keys(WORDS).join(", ")}`);
    if (typeof v !== "string" || !v.trim()) throw new Error(`siteFooterHtml words.${k} needs the app's word`);
  }
  return { ...WORDS, ...words };
}

// `newTab` opens the MemberSpark link in a new tab and says so in the
// app's words.newTab, spoken and not shown (#155).
// `above` is HTML the app wrote, its own words for its own sake
// (MS-LOOK-37), put in as it is. `affiliate` adds the one sentence a
// property with affiliate links carries, verbatim.
export function siteFooterHtml({
  product, year = new Date().getUTCFullYear(), links = { about: "/about", feedback: "/feedback", help: "/help" },
  align = "left", own = false, admin = false, above = "", affiliate = false, prefix = "ft", words = {}, newTab = false,
} = {}) {
  if (admin) return "";
  const w = footerWords(words);
  const name = own ? "MemberSpark" : product;
  if (typeof name !== "string" || !name.trim()) throw new Error("siteFooterHtml needs the product's name");
  if (!/^\d{4}$/.test(String(year))) throw new Error("siteFooterHtml needs a four-digit year");
  if (typeof newTab !== "boolean") throw new Error("siteFooterHtml newTab is true or false");
  if (align !== "left" && align !== "center") throw new Error('siteFooterHtml align is "left" or "center"');
  for (const k of ["about", "feedback", "help"]) {
    if (typeof links?.[k] !== "string" || !links[k]) throw new Error(`siteFooterHtml needs links.${k}`);
  }
  const p = String(prefix).replace(/[^A-Za-z0-9-]/g, "") || "ft";
  // An app that opens every off-site link in a new tab and says so (#155)
  // asks for it; the family markup is otherwise unchanged.
  const msLink = newTab
    ? `<a href="https://memberspark.ca" target="_blank" rel="noopener noreferrer">MemberSpark<span class="ms-footer__note"> ${escapeHtml(w.newTab)}</span></a>`
    : `<a href="https://memberspark.ca">MemberSpark</a>`;
  const by = own
    ? `<p>A BC non-profit ${flagSvg(p, w.flag)}</p>`
    : `<p>By ${msLink}${flagSvg(p, w.flag)}, a BC non-profit</p>`;
  return `<footer class="ms-footer${align === "center" ? " ms-footer--center" : ""}" data-ak-ui>` +
    `<nav aria-label="${escapeHtml(w.nav)}"><ul class="ms-footer__links">` +
    `<li><a href="${escapeHtml(links.about)}">${escapeHtml(w.about)}</a></li>` +
    `<li><a href="${escapeHtml(links.feedback)}">${escapeHtml(w.feedback)}</a></li>` +
    `<li><a href="${escapeHtml(links.help)}">${escapeHtml(w.help)}</a></li>` +
    "</ul></nav>" +
    (above || affiliate ? '<div class="ms-footer__above">' + above + (affiliate ? `<p>${AFFILIATE}</p>` : "") + "</div>" : "") +
    '<div class="ms-footer__bar" aria-hidden="true">' + "<span></span>".repeat(7) + "</div>" +
    '<div class="ms-footer__closing">' +
    `<p class="ms-footer__product">${escapeHtml(name)} © ${year}</p>` + by + `<p>${MOTTO}</p>` +
    "</div></footer>";
}
