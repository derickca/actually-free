// The MemberSpark sign-in road (issue #32), on app-kit's
// handle() since issue #58: the pinned copy in vendor/app-kit/,
// the commit app-kit.pin.json records. The kit owns the roads —
// the start, the callback with its word outcomes, no-flow
// restart and not-a-return page, the pop-up and silent roads,
// sign-out and the completion script. This file hands it the
// product's own parts:
//
// - the Ops session store (lib/ops-session.js), which keeps the
//   session in this product's signed cookie, so every session
//   minted before the move still reads;
// - hooks.account: everyone who signs in gets a session, named
//   by their sub; the standing decides the face at /ops;
// - hooks.started: the decision judged from the verified token
//   (identity.hasOps for this product, read once here, the
//   kit's rule), the person's name and initials for the page,
//   the test standing's fifteen-minute cut (TA-17), and the
//   door's completion entry (issue #50);
// - hooks.refused: the door's refusal entry, in its fixed words;
// - hooks.pages: the product's words.
//
// The sign-in start always returns to /ops: the Ops surface is
// this site's only signed-in face. Two kit roads stay dark and
// answer the site's ordinary 404 page: backchannel-logout (the
// session is a signed cookie, with nothing server-side the
// centre could end by sid) and events (no handlers stand). The
// signed-out landing is the product's own page.
//
// Three workarounds for app-kit gaps (app-kit #41, #42, #40):
// handle() asks for a D1 database this site does not hold, so
// it is handed one that answers the only read these roads can
// make (an account link: none) and refuses everything else; and
// the no-flow restart and the not-a-return page are not told to
// hooks.refused, so their audit entries are written here from
// the answer's own shape; and the session cookie is moved ahead
// of the kit's flow-cookie clears (app-kit #40).
import { createMemberSparkKit } from "../../../vendor/app-kit/signin-memberspark/memberspark.js";
import { APP_ROUTES, handle } from "../../../vendor/app-kit/signin-memberspark/handle.js";
import { NOT_FOUND_HTML } from "../../lib/not-found-page.js";
import {
  recordFunctionError,
  recordSignInCompletion,
  recordSignInRefusal,
} from "../../lib/ops-log.js";
import {
  SESSION_COOKIE,
  TEST_SESSION_TTL_SECONDS,
  clearSessionCookieHeader,
  opsSessionStore,
} from "../../lib/ops-session.js";
import {
  PRODUCT_ID,
  PRODUCT_NAME,
  doorConfigured,
  getSettings,
  kitFor,
  standingOf,
} from "../../lib/ops-door.js";

const NO_STORE = { "cache-control": "no-store" };

function plain404() {
  return new Response(NOT_FOUND_HTML, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE },
  });
}

// The product's words for every refusal code the kit has.
const HOME = "Back to Actually Free and try signing in again.";
const REFUSAL_WORDS = {
  cancelled: { title: "Sign-in cancelled", body: "You cancelled signing in. " + HOME },
  failed: { title: "Sign-in did not finish", body: "Signing in to Actually Free did not finish. " + HOME },
  no_flow: { title: "Sign-in ran out", body: "That sign-in is no longer waiting. " + HOME },
  expired: { title: "Sign-in ran out", body: "That sign-in took too long. " + HOME },
  suspended: { title: "Account suspended", body: "This MemberSpark account is suspended, so it cannot sign in to Actually Free." },
  not_allowed: { title: "Sign-in not allowed", body: "This account cannot sign in to Actually Free." },
  needs_fresh_sign_in: { title: "Sign in again", body: "This needs a fresh sign-in. " + HOME },
  shared_device_refused: { title: "Not on a shared device", body: "This cannot be done on a shared device." },
  unavailable: { title: "Sign-in unavailable", body: "Signing in to Actually Free is not available just now. Please try again later." },
};

// The door's refusal words (lib/ops-log.js's fixed set), read
// from the kit's refusal reason.
function refusalWord(reason) {
  const msg = String(reason || "");
  if (/iss is not|not the issuer/.test(msg)) return "iss-mismatch";
  if (/state does not match/.test(msg)) return "state-mismatch";
  if (/signature|signing key|expired|exp must|audience|aud is/.test(msg)) {
    return "token-invalid";
  }
  return "unverified";
}

// app-kit gap (issue #58): handle() asks for a D1 database. These
// roads read one thing from it — an account link, which this
// site never makes — and write nothing, so the stand-in answers
// that read with none and refuses anything else out loud.
const NO_DATABASE = {
  prepare(sql) {
    const refuse = async () => {
      throw new Error("actually-free holds no database: " + sql);
    };
    return {
      bind() {
        return {
          first: async () => {
            if (/^SELECT local_id FROM account_links WHERE sub = \?$/.test(sql)) {
              return null;
            }
            return refuse();
          },
          run: refuse,
          all: refuse,
        };
      },
    };
  },
};

function hooksFor(settings) {
  return {
    account: (identity) => identity.sub,
    async started(record, identity) {
      const opsAdmitted = identity.hasOps(PRODUCT_ID) === true;
      const standing = standingOf(settings, { sub: record.sub, opsAdmitted });
      const columns = {
        opsAdmitted,
        name: typeof identity.name === "string" ? identity.name : null,
        email: typeof identity.email === "string" ? identity.email : null,
        // The person's initials and their picked combo, as the
        // centre worked them out: the Ops page draws the
        // person's own mark from them.
        initials: typeof identity.initials === "string" ? identity.initials : null,
        initials_combo:
          typeof identity.initials_combo === "string" ? identity.initials_combo : null,
      };
      if (standing === "test") {
        columns.expires_at = Math.min(
          record.expires_at,
          record.created_at + TEST_SESSION_TTL_SECONDS
        );
      }
      // The completion's audit entry (issue #50): the standing
      // the session carries, and no identity.
      await recordSignInCompletion(settings, {
        standing: standing === null ? "none" : standing,
      });
      return { columns };
    },
    async refused(refusal) {
      await recordSignInRefusal(settings, {
        door: "ops-door",
        reason: refusalWord(refusal.reason),
      });
    },
    pages: { productName: PRODUCT_NAME, refusals: REFUSAL_WORDS },
  };
}

export function handleOptions(settings, origin) {
  return {
    kit: kitFor(settings, origin),
    db: NO_DATABASE,
    store: opsSessionStore(settings.secret),
    secret: settings.secret,
    roads: { backchannelLogout: false, events: false },
  };
}

// Run one request through handle(), with the product's hooks.
export async function viaKit(settings, request) {
  const url = new URL(request.url);
  const answer = await handle(
    request,
    {},
    null,
    hooksFor(settings),
    handleOptions(settings, url.origin)
  );
  return answer;
}

// app-kit gap (issue #58): the no-flow restart and the
// not-a-return page are not told to hooks.refused. Each has one
// shape on the callback road — the 303 to the sign-in start
// marked again=1 (app-kit #99's interactive restart), and the
// 400 page carrying no refusal code — so their entries are
// written from that.
async function auditUntold(settings, answer) {
  if (
    answer.status === 303 &&
    answer.headers.get("location") === APP_ROUTES.signIn + "?again=1"
  ) {
    await recordSignInRefusal(settings, { door: "ops-door", reason: "no-flow" });
  } else if (answer.status === 400 && !answer.headers.get("x-refusal-code")) {
    await recordSignInRefusal(settings, { door: "ops-door", reason: "foreign-issuer" });
  }
}

// Every answer carries no-store, and the session cookie goes
// first among its Set-Cookie lines. app-kit #40: the kit puts
// it behind its flow-cookie clears, and a WebView that keeps
// only the first Set-Cookie would lose it (the shop's #165).
function composed(response) {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  const lines = headers.getSetCookie();
  if (lines.length > 1) {
    const ours = (line) => line.startsWith(SESSION_COOKIE + "=");
    headers.delete("set-cookie");
    for (const line of [...lines.filter(ours), ...lines.filter((l) => !ours(l))]) {
      headers.append("set-cookie", line);
    }
  }
  return new Response(response.body, { status: response.status, headers });
}

function signedOutPage() {
  const html =
    "<!DOCTYPE html>\n" +
    '<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    "<title>Signed out — Actually Free</title>\n" +
    '<link rel="stylesheet" href="/assets/styles.css">\n</head>\n' +
    '<body>\n<main class="ops-main">\n<section class="ops-panel">\n' +
    "<h1>Signed out</h1>\n" +
    "<p>You have signed out of the Ops surface.</p>\n" +
    '<p><a href="/">Back to Actually Free</a> · <a href="' +
    APP_ROUTES.signIn +
    '">Sign in again</a></p>\n' +
    "</section>\n</main>\n</body>\n</html>\n";
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "set-cookie": clearSessionCookieHeader(),
      ...NO_STORE,
    },
  });
}

export async function onRequest({ request, env }) {
  const settings = getSettings(env);
  const url = new URL(request.url);
  if (!doorConfigured(settings)) return plain404();
  if (url.pathname === APP_ROUTES.signedOut) return signedOutPage();
  let req = request;
  if (url.pathname === APP_ROUTES.signIn) {
    // The start always returns to the Ops surface.
    const to = new URL(url);
    to.searchParams.set("returnTo", "/ops");
    req = new Request(to, request);
  }
  try {
    const answer = await viaKit(settings, req);
    if (!answer) return plain404();
    if (url.pathname === APP_ROUTES.callback) await auditUntold(settings, answer);
    return composed(answer);
  } catch (err) {
    // A failure of the road itself (issue #50): the error log
    // carries it before it propagates, and the failure itself
    // is unchanged.
    await recordFunctionError(settings, {
      signature: "auth_road_failure",
      where: "/auth/memberspark/*",
      cause: err,
    });
    throw err;
  }
}
