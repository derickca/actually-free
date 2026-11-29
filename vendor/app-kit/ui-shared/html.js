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
export function accountControlHtml({ id, label, button = "", items = [], className = "" }) {
  if (typeof id !== "string" || !/^[A-Za-z][\w-]*$/.test(id)) throw new Error("accountControlHtml needs an id: a letter, then letters, digits, - or _");
  if (typeof label !== "string" || !label.trim()) throw new Error("accountControlHtml needs a label, the button's accessible name");
  const cls = className ? ` class="${escapeHtml(className)}"` : "";
  const menuId = `${id}-menu`;
  return `<div${cls} data-ak-ui data-ak-account>` +
    `<button type="button" data-ak-account-button aria-expanded="false" aria-controls="${menuId}" aria-label="${escapeHtml(label)}">${button}</button>` +
    `<ul id="${menuId}" data-ak-account-menu hidden>` +
    items.map((it) => `<li><a href="${escapeHtml(it.href)}">${escapeHtml(it.label)}</a></li>`).join("") +
    "</ul></div>";
}
