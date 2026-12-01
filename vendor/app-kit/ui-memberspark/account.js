// app-kit ui-memberspark: the signed-out Account control (MS-LOOK-9
// and -11; agents-policy DECISIONS.md 2026-11-30, the sign-in arrow).
// The Lucide log-in arrow, one 20px glyph in currentColor, centred in a
// 44px touch area. Its name, "Sign in", is aria-label only: the control
// shows no word and no ring.

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ARROW_GLYPH =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/></svg>';

// `href` is the app's own sign-in door; MemberSpark's is /account.
// `className` is the app's own classes, put after the kit's. `label` is
// the control's accessible name, the app's own word for a page in
// another language (#127); it is never visible text.
export function accountSignedOutHtml({ href = "/account", label = "Sign in", className = "" } = {}) {
  const cls = className ? " " + escapeHtml(className) : "";
  return `<a class="ms-account${cls}" href="${escapeHtml(href)}" aria-label="${escapeHtml(label)}" data-ak-ui data-ak-account-signin data-ms-account-out>` +
    ARROW_GLYPH + "</a>";
}
