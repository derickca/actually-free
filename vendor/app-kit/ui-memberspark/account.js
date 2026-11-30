// app-kit ui-memberspark: the signed-out Account control (MS-LOOK-9
// and -11). The person glyph inside a dashed ring, drawn as one 20px
// glyph whose circle is the neighbouring circled icons' own (r 10 of
// 24, Ø16.67px), centred in a 44px touch area. Its accessible name is
// the control's; the "Sign in" label beside it is a pop, hidden from
// readers, and stands only on hover, focus, a tap or a nudge.

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const RING_GLYPH =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<circle class="ms-account__ring" cx="12" cy="12" r="10" pathLength="60" stroke-dasharray="3 2"/>' +
  '<circle cx="12" cy="10" r="3"/><path d="M7 20.662V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.662"/></svg>';

// `href` is the app's own sign-in door; MemberSpark's is /account.
// `className` is the app's own classes, put after the kit's. `pop` is
// the app's own word for the pop, for a page in another language (#127).
export function accountSignedOutHtml({ href = "/account", label = "Account", className = "", pop = "Sign in" } = {}) {
  if (typeof pop !== "string" || !pop.trim()) throw new Error("accountSignedOutHtml pop needs the app's word");
  const cls = className ? " " + escapeHtml(className) : "";
  return `<a class="ms-account${cls}" href="${escapeHtml(href)}" aria-label="${escapeHtml(label)}" data-ak-ui data-ak-account-signin data-ms-account-out>` +
    RING_GLYPH + `<span class="ms-account__pop" aria-hidden="true">${escapeHtml(pop)}</span></a>`;
}
