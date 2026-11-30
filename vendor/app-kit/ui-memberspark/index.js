// app-kit ui-memberspark (spec 02): the MemberSpark family look, on
// ui-shared's behaviour. nudge.js is the page's half; serve it to the
// browser beside ui-shared/. Serve fonts/ too, for the initials.
// accountMenuHtml (#141) is the signed-in control with its menu: the
// person's name, the app's rows and exactly one Sign out.
export { accountSignedOutHtml } from "./account.js";
export { startAccountNudge, NUDGE_DELAYS } from "./nudge.js";
export { UI_MEMBERSPARK_ACCOUNT_CSS } from "./styles.js";
export { INITIALS_COMBOS, DEFAULT_INITIALS_COMBO, initialsSvg, initialsPicker, accountSignedInHtml, accountMenuHtml, signOutHtml } from "./initials.js";
export { uiMembersparkInitialsCss, INITIALS_FONT_FILE } from "./initials-styles.js";
export { siteFooterHtml, FOOTER_STRIPES } from "./footer.js";
export { UI_MEMBERSPARK_FOOTER_CSS } from "./footer-styles.js";
