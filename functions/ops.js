// The Ops page's gate (issue #32): /ops is served by this
// Function, never as a published static page. A session
// holding the Ops grant — the Ops role's standing, or the
// test standing read-only — gets the full page
// (lib/ops-page.js, generated from build_ops_page in
// generate.py). Anyone else — signed out, or signed in
// without the grant — gets the site's ordinary 404 page
// (lib/not-found-page.js, generated from build_404) with
// status 404, the same face as any missing page: the answer
// names neither Ops nor a sign-in road, and no script of
// the Ops page runs for it (EV-OPS-37). Both answers carry
// no-store: which face a request gets turns on the session
// it carries, so no cache may keep one face for another
// request (EV-OPS-18). The data read's own answers stand in
// functions/ops/data.js.
import { accountSignedInHtml } from "../vendor/app-kit/ui-memberspark/initials.js";
import { OPS_PAGE_HTML } from "./lib/ops-page.js";
import {
  recordFunctionError,
  recordSignInRefusal,
} from "./lib/ops-log.js";
import {
  TEST_BANNER,
  getSettings,
  notFoundResponse,
  sessionOf,
  standingOf,
  testGate,
} from "./lib/ops-door.js";

// The header's account control (issue #65): app-kit
// ui-memberspark's signed-in control, the person's initials on
// the combo they picked, both exactly as the centre handed them
// (a person with no pick stands on Aurora, the kit's default).
// One click opens the person's MemberSpark account (app-kit #98).
function accountControl(session) {
  return accountSignedInHtml({
    letters: session.initials || "",
    combo: session.initialsCombo,
    href: "https://memberspark.ca/account",
    label: "Your MemberSpark account",
    prefix: "opsmark",
  });
}

export async function onRequest({ request, env }) {
  const settings = getSettings(env);
  try {
    return await serve(request, settings);
  } catch (err) {
    // A failure of the road itself (issue #50): the error
    // log carries it before it propagates, and the failure
    // itself is unchanged.
    await recordFunctionError(settings, {
      signature: "ops_page_failure",
      where: "/ops",
      cause: err,
    });
    throw err;
  }
}

async function serve(request, settings) {
  const session = await sessionOf(settings, request);
  const standing = standingOf(settings, session);

  // The gate's audit entry (issue #50): a signed-in arrival
  // answered with the 404 face for want of standing writes
  // its refusal before the answer leaves. A signed-out
  // arrival is the ordinary missing page and writes nothing;
  // a test account's gated write is the test gate's refusal,
  // not an audit event, and writes nothing either.
  if (session && !standing) {
    await recordSignInRefusal(settings, {
      door: "ops-page",
      reason: "no-standing",
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    // TA-7: a test account's every change is refused at the
    // gate. No acts stand on this surface for anyone, so
    // every other write meets the same 404 face as a road
    // that does not stand.
    const gated = testGate(settings, session, standing, request);
    if (gated) return gated;
    return notFoundResponse(settings, session, standing);
  }

  if (!standing) return notFoundResponse(settings, session, standing);

  const html = OPS_PAGE_HTML
    .replace("<!--ACCOUNT_CONTROL-->", accountControl(session))
    .replace(
      "<!--TEST_BANNER-->",
      standing === "test"
        ? '<div class="ops-banner">' + TEST_BANNER + "</div>"
        : ""
    );
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  };
  if (standing === "test") headers["x-viewer"] = "read-only";
  return new Response(request.method === "HEAD" ? null : html, {
    status: 200,
    headers,
  });
}
