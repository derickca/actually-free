// Sign-out (issue #32), on app-kit's sign-out road since issue
// #58. The Ops page's button posts here; the kit's road ends the
// session (its store clears this product's cookie) and sends the
// browser to MemberSpark's own sign-out with the session's sid
// as the hint — no ID token travels in the address — landing on
// the kit's signed-out address, which this product serves
// itself. Anything but a POST gets the surface's 404 face.
// Sign-out is one of the two acts the test standard leaves open
// to a test account (TA-7), so no gate stands here; its answer
// carries the read-only mark (TA-9).
import { APP_ROUTES } from "../vendor/app-kit/signin-memberspark/handle.js";
import { viaKit } from "./auth/memberspark/[[path]].js";
import { recordFunctionError } from "./lib/ops-log.js";
import { clearSessionCookieHeader } from "./lib/ops-session.js";
import {
  doorConfigured,
  getSettings,
  notFoundResponse,
  sessionOf,
  standingOf,
} from "./lib/ops-door.js";

export async function onRequest({ request, env }) {
  const settings = getSettings(env);
  try {
    return await serve(request, settings);
  } catch (err) {
    // A failure of the road itself (issue #50): the error
    // log carries it before it propagates, and the failure
    // itself is unchanged.
    await recordFunctionError(settings, {
      signature: "ops_signout_failure",
      where: "/ops-signout",
      cause: err,
    });
    throw err;
  }
}

async function serve(request, settings) {
  const session = await sessionOf(settings, request);
  const standing = standingOf(settings, session);
  if (request.method !== "POST") {
    return notFoundResponse(settings, session, standing);
  }
  let answer;
  if (doorConfigured(settings)) {
    const road = new URL(APP_ROUTES.signOut, request.url);
    answer = await viaKit(settings, new Request(road, request));
  } else {
    answer = new Response(null, {
      status: 303,
      headers: { location: "/", "set-cookie": clearSessionCookieHeader() },
    });
  }
  const headers = new Headers(answer.headers);
  headers.set("cache-control", "no-store");
  if (standing === "test") headers.set("x-viewer", "read-only");
  return new Response(answer.body, { status: answer.status, headers });
}
