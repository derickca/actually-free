// app-kit ui-shared: the account control's markup, the shape
// account-control.js wires. The look (ui-memberspark or ui-local)
// supplies the class and what the button shows.

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// `button` is HTML the look itself made (a mark, the initials) and is
// put in as it is; every other value is escaped. `label` is the
// button's accessible name.
// `who` is the signed-in person as the app names them (an email or a name),
// shown as the menu's first line, not a link (litfish #540).
export function accountControlHtml({ id, label, button = "", items = [], className = "", who = "" }) {
  if (typeof id !== "string" || !/^[A-Za-z][\w-]*$/.test(id)) throw new Error("accountControlHtml needs an id: a letter, then letters, digits, - or _");
  if (typeof label !== "string" || !label.trim()) throw new Error("accountControlHtml needs a label, the button's accessible name");
  const cls = className ? ` class="${escapeHtml(className)}"` : "";
  const menuId = `${id}-menu`;
  return `<div${cls} data-ak-ui data-ak-account>` +
    `<button type="button" data-ak-account-button aria-haspopup="true" aria-expanded="false" aria-controls="${menuId}" aria-label="${escapeHtml(label)}">${button}</button>` +
    `<ul id="${menuId}" data-ak-account-menu hidden>` +
    (who ? `<li data-ak-account-who>${escapeHtml(who)}</li>` : "") +
    items.map((it) => `<li><a href="${escapeHtml(it.href)}">${escapeHtml(it.label)}</a></li>`).join("") +
    "</ul></div>";
}

// app-kit #152 (owner ruling 2026-11-30, AK-1a): the rows of the account
// control. The app passes `adminPlaces`, a list of { name, href } it chose
// from the person's roles (the kit decides no roles). Account comes first,
// then each place by name in the order given. An empty or missing list is
// Account alone, which the looks draw as the plain link. Sign out is never a
// row (EV-SIGN-9).
const SIGN_OUT_LABEL = /\b(sign|log)[\s-]*(out|off)\b/i;
const SIGN_OUT_HREF = /(sign|log)[-_]?(out|off)/i;

export function accountItems({ adminPlaces = [], accountHref = "/account", accountLabel = "Account" } = {}) {
  if (!Array.isArray(adminPlaces)) throw new Error("adminPlaces must be a list of { name, href }");
  const items = [{ href: accountHref, label: accountLabel }];
  for (const p of adminPlaces) {
    if (!p || typeof p.name !== "string" || !p.name.trim()) throw new Error("an admin place needs a name");
    if (typeof p.href !== "string" || !p.href.trim()) throw new Error(`the admin place "${p.name}" needs an href`);
    if (SIGN_OUT_LABEL.test(p.name) || SIGN_OUT_HREF.test(p.href)) {
      throw new Error(`Sign out stands at the foot of the account page, never in the header (EV-SIGN-9); the place "${p.name}" (${p.href}) is a sign-out`);
    }
    items.push({ href: p.href, label: p.name });
  }
  return items;
}
