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
export function adminPlaceGuard({ session, admits, notFound } = {}) {
  for (const [name, fn] of [["session", session], ["admits", admits], ["notFound", notFound]]) {
    if (typeof fn !== "function") throw new TypeError(`adminPlaceGuard needs ${name}()`);
  }
  return async function guard(request, place) {
    if (typeof place !== "string" || place.length === 0) throw new TypeError("guard needs the admin place's name");
    try {
      const who = await session(request);
      if (who && (await admits(who, place)) === true) return null;
    } catch { /* an unreadable session is a signed-out one */ }
    return notFound(request);
  };
}
