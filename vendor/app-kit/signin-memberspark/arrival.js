// app-kit #91, #93: the page-side arrival check, shipped with handle() and
// served by it from the app's own origin at APP_ROUTES.arrivalScript, so a
// page never runs an old hand-copied checker beside a newer server. The
// question is the Site and Email Standards' (Part 11, Part A; MemberSpark
// #887): is the person who opened this page signed in with MemberSpark?
//
// Two roads, in order:
//   1. FedCM (MemberSpark #910), where the browser has it and the app's
//      FedCM road stands on: the browser reads the centre's accounts
//      address itself, and with silent mediation a returning person is
//      signed in with no sheet shown. The token goes to the app's own
//      FedCM road, which signs in only a person already known.
//   2. The hidden frame (#887): the app's silent start, the centre's
//      prompt=none gate, the app's callback and its word page. Asked
//      wherever FedCM is absent, off, refused, or its token signed no one
//      in. FedCM's no is never a sign-out; only the frame's required word
//      is.
// proof/arrival.walk.mjs walks both in Chromium against the real centre.
//
// Everything stands inside arrivalKit(), so ARRIVAL_SCRIPT is that one
// function's own source: it imports nothing, a Worker can serve it without
// reading a file, and a bundler's renaming stays inside the one function.
// A page imports checkArrival from the served address and calls
// checkArrival({ returnTo, onSignedIn(back), onSignedOut, onNoAnswer });
// onSignedIn means this app's session already stands, so the page reloads
// into its signed-in paint.

function arrivalKit() {
  // The kit's word shapes (memberspark.js exports the same; a test pins them).
  const POPUP_COMPLETE_TYPE = "memberspark:sign-in-complete";
  const POPUP_FAILED_TYPE = "memberspark:sign-in-failed";
  const SILENT_REQUIRED_TYPE = "memberspark:sign-in-required";
  const SILENT_UNKNOWN_TYPE = "memberspark:sign-in-unknown";
  const SILENT_START_PATH = "/auth/memberspark/silent";
  const FEDCM_PATH = "/auth/memberspark/fedcm";

  function safeReturnPath(value) {
    if (typeof value !== "string" || value.length === 0) return "/";
    if (value[0] !== "/" || value[1] === "/" || value[1] === "\\") return "/";
    if (/[\\<>\s\u0000-\u001f\u007f]/.test(value)) return "/";
    return value;
  }

  // The frame road (#887), sibling to the pop-up opener and built from
  // the same powers: it frames the product's silent start address in a
  // hidden frame, and hears the answer in the pop-up road's message shape
  // - the completion word for signed-in, the sign-in-required word for
  // signed-out. A failed word, the unknown word (#897: the centre's
  // negative arrived marked as one the browser may never have carried),
  // and a bound that passes with no word heard (the centre unreachable,
  // the frame refused), all answer onNoAnswer: the check learned nothing,
  // and the page stands exactly as it was - never a sign-out, which only
  // the required word may say. One live check per page, as with the
  // pop-up attempts (#212): a new check retires the last.
  const SILENT_TICK_MS = 500; // the checker's bound poll, the pop-up watch's own interval
  const SILENT_BOUND_MS = 10000; // a check that has heard nothing in ten seconds is no answer
  // A refused silent FedCM ask is answered only after the browser's own
  // delay (Chromium's, measured 2-22 s in proof/arrival.walk.mjs), and an
  // ask may never settle at all; past this bound the ask is withdrawn and
  // the frame asked, so FedCM can never stand in the frame road's way.
  const FEDCM_BOUND_MS = 8000;
  function silentChecker({ silentStartPath, origin }) {
    let liveSettle = null;
    function forBrowser(powers) {
      const framePower = powers && powers.frame;
      const hearMessage = powers && powers.addMessageListener;
      const unhearMessage = powers && powers.removeMessageListener;
      if (typeof framePower !== "function" || typeof hearMessage !== "function") {
        throw new Error("silentForBrowser needs the page's frame and addMessageListener");
      }
      const everyTimer = powers && powers.every;
      const stopEveryTimer = powers && powers.stopEvery;
      function startBound(tick) {
        try {
          if (typeof everyTimer === "function") {
            const handle = everyTimer(SILENT_TICK_MS, tick);
            if (typeof handle === "function") return handle;
            if (typeof stopEveryTimer === "function") return () => stopEveryTimer(handle);
            return () => {};
          }
          if (typeof globalThis.setInterval === "function") {
            const handle = globalThis.setInterval(tick, SILENT_TICK_MS);
            if (handle && typeof handle.unref === "function") handle.unref();
            return () => globalThis.clearInterval(handle);
          }
        } catch { /* no bound; the check stands until a word or a superseding call */ }
        return () => {};
      }
      function checkSignedIn({ returnTo = "/", onSignedIn, onSignedOut, onNoAnswer } = {}) {
        if (liveSettle) liveSettle();
        const own = new URL(silentStartPath, origin);
        const asked = safeReturnPath(returnTo);
        if (returnTo) own.searchParams.set("returnTo", asked);
        let finished = false;
        let removeFrame = () => {};
        let stopBound = () => {};
        let removeListener = () => {};
        function settle() {
          if (finished) return;
          finished = true;
          removeListener();
          stopBound();
          try { removeFrame(); } catch {}
          if (liveSettle === settle) liveSettle = null;
        }
        const listener = (event) => {
          if (finished || !event || event.origin !== origin) return;
          const data = event.data || {};
          if (data.type === POPUP_COMPLETE_TYPE) {
            const back = safeReturnPath(data.returnTo || asked);
            settle();
            if (typeof onSignedIn === "function") onSignedIn(back);
          } else if (data.type === SILENT_REQUIRED_TYPE) {
            settle();
            if (typeof onSignedOut === "function") onSignedOut();
          } else if (data.type === SILENT_UNKNOWN_TYPE) {
            settle();
            if (typeof onNoAnswer === "function") onNoAnswer();
          } else if (data.type === POPUP_FAILED_TYPE) {
            settle();
            if (typeof onNoAnswer === "function") onNoAnswer();
          }
        };
        const stopHearing = hearMessage(listener);
        if (typeof stopHearing === "function") removeListener = () => stopHearing();
        else if (typeof unhearMessage === "function") removeListener = () => unhearMessage(listener);
        liveSettle = settle;
        let elapsed = 0;
        stopBound = startBound(() => {
          elapsed += SILENT_TICK_MS;
          if (elapsed >= SILENT_BOUND_MS) {
            settle();
            if (typeof onNoAnswer === "function") onNoAnswer();
          }
        });
        try {
          const remover = framePower(own.toString());
          if (typeof remover === "function") removeFrame = remover;
        } catch {
          settle();
          if (typeof onNoAnswer === "function") onNoAnswer();
        }
        return { settle };
      }
      return { checkSignedIn };
    }
    function forBrowserFromWindow(win) {
      return forBrowser(framePowers(win));
    }
    return { forBrowser, forBrowserFromWindow };
  }

  // The FedCM road: true where the app's server made its session from the
  // browser's token; false where it learned nothing - FedCM absent, the
  // app's road off (it answers no ask), the browser refusing silent
  // mediation (no returning account, auto sign-in off, a quiet period), or
  // a token the server would not sign in with.
  async function fedcmSignIn(powers) {
    if (typeof powers.getCredential !== "function") return false;
    const withdraw = typeof AbortController === "function" ? new AbortController() : null;
    const later = typeof powers.later === "function" ? powers.later : (ms) => new Promise((done) => setTimeout(done, ms));
    let bounded = false;
    const bound = later(FEDCM_BOUND_MS).then(() => {
      bounded = true;
      if (withdraw) withdraw.abort();
      return false;
    });
    return Promise.race([fedcmAsk(powers, withdraw, () => bounded), bound]);
  }
  async function fedcmAsk(powers, withdraw, bounded) {
    try {
      const asked = await powers.fetch(FEDCM_PATH, { credentials: "same-origin", cache: "no-store" });
      if (!asked.ok) return false;
      const { nonce, configURL, clientId } = await asked.json();
      if (bounded()) return false;
      if (!nonce || !configURL || !clientId) return false;
      const credential = await powers.getCredential({
        mediation: "silent",
        identity: { providers: [{ configURL, clientId, params: { nonce } }] },
        ...(withdraw ? { signal: withdraw.signal } : {}),
      });
      if (bounded()) return false;
      if (!credential || typeof credential.token !== "string") return false;
      const answered = await powers.fetch(FEDCM_PATH, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: credential.token }),
      });
      if (!answered.ok) return false;
      const { signedIn } = await answered.json();
      return signedIn === true;
    } catch {
      return false;
    }
  }

  // The check over powers: { origin, fetch, getCredential (null where the
  // browser has no FedCM), and the frame road's frame, addMessageListener,
  // removeMessageListener, every, stopEvery }. One live check per page: a
  // new check retires the last.
  function arrivalCheck(powers) {
    const frameRoad = silentChecker({ silentStartPath: SILENT_START_PATH, origin: powers.origin }).forBrowser(powers);
    let live = null;
    function check({ returnTo = "/", onSignedIn, onSignedOut, onNoAnswer } = {}) {
      if (live) live.settle();
      const asked = safeReturnPath(returnTo);
      let settled = false;
      let framed = null;
      const mine = {
        settle() {
          settled = true;
          if (framed) framed.settle();
          if (live === mine) live = null;
        },
      };
      live = mine;
      fedcmSignIn(powers).then((signedIn) => {
        if (settled) return;
        if (signedIn) {
          mine.settle();
          if (typeof onSignedIn === "function") onSignedIn(asked);
          return;
        }
        framed = frameRoad.checkSignedIn({
          returnTo: asked,
          onSignedIn: (back) => { mine.settle(); if (typeof onSignedIn === "function") onSignedIn(back); },
          onSignedOut: () => { mine.settle(); if (typeof onSignedOut === "function") onSignedOut(); },
          onNoAnswer: () => { mine.settle(); if (typeof onNoAnswer === "function") onNoAnswer(); },
        });
      });
      return mine;
    }
    return { check };
  }

  // The frame road's powers from the page's window.
  function framePowers(win) {
    return {
      frame: (address) => {
        const f = win.document.createElement("iframe");
        f.style.display = "none";
        f.setAttribute("aria-hidden", "true");
        f.src = address;
        win.document.body.appendChild(f);
        return () => { try { f.remove(); } catch {} };
      },
      addMessageListener: (fn) => {
        win.addEventListener("message", fn);
        return () => win.removeEventListener("message", fn);
      },
      removeMessageListener: (fn) => win.removeEventListener("message", fn),
      every: (ms, fn) => {
        const handle = win.setInterval(fn, ms);
        return () => win.clearInterval(handle);
      },
    };
  }

  // Every power from the page's window.
  function windowPowers(win) {
    const nav = win.navigator;
    const hasFedcm = typeof win.IdentityCredential === "function" && !!nav && !!nav.credentials && typeof nav.credentials.get === "function";
    return {
      ...framePowers(win),
      origin: win.location.origin,
      fetch: (url, init) => win.fetch(url, init),
      getCredential: hasFedcm ? (ask) => nav.credentials.get(ask) : null,
    };
  }

  let pageCheck = null;
  function checkArrival(args) {
    if (typeof window === "undefined") throw new Error("checkArrival needs the page's window; hand powers to arrivalCheck instead");
    if (!pageCheck) pageCheck = arrivalCheck(windowPowers(window));
    return pageCheck.check(args);
  }

  return {
    WORD_TYPES: { complete: POPUP_COMPLETE_TYPE, failed: POPUP_FAILED_TYPE, required: SILENT_REQUIRED_TYPE, unknown: SILENT_UNKNOWN_TYPE },
    silentChecker, arrivalCheck, windowPowers, checkArrival,
  };
}

const kit = arrivalKit();
export const { WORD_TYPES, silentChecker, arrivalCheck, windowPowers, checkArrival } = kit;

export const ARRIVAL_SCRIPT =
  "// app-kit's page-side arrival check, served by handle() (app-kit #93).\n" +
  "const kit = (" + arrivalKit.toString() + ")();\n" +
  "export const checkArrival = kit.checkArrival;\n" +
  "export const arrivalCheck = kit.arrivalCheck;\n";

export function arrivalScriptResponse() {
  return new Response(ARRIVAL_SCRIPT, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
  });
}
