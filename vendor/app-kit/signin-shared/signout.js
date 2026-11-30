// app-kit signin-shared: sign-out (spec 01, "Sign-out").
//
// One road: a POST from the app's own pages ends this browser's session,
// clears its cookie and serves the signed-out page in the product's words
// ({ title, body }). A GET, or a POST from another site, ends nothing.
// signin-memberspark sends the browser on to the centre's sign-out after
// this; that is its own road.
//
// The switch-account warning stands wherever a person could switch
// accounts while still signed in.

import { escapeHtml, htmlResponse, readCookie, shellOf } from "./html.js";

export const SWITCH_ACCOUNT_WARNING = "Until you sign out, anyone using this browser continues as you.";

export function switchAccountWarning() {
  return `<p class="app-kit-switch-account">${escapeHtml(SWITCH_ACCOUNT_WARNING)}</p>`;
}

export async function signOut(request, { store, cookieName, page, shell }) {
  const render = shellOf(shell);
  if (request.method !== "POST") {
    return new Response("Sign out with the sign-out button.", { status: 405, headers: { allow: "POST" } });
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return new Response("Sign-out refused from another site.", { status: 403 });
  }
  const id = readCookie(request, cookieName);
  if (id) await store.end(id);
  const html = render(page.title, `<main><h1>${escapeHtml(page.title)}</h1><p>${escapeHtml(page.body)}</p></main>`, { kind: "signed_out", status: 200 });
  return htmlResponse(html, 200, {
    "set-cookie": `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
  });
}
