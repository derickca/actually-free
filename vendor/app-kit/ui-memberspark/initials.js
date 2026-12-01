// app-kit ui-memberspark: the initials, moved here from
// signin-memberspark/memberspark.js (app-kit #83), which re-exports
// them until v2.0.0.
//
// The initials (#436; the Initials Standard,
// docs/standards/initials.html at the centre): the twelve
// combos, the one drawing of a person's mark, and the one
// picker — the same pieces the centre itself renders (the
// service's src/initials.js; the two copies are one design).
// A product renders the letters and the combo the centre hands
// it — in the sign-in identity beside name and email, and on
// members.account — and never works letters out from a name
// itself: the derivation is the centre's alone (Part 2). The
// picker a product offers in its account screen is this one;
// its form posts the chosen combo's name in the `combo` field
// to the address it is handed, and the product writes the pick
// through members.setInitialsCombo, which answers with the
// person's mark so the new pick renders at once (Part 5).
export const INITIALS_COMBOS = ["Meadow Split", "Sunset Rays", "Mint Waves", "Berry Waves", "Dusk Drift", "Halftone Pop", "Peach Halftone", "Contour", "Lagoon Rings", "Mint Glow", "Ember Glow", "Aurora"];
export const DEFAULT_INITIALS_COMBO = "Aurora";
const INITIALS_META = [
  { name: "Meadow Split", font: "ink", shadow: "grey" },
  { name: "Sunset Rays", font: "paper", shadow: "dark" },
  { name: "Mint Waves", font: "paper", shadow: "dark" },
  { name: "Berry Waves", font: "paper", shadow: "dark" },
  { name: "Dusk Drift", font: "paper", shadow: "dark" },
  { name: "Halftone Pop", font: "paper", shadow: "dark" },
  { name: "Peach Halftone", font: "ink", shadow: "grey" },
  { name: "Contour", font: "ink", shadow: "grey" },
  { name: "Lagoon Rings", font: "ink", shadow: "grey-wide" },
  { name: "Mint Glow", font: "ink", shadow: "grey" },
  { name: "Ember Glow", font: "ink", shadow: "grey" },
  { name: "Aurora", font: "paper", shadow: "dark" }
];
const INITIALS_BY_NAME = new Map(INITIALS_META.map((c) => [c.name, c]));
const INITIALS_DEFS = `<defs>
<radialGradient id="i-pink"><stop offset="0%" stop-color="#eb208c" stop-opacity=".95"/><stop offset="100%" stop-color="#eb208c" stop-opacity="0"/></radialGradient>
<radialGradient id="i-mint"><stop offset="0%" stop-color="#00eeb9" stop-opacity=".9"/><stop offset="100%" stop-color="#00eeb9" stop-opacity="0"/></radialGradient>
<radialGradient id="i-orange"><stop offset="0%" stop-color="#fa8c2e" stop-opacity=".9"/><stop offset="100%" stop-color="#fa8c2e" stop-opacity="0"/></radialGradient>
<linearGradient id="i-dusk" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#372f8f"/><stop offset="52%" stop-color="#eb208c"/><stop offset="100%" stop-color="#fa8c2e"/></linearGradient>
<radialGradient id="i-mintglow" cx="50%" cy="46%" r="78%"><stop offset="0%" stop-color="#eafff7"/><stop offset="38%" stop-color="#7df0cd"/><stop offset="72%" stop-color="#12c2a4"/><stop offset="100%" stop-color="#07594f"/></radialGradient>
<radialGradient id="i-emberglow" cx="50%" cy="46%" r="78%"><stop offset="0%" stop-color="#fffaf0"/><stop offset="38%" stop-color="#ffd9a3"/><stop offset="72%" stop-color="#fa8c2e"/><stop offset="100%" stop-color="#c23a17"/></radialGradient>
<filter id="i-shd" x="-80%" y="-80%" width="260%" height="260%"><feDropShadow dx="0" dy="3.2" stdDeviation="2.9" flood-color="#1d1a2e" flood-opacity="0.92"/></filter>
<filter id="i-shg" x="-80%" y="-80%" width="260%" height="260%"><feDropShadow dx="0" dy="2" stdDeviation="3.6" flood-color="#9a9aa6" flood-opacity="0.34"/></filter>
<filter id="i-shgs" x="-90%" y="-90%" width="280%" height="280%"><feDropShadow dx="0" dy="2.5" stdDeviation="4.6" flood-color="#8f8f9c" flood-opacity="0.42"/></filter>
</defs>`;
const INITIALS_BODIES = {
  "Meadow Split": `<rect width="100" height="100" fill="#7ff3d3"/><path d="M0,60 C30,52 70,40 100,30 L100,100 L0,100 Z" fill="#d1da99"/>`,
  "Sunset Rays": `<rect width="100" height="100" fill="#fff8ee"/><polygon points="0,100 0.0,-110.0 32.9,-107.4" fill="#f9552c"/><polygon points="0,100 32.9,-107.4 64.9,-99.7" fill="#fa8c2e"/><polygon points="0,100 64.9,-99.7 95.3,-87.1" fill="#f9552c"/><polygon points="0,100 95.3,-87.1 123.4,-69.9" fill="#fa8c2e"/><polygon points="0,100 123.4,-69.9 148.5,-48.5" fill="#f9552c"/><polygon points="0,100 148.5,-48.5 169.9,-23.4" fill="#fa8c2e"/><polygon points="0,100 169.9,-23.4 187.1,4.7" fill="#f9552c"/><polygon points="0,100 187.1,4.7 199.7,35.1" fill="#fa8c2e"/><polygon points="0,100 199.7,35.1 207.4,67.1" fill="#f9552c"/><polygon points="0,100 207.4,67.1 210.0,100.0" fill="#fa8c2e"/>`,
  "Mint Waves": `<rect width="100" height="100" fill="#00eeb9"/><path d="M0,46 C20,38 35,54 55,47 C75,40 88,50 100,45 L100,100 L0,100 Z" fill="#07b9a7"/><path d="M0,54 C22,47 38,61 58,54 C78,48 88,57 100,52 L100,100 L0,100 Z" fill="#372f8f"/>`,
  "Berry Waves": `<rect width="100" height="100" fill="#eb208c"/><path d="M0,50 C25,42 40,60 60,52 C80,45 90,54 100,50 L100,100 L0,100 Z" fill="#372f8f"/><path d="M0,76 C25,69 40,83 60,76 C80,70 90,79 100,75 L100,100 L0,100 Z" fill="#f9552c"/>`,
  "Dusk Drift": `<rect width="100" height="100" fill="url(#i-dusk)"/>`,
  "Halftone Pop": `<rect width="100" height="100" fill="#372f8f"/><circle cx="5" cy="5" r="0.9" fill="#00eeb9"/><circle cx="16" cy="5" r="1.1" fill="#00eeb9"/><circle cx="27" cy="5" r="1.2" fill="#00eeb9"/><circle cx="38" cy="5" r="1.4" fill="#00eeb9"/><circle cx="49" cy="5" r="1.6" fill="#00eeb9"/><circle cx="60" cy="5" r="1.8" fill="#00eeb9"/><circle cx="71" cy="5" r="2.0" fill="#00eeb9"/><circle cx="82" cy="5" r="2.2" fill="#00eeb9"/><circle cx="93" cy="5" r="2.4" fill="#00eeb9"/><circle cx="5" cy="16" r="1.1" fill="#00eeb9"/><circle cx="16" cy="16" r="1.2" fill="#00eeb9"/><circle cx="27" cy="16" r="1.4" fill="#00eeb9"/><circle cx="38" cy="16" r="1.6" fill="#00eeb9"/><circle cx="49" cy="16" r="1.8" fill="#00eeb9"/><circle cx="60" cy="16" r="2.0" fill="#00eeb9"/><circle cx="71" cy="16" r="2.2" fill="#00eeb9"/><circle cx="82" cy="16" r="2.4" fill="#00eeb9"/><circle cx="93" cy="16" r="2.6" fill="#00eeb9"/><circle cx="5" cy="27" r="1.2" fill="#00eeb9"/><circle cx="16" cy="27" r="1.4" fill="#00eeb9"/><circle cx="27" cy="27" r="1.6" fill="#00eeb9"/><circle cx="38" cy="27" r="1.8" fill="#00eeb9"/><circle cx="49" cy="27" r="2.0" fill="#00eeb9"/><circle cx="60" cy="27" r="2.2" fill="#00eeb9"/><circle cx="71" cy="27" r="2.4" fill="#00eeb9"/><circle cx="82" cy="27" r="2.6" fill="#00eeb9"/><circle cx="93" cy="27" r="2.7" fill="#00eeb9"/><circle cx="5" cy="38" r="1.4" fill="#00eeb9"/><circle cx="16" cy="38" r="1.6" fill="#00eeb9"/><circle cx="27" cy="38" r="1.8" fill="#00eeb9"/><circle cx="38" cy="38" r="2.0" fill="#00eeb9"/><circle cx="49" cy="38" r="2.2" fill="#00eeb9"/><circle cx="60" cy="38" r="2.4" fill="#00eeb9"/><circle cx="71" cy="38" r="2.6" fill="#00eeb9"/><circle cx="82" cy="38" r="2.7" fill="#00eeb9"/><circle cx="93" cy="38" r="2.9" fill="#00eeb9"/><circle cx="5" cy="49" r="1.6" fill="#00eeb9"/><circle cx="16" cy="49" r="1.8" fill="#00eeb9"/><circle cx="27" cy="49" r="2.0" fill="#00eeb9"/><circle cx="38" cy="49" r="2.2" fill="#00eeb9"/><circle cx="49" cy="49" r="2.4" fill="#00eeb9"/><circle cx="60" cy="49" r="2.6" fill="#00eeb9"/><circle cx="71" cy="49" r="2.7" fill="#00eeb9"/><circle cx="82" cy="49" r="2.9" fill="#00eeb9"/><circle cx="93" cy="49" r="3.1" fill="#00eeb9"/><circle cx="5" cy="60" r="1.8" fill="#00eeb9"/><circle cx="16" cy="60" r="2.0" fill="#00eeb9"/><circle cx="27" cy="60" r="2.2" fill="#00eeb9"/><circle cx="38" cy="60" r="2.4" fill="#00eeb9"/><circle cx="49" cy="60" r="2.6" fill="#00eeb9"/><circle cx="60" cy="60" r="2.7" fill="#00eeb9"/><circle cx="71" cy="60" r="2.9" fill="#00eeb9"/><circle cx="82" cy="60" r="3.1" fill="#00eeb9"/><circle cx="93" cy="60" r="3.3" fill="#00eeb9"/><circle cx="5" cy="71" r="2.0" fill="#00eeb9"/><circle cx="16" cy="71" r="2.2" fill="#00eeb9"/><circle cx="27" cy="71" r="2.4" fill="#00eeb9"/><circle cx="38" cy="71" r="2.6" fill="#00eeb9"/><circle cx="49" cy="71" r="2.7" fill="#00eeb9"/><circle cx="60" cy="71" r="2.9" fill="#00eeb9"/><circle cx="71" cy="71" r="3.1" fill="#00eeb9"/><circle cx="82" cy="71" r="3.3" fill="#00eeb9"/><circle cx="93" cy="71" r="3.5" fill="#00eeb9"/><circle cx="5" cy="82" r="2.2" fill="#00eeb9"/><circle cx="16" cy="82" r="2.4" fill="#00eeb9"/><circle cx="27" cy="82" r="2.6" fill="#00eeb9"/><circle cx="38" cy="82" r="2.7" fill="#00eeb9"/><circle cx="49" cy="82" r="2.9" fill="#00eeb9"/><circle cx="60" cy="82" r="3.1" fill="#00eeb9"/><circle cx="71" cy="82" r="3.3" fill="#00eeb9"/><circle cx="82" cy="82" r="3.5" fill="#00eeb9"/><circle cx="93" cy="82" r="3.7" fill="#00eeb9"/><circle cx="5" cy="93" r="2.4" fill="#00eeb9"/><circle cx="16" cy="93" r="2.6" fill="#00eeb9"/><circle cx="27" cy="93" r="2.7" fill="#00eeb9"/><circle cx="38" cy="93" r="2.9" fill="#00eeb9"/><circle cx="49" cy="93" r="3.1" fill="#00eeb9"/><circle cx="60" cy="93" r="3.3" fill="#00eeb9"/><circle cx="71" cy="93" r="3.5" fill="#00eeb9"/><circle cx="82" cy="93" r="3.7" fill="#00eeb9"/><circle cx="93" cy="93" r="3.9" fill="#00eeb9"/>`,
  "Peach Halftone": `<rect width="100" height="100" fill="#fff8ee"/><circle cx="5" cy="5" r="4.2" fill="#f9552c"/><circle cx="16" cy="5" r="3.8" fill="#f9552c"/><circle cx="27" cy="5" r="3.5" fill="#f9552c"/><circle cx="38" cy="5" r="3.3" fill="#f9552c"/><circle cx="49" cy="5" r="3.2" fill="#f9552c"/><circle cx="60" cy="5" r="3.2" fill="#f9552c"/><circle cx="71" cy="5" r="3.4" fill="#f9552c"/><circle cx="82" cy="5" r="3.7" fill="#f9552c"/><circle cx="93" cy="5" r="4.1" fill="#f9552c"/><circle cx="5" cy="16" r="3.8" fill="#f9552c"/><circle cx="16" cy="16" r="3.3" fill="#f9552c"/><circle cx="27" cy="16" r="3.0" fill="#f9552c"/><circle cx="38" cy="16" r="2.7" fill="#f9552c"/><circle cx="49" cy="16" r="2.6" fill="#f9552c"/><circle cx="60" cy="16" r="2.6" fill="#f9552c"/><circle cx="71" cy="16" r="2.9" fill="#f9552c"/><circle cx="82" cy="16" r="3.3" fill="#f9552c"/><circle cx="93" cy="16" r="3.7" fill="#f9552c"/><circle cx="5" cy="27" r="3.5" fill="#f9552c"/><circle cx="16" cy="27" r="3.0" fill="#f9552c"/><circle cx="27" cy="27" r="2.5" fill="#f9552c"/><circle cx="38" cy="27" r="2.1" fill="#f9552c"/><circle cx="49" cy="27" r="1.8" fill="#f9552c"/><circle cx="60" cy="27" r="2.0" fill="#f9552c"/><circle cx="71" cy="27" r="2.4" fill="#f9552c"/><circle cx="82" cy="27" r="2.9" fill="#f9552c"/><circle cx="93" cy="27" r="3.4" fill="#f9552c"/><circle cx="5" cy="38" r="3.3" fill="#f9552c"/><circle cx="16" cy="38" r="2.7" fill="#f9552c"/><circle cx="27" cy="38" r="2.1" fill="#f9552c"/><circle cx="38" cy="38" r="1.3" fill="#f9552c"/><circle cx="49" cy="38" r="0.9" fill="#f9552c"/><circle cx="60" cy="38" r="1.2" fill="#f9552c"/><circle cx="71" cy="38" r="1.9" fill="#f9552c"/><circle cx="82" cy="38" r="2.6" fill="#f9552c"/><circle cx="93" cy="38" r="3.1" fill="#f9552c"/><circle cx="5" cy="49" r="3.2" fill="#f9552c"/><circle cx="16" cy="49" r="2.6" fill="#f9552c"/><circle cx="27" cy="49" r="1.8" fill="#f9552c"/><circle cx="38" cy="49" r="0.9" fill="#f9552c"/><circle cx="49" cy="49" r="0.3" fill="#f9552c"/><circle cx="60" cy="49" r="0.8" fill="#f9552c"/><circle cx="71" cy="49" r="1.6" fill="#f9552c"/><circle cx="82" cy="49" r="2.5" fill="#f9552c"/><circle cx="93" cy="49" r="3.1" fill="#f9552c"/><circle cx="5" cy="60" r="3.2" fill="#f9552c"/><circle cx="16" cy="60" r="2.6" fill="#f9552c"/><circle cx="27" cy="60" r="2.0" fill="#f9552c"/><circle cx="38" cy="60" r="1.2" fill="#f9552c"/><circle cx="49" cy="60" r="0.8" fill="#f9552c"/><circle cx="60" cy="60" r="1.1" fill="#f9552c"/><circle cx="71" cy="60" r="1.9" fill="#f9552c"/><circle cx="82" cy="60" r="2.5" fill="#f9552c"/><circle cx="93" cy="60" r="3.1" fill="#f9552c"/><circle cx="5" cy="71" r="3.4" fill="#f9552c"/><circle cx="16" cy="71" r="2.9" fill="#f9552c"/><circle cx="27" cy="71" r="2.4" fill="#f9552c"/><circle cx="38" cy="71" r="1.9" fill="#f9552c"/><circle cx="49" cy="71" r="1.6" fill="#f9552c"/><circle cx="60" cy="71" r="1.9" fill="#f9552c"/><circle cx="71" cy="71" r="2.3" fill="#f9552c"/><circle cx="82" cy="71" r="2.8" fill="#f9552c"/><circle cx="93" cy="71" r="3.3" fill="#f9552c"/><circle cx="5" cy="82" r="3.7" fill="#f9552c"/><circle cx="16" cy="82" r="3.3" fill="#f9552c"/><circle cx="27" cy="82" r="2.9" fill="#f9552c"/><circle cx="38" cy="82" r="2.6" fill="#f9552c"/><circle cx="49" cy="82" r="2.5" fill="#f9552c"/><circle cx="60" cy="82" r="2.5" fill="#f9552c"/><circle cx="71" cy="82" r="2.8" fill="#f9552c"/><circle cx="82" cy="82" r="3.2" fill="#f9552c"/><circle cx="93" cy="82" r="3.6" fill="#f9552c"/><circle cx="5" cy="93" r="4.1" fill="#f9552c"/><circle cx="16" cy="93" r="3.7" fill="#f9552c"/><circle cx="27" cy="93" r="3.4" fill="#f9552c"/><circle cx="38" cy="93" r="3.1" fill="#f9552c"/><circle cx="49" cy="93" r="3.1" fill="#f9552c"/><circle cx="60" cy="93" r="3.1" fill="#f9552c"/><circle cx="71" cy="93" r="3.3" fill="#f9552c"/><circle cx="82" cy="93" r="3.6" fill="#f9552c"/><circle cx="93" cy="93" r="4.0" fill="#f9552c"/>`,
  "Contour": `<rect width="100" height="100" fill="#fff8ee"/><circle cx="82" cy="14" r="9" fill="none" stroke="#07b9a7" stroke-width="4.5"/><circle cx="82" cy="14" r="19.5" fill="none" stroke="#00eeb9" stroke-width="4.5"/><circle cx="82" cy="14" r="30" fill="none" stroke="#a4bc45" stroke-width="4.5"/><circle cx="82" cy="14" r="40.5" fill="none" stroke="#07b9a7" stroke-width="4.5"/><circle cx="82" cy="14" r="51" fill="none" stroke="#00eeb9" stroke-width="4.5"/><circle cx="82" cy="14" r="61.5" fill="none" stroke="#a4bc45" stroke-width="4.5"/><circle cx="82" cy="14" r="72" fill="none" stroke="#07b9a7" stroke-width="4.5"/><circle cx="82" cy="14" r="82.5" fill="none" stroke="#00eeb9" stroke-width="4.5"/><circle cx="82" cy="14" r="93" fill="none" stroke="#a4bc45" stroke-width="4.5"/><circle cx="82" cy="14" r="103.5" fill="none" stroke="#07b9a7" stroke-width="4.5"/><circle cx="82" cy="14" r="114" fill="none" stroke="#00eeb9" stroke-width="4.5"/><circle cx="82" cy="14" r="124.5" fill="none" stroke="#a4bc45" stroke-width="4.5"/>`,
  "Lagoon Rings": `<rect width="100" height="100" fill="#b8146d"/><circle cx="14" cy="86" r="126" fill="#b8146d"/><circle cx="14" cy="86" r="108" fill="#eb208c"/><circle cx="14" cy="86" r="90" fill="#fbcfe4"/><circle cx="14" cy="86" r="72" fill="#f58ec2"/><circle cx="14" cy="86" r="54" fill="#fbcfe4"/><circle cx="14" cy="86" r="36" fill="#f58ec2"/><circle cx="14" cy="86" r="18" fill="#eb208c"/>`,
  "Mint Glow": `<rect width="100" height="100" fill="url(#i-mintglow)"/>`,
  "Ember Glow": `<rect width="100" height="100" fill="url(#i-emberglow)"/>`,
  "Aurora": `<rect width="100" height="100" fill="#372f8f"/><circle cx="16" cy="12" r="48" fill="url(#i-pink)"/><circle cx="88" cy="84" r="52" fill="url(#i-mint)"/><circle cx="84" cy="8" r="34" fill="url(#i-orange)"/><circle cx="10" cy="88" r="30" fill="url(#i-mint)" opacity="0.7"/>`
};
const INITIALS_SHADOW_SUFFIX = { dark: "shd", grey: "shg", "grey-wide": "shgs" };
const INITIALS_FONT_FILL = { ink: "#1d1a2e", paper: "#fff8ee" };
// Letter size as a share of the box (Part 2): two letters stand
// at 34% in paper and 36% in ink; a single letter at 42% in
// paper and 45% in ink. The box is 100 units, so the share is
// the font-size.
const INITIALS_LETTER_SIZE = { ink: { two: 36, one: 45 }, paper: { two: 34, one: 42 } };

// One combo drawn with the letters it is given: the standard's
// drawing, its pattern clipped by the circle, the letters
// centred in the combo's colour at Part 2's size, carrying the
// combo's Part 3 shadow. An unknown combo name draws Aurora,
// the assigned default. Every id in the drawing is re-prefixed
// with `prefix` (letters, digits and dashes), so a page can
// stand many marks at once. Decorative unless a title is
// handed in.
export function initialsSvg(combo, letters, prefix = "ix", title = null) {
  const meta = INITIALS_BY_NAME.get(combo) || INITIALS_BY_NAME.get(DEFAULT_INITIALS_COMBO);
  const p = String(prefix || "ix").replace(/[^A-Za-z0-9-]/g, "") || "ix";
  const escText = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const defs = INITIALS_DEFS.replaceAll('id="i-', 'id="' + p + "-");
  const body = INITIALS_BODIES[meta.name].replaceAll("url(#i-", "url(#" + p + "-");
  const text = String(letters == null ? "" : letters);
  const size = INITIALS_LETTER_SIZE[meta.font][text.length > 1 ? "two" : "one"];
  const label = title ? ' role="img" aria-label="' + escText(title) + '"' : ' aria-hidden="true"';
  return '<svg viewBox="0 0 100 100"' + label + ">" +
    defs +
    '<clipPath id="' + p + '-clip"><circle cx="50" cy="50" r="50"/></clipPath>' +
    '<g clip-path="url(#' + p + '-clip)">' + body + "</g>" +
    '<text x="50" y="51" font-family="\'Bricolage Grotesque\',sans-serif" text-anchor="middle" dominant-baseline="central" font-size="' + size + '" font-weight="800" fill="' + INITIALS_FONT_FILL[meta.font] + '" filter="url(#' + p + "-" + INITIALS_SHADOW_SUFFIX[meta.shadow] + ')">' + escText(text) + "</text>" +
    "</svg>";
}

// The one picker (Part 5), as markup: a grid of the twelve,
// each drawn with the person's own letters, the combo's name
// standing under its drawing, the current pick marked — the
// radio stands checked and the option carries the current
// class. Styling rides the ms-picker classes, the centre's own
// account page carrying the same design.
export function initialsPicker({ current, letters, action }) {
  const cur = INITIALS_BY_NAME.has(current) ? current : DEFAULT_INITIALS_COMBO;
  const options = INITIALS_META.map((c, i) => {
    const checked = c.name === cur;
    return '<label class="ms-picker__option' + (checked ? " ms-picker__option--current" : "") + '">' +
      '<input type="radio" name="combo" value="' + c.name + '"' + (checked ? " checked" : "") + ">" +
      '<span class="ms-picker__mark">' + initialsSvg(c.name, letters, "pk" + i) + "</span>" +
      '<span class="ms-picker__name">' + c.name + "</span>" +
      "</label>";
  }).join("");
  return '<form method="post" action="' + escapeAttr(action) + '" class="ms-picker">' +
    '<div class="ms-picker__grid" role="radiogroup" aria-label="Initials background">' + options + "</div>" +
    '<p><button class="ms-btn ms-btn--secondary" type="submit">Save initials</button></p>' +
    "</form>";
}

function escapeAttr(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// The signed-in Account control (MS-LOOK-9): the person's initials on
// the combo they chose, both as the centre hands them (identity
// `initials` and `initials_combo`; no pick stands on Aurora), drawn at
// the icons' 20px in the 44px touch area. The drawing is hidden from
// readers, and the link's name starts with its letters, then the
// control's label, so the visible text stands in the name (WCAG 2.5.3,
// #135). `prefix` keeps the drawing's
// ids apart where a page stands two controls (two header rows).
// `className` is the app's own classes, put after the kit's.
export function accountSignedInHtml({ letters, combo, href = "/account", label = "Account", prefix = "hdr", className = "" }) {
  const cls = className ? " " + escapeAttr(className) : "";
  return `<a class="ms-account ms-account--in${cls}" href="${escapeAttr(href)}" aria-label="${escapeAttr(letters ? `${letters}, ${label}` : label)}" data-ak-ui data-ms-account-in>` +
    initialsSvg(combo, letters, prefix) + "</a>";
}

// app-kit #141 (owner rulings 2026-11-29; EV-SIGN-9, EV-SIGN-10 shape A):
// signed in, the initials open ui-shared's account menu (its data
// attributes, so wireAccountControl runs it). The menu holds the person's
// name, the app's own rows, and exactly one "Sign out": MemberSpark's
// sign-out, a POST to handle()'s sign-out road, which ends the MemberSpark
// session and every app's. An app row that is a sign-out of any kind is
// refused; "Sign out everywhere" stands on MemberSpark's account page only.
const LOG_OUT_GLYPH =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/></svg>';
const SIGN_OUT_LABEL = /\b(sign|log)[\s-]*(out|off)\b/i;
const SIGN_OUT_HREF = /(sign|log)[-_]?(out|off)/i;

// #152: `adminPlaces` ({ name, href } list, the app's choice from the person's
// roles) replaces `items`: empty is the plain link to `accountHref`; otherwise
// the menu is Account, then each place. `items` stays for an app not yet moved.
export function accountMenuHtml({ id, letters, combo, name, label = "Account", items = [], adminPlaces, accountHref = "/account", prefix = "hdr" }) {
  // The same rows as ui-shared's accountItems, written out here: this file loads alone and imports nothing (#120).
  if (adminPlaces !== undefined) {
    if (!Array.isArray(adminPlaces)) throw new Error("adminPlaces must be a list of { name, href }");
    items = [{ href: accountHref, label: "Account" }];
    for (const p of adminPlaces) {
      if (!p || typeof p.name !== "string" || !p.name.trim()) throw new Error("an admin place needs a name");
      if (typeof p.href !== "string" || !p.href.trim()) throw new Error(`the admin place "${p.name}" needs an href`);
      items.push({ href: p.href, label: p.name });
    }
  }
  if (typeof id !== "string" || !/^[A-Za-z][\w-]*$/.test(id)) throw new Error("accountMenuHtml needs an id: a letter, then letters, digits, - or _");
  for (const it of items) {
    if (SIGN_OUT_LABEL.test(String(it.label)) || SIGN_OUT_HREF.test(String(it.href))) {
      throw new Error(`accountMenuHtml: Sign out stands at the foot of the account page, never in the header (EV-SIGN-9); the row "${it.label}" (${it.href}) is a sign-out`);
    }
  }
  // One destination is the plain link, not a one-line menu (owner 2026-11-29).
  if (items.length <= 1) return accountSignedInHtml({ letters, combo, href: items.length ? items[0].href : accountHref, label, prefix });
  const menuId = `${id}-menu`;
  return `<div class="ms-account-menu" data-ak-ui data-ak-account data-ms-account-in>` +
    `<button type="button" class="ms-account ms-account--in" data-ak-account-button aria-haspopup="true" aria-expanded="false" aria-controls="${menuId}" aria-label="${escapeAttr(letters ? `${letters}, ${label}` : label)}">` +
    initialsSvg(combo, letters, prefix) + "</button>" +
    `<ul id="${menuId}" data-ak-account-menu hidden>` +
    items.map((it) => `<li><a href="${escapeAttr(it.href)}">${escapeAttr(it.label)}</a></li>`).join("") +
    "</ul></div>";
}

// The app's one Sign out, at the foot of its account page (EV-SIGN-9, owner
// 2026-11-29): MemberSpark's sign-out, a POST to handle()'s sign-out road,
// which ends the MemberSpark session and every app's, with no confirmation.
export function signOutHtml({ action = "/auth/memberspark/sign-out" } = {}) {
  if (typeof action !== "string" || !action.startsWith("/") || action.startsWith("//")) {
    throw new Error("signOutHtml: action must be a path of the app's own, such as \"/auth/memberspark/sign-out\"");
  }
  return `<form method="post" action="${escapeAttr(action)}" data-ak-ui data-ms-sign-out><button type="submit">${LOG_OUT_GLYPH}Sign out</button></form>`;
}
