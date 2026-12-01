// app-kit ui-memberspark: the site footer's styles, from MemberSpark's
// own (holding-page styles.css, "Footer closing block"). The seven
// stripes are the standard's colours and never change; the rest uses
// the family tokens where the page has them.
import { FOOTER_STRIPES } from "./footer.js";

export const UI_MEMBERSPARK_FOOTER_CSS = `.ms-footer {
  padding: var(--ms-space-6, 32px) 0 var(--ms-space-7, 48px);
  color: var(--ms-color-text-muted, inherit);
}
.ms-footer__links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--ms-space-2, 8px);
  margin: 0 0 var(--ms-space-4, 16px);
  padding: 0;
  list-style: none;
}
.ms-footer__links li + li::before {
  content: "\\00b7";
  margin-right: var(--ms-space-2, 8px);
}
.ms-footer__links a {
  display: inline-flex;
  align-items: center;
  min-height: var(--ms-size-tap, 44px);
  color: inherit;
}
.ms-footer__note {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.ms-footer__above p {
  margin: 0 0 var(--ms-space-4, 16px);
}
.ms-footer__bar {
  display: flex;
  height: 6px;
  margin-bottom: var(--ms-space-4, 16px);
  border-radius: var(--ms-radius-pill, 999px);
  overflow: hidden;
}
.ms-footer__bar > span {
  flex: 1 1 0;
}
${FOOTER_STRIPES.map((c, i) => `.ms-footer__bar > span:nth-child(${i + 1}) { background: ${c}; }`).join("\n")}
.ms-footer__closing p {
  margin: 0;
}
.ms-footer__closing a {
  color: var(--ms-color-link, inherit);
}
.ms-footer__product {
  color: var(--ms-color-text, inherit);
  font-weight: var(--ms-type-weight-bold, 700);
}
.ms-footer__flag {
  width: auto;
  height: 1em;
  margin-left: 0.25em;
  vertical-align: -0.125em;
}
.ms-footer--center {
  text-align: center;
}
.ms-footer--center .ms-footer__links {
  justify-content: center;
}
`;
