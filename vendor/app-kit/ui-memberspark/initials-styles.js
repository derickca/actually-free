// app-kit ui-memberspark: the initials' styles. The font comes with
// the kit (fonts/, under its SIL Open Font Licence), so no app loads
// it separately: the app serves the kit's fonts/ folder and names the
// file's address here. The picker's styles were the centre's account
// page's alone until now (spec 02, C2). Family tokens are used where
// the page has them.
export const INITIALS_FONT_FILE = "bricolage-grotesque-latin.a79fdb52.woff2";

export function uiMembersparkInitialsCss({ fontUrl } = {}) {
  if (typeof fontUrl !== "string" || !fontUrl || /['"()\\\s;{}]/.test(fontUrl)) {
    throw new Error("uiMembersparkInitialsCss needs fontUrl: the address the app serves the kit's " + INITIALS_FONT_FILE + " at");
  }
  return `@font-face { font-family: 'Bricolage Grotesque'; font-style: normal; font-weight: 600 800; font-display: swap; src: url('${fontUrl}') format('woff2'); }
.ms-account--in > svg {
  display: block;
  width: 20px;
  height: 20px;
}
.ms-picker__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: var(--ms-space-3, 12px);
  margin: var(--ms-space-3, 12px) 0;
}
.ms-picker__option {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ms-space-2, 8px);
  padding: var(--ms-space-3, 12px);
  border: 2px solid transparent;
  border-radius: var(--ms-radius-md, 12px);
  cursor: pointer;
}
.ms-picker__option input {
  position: absolute;
  opacity: 0;
  inset: 0;
  margin: 0;
  cursor: pointer;
}
.ms-picker__option:has(input:checked) {
  border-color: var(--ms-color-accent, #eb208c);
  background: var(--ms-color-surface-muted, rgba(127, 127, 127, 0.12));
}
.ms-picker__option:focus-within {
  outline: 2px solid var(--ms-color-focus, currentColor);
  outline-offset: 2px;
}
.ms-picker__mark > svg {
  display: block;
  width: 56px;
  height: 56px;
}
.ms-picker__name {
  font-size: var(--ms-type-size-sm, 0.875rem);
  text-align: center;
}
`;
}
