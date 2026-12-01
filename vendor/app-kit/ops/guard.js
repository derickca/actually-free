// app-kit #157 (agents-policy DECISIONS.md 2026-11-30, AK-1a): the one guard
// every app calls for each admin place it has (Ops and any other). A visitor
// who is not a signed-in admin of that place gets the app's own not-found
// answer: no sign-in screen, no access-denied page, no redirect, nothing
// that says the page exists. Plain Web-standard JavaScript, imports nothing.
//
//   const guard = adminPlaceGuard({
//     session: (request) => currentSession(request, options, env), // the person's session or null
//     admits: (session, place) => session.roles.includes(place),   // true only for an admin of that place
//     notFound: (request) => notFoundPage(request),                // the app's ordinary 404, the one a missing path gets
//   });
//   const refused = await guard(request, "ops");
//   if (refused) return refused;                                   // null: a signed-in admin, go on
//
// The automatic sign-in has its chance first: the app's not-found page runs
// checkArrival like every page, and its bounce returns to the same address.
// The session is read afresh on every call, so an admin the arrival has
// signed in is admitted on the return. A lookup that throws, or an admits
// that does not answer exactly true, refuses with the 404 (never a 500).
//
// app-kit #165, the read-only Ops grant: an app with read admins passes
// acts(session, place), true only where the admin may act. A read admin is
// admitted to the page; every action road (any write, act, filing, role
// change) first asks `await guard.refuseAct(request, place)` and returns
// what it gives: null for an admin who may act, the 403 read-only answer for
// a read admin, the 404 for anyone else. `guard.readOnly(request, place)`
// says whether to draw the action buttons disabled, with readOnlyAttrs().
// Without acts() every admin acts, as before.
export const READ_ONLY_LINE = "Your Ops grant is read-only: you can look, but not act.";
export const readOnlyAttrs = (readOnly) => (readOnly ? ` disabled aria-disabled="true" title="${READ_ONLY_LINE}"` : "");
export function adminPlaceGuard({ session, admits, notFound, acts } = {}) {
  for (const [name, fn] of [["session", session], ["admits", admits], ["notFound", notFound]]) {
    if (typeof fn !== "function") throw new TypeError(`adminPlaceGuard needs ${name}()`);
  }
  if (acts !== undefined && typeof acts !== "function") throw new TypeError("adminPlaceGuard acts must be a function");
  const named = (place) => {
    if (typeof place !== "string" || place.length === 0) throw new TypeError("guard needs the admin place's name");
  };
  // The admitted admin's session, or null.
  async function admitted(request, place) {
    try {
      const who = await session(request);
      if (who && (await admits(who, place)) === true) return who;
    } catch { /* an unreadable session is a signed-out one */ }
    return null;
  }
  async function mayAct(who, place) {
    if (!acts) return true;
    try { return (await acts(who, place)) === true; } catch { return false; }
  }
  async function guard(request, place) {
    named(place);
    return (await admitted(request, place)) ? null : notFound(request);
  }
  guard.refuseAct = async (request, place) => {
    named(place);
    const who = await admitted(request, place);
    if (!who) return notFound(request);
    if (await mayAct(who, place)) return null;
    return Response.json({ error: "refused", reason: "read-only grant" }, { status: 403, headers: { "cache-control": "no-store" } });
  };
  guard.readOnly = async (request, place) => {
    named(place);
    const who = await admitted(request, place);
    return !!who && !(await mayAct(who, place));
  };
  return guard;
}
