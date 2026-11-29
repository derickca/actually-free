// Guards (spec 01 "Guards"): one pop-up and phone guard to MemberSpark
// #356's standard, and completion pages with no inline script, so they
// work under a strict content-security policy.
import test from "node:test";
import assert from "node:assert/strict";
import { popupCanWorkHere, completionPage, COMPLETION_SCRIPT, POPUP_WINDOW_NAME } from "../guards.js";

function win({ modes = [], narrow = false, coarse = false, ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537.36", standalone } = {}) {
  return {
    navigator: { userAgent: ua, standalone },
    matchMedia: (q) => ({
      matches: modes.some((m) => q === `(display-mode: ${m})`) || (narrow && q === "(max-width: 640px)") || (coarse && q === "(pointer: coarse)"),
    }),
  };
}

test("a desktop browser may pop up", () => {
  assert.equal(popupCanWorkHere(win()), true);
});

test("an installed app, a phone tab and an in-app web view take the full page", () => {
  for (const mode of ["standalone", "fullscreen", "minimal-ui", "window-controls-overlay"]) {
    assert.equal(popupCanWorkHere(win({ modes: [mode] })), false, mode);
  }
  assert.equal(popupCanWorkHere(win({ narrow: true })), false, "narrow");
  assert.equal(popupCanWorkHere(win({ coarse: true })), false, "coarse pointer");
  assert.equal(popupCanWorkHere(win({ standalone: true })), false, "iOS home screen");
  assert.equal(popupCanWorkHere(win({ ua: "Mozilla/5.0 (Linux; Android 14; wv) Chrome/130" })), false, "Android web view");
  assert.equal(popupCanWorkHere(win({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605 Mobile/15E148" })), false, "iOS web view");
});

test("a window whose signals cannot be read abstains, and the pop-up stands", () => {
  assert.equal(popupCanWorkHere({ get navigator() { throw new Error("no"); } }), true);
  assert.equal(popupCanWorkHere({}), true);
});

test("the completion page carries no inline script and no inline handler", async () => {
  const r = completionPage({ type: "app:sign-in-complete", returnTo: "/home", title: "Signed in", scriptSrc: "/auth/complete.js" });
  const html = await r.text();
  const scripts = html.match(/<script[^>]*>[\s\S]*?<\/script>/gi) ?? [];
  assert.equal(scripts.length, 1);
  assert.match(scripts[0], /^<script src="\/auth\/complete\.js"><\/script>$/);
  assert.doesNotMatch(html, /\son\w+=|javascript:/i);
  assert.match(html, /<a href="\/home">/);
});

test("the completion page names only a same-origin path, never an outside address", async () => {
  for (const bad of ["https://elsewhere.test/", "//elsewhere.test/x", "javascript:alert(1)", "/\\elsewhere.test"]) {
    const html = await completionPage({ type: "t", returnTo: bad, title: "x", scriptSrc: "/c.js" }).text();
    assert.match(html, /<a href="\/">/, bad);
  }
});

function runScript({ name, openerSameOrigin = true, hasOpener = true, payloadHtml }) {
  const posted = [];
  let closed = false;
  let replaced = null;
  const attrs = Object.fromEntries([...payloadHtml.matchAll(/data-([a-z-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v.replace(/&quot;/g, '"').replace(/&amp;/g, "&")]));
  const window = {
    name,
    location: { origin: "https://app.test", replace: (u) => { replaced = u; } },
    opener: hasOpener ? {
      postMessage: (m, o) => posted.push([m, o]),
      get location() { if (!openerSameOrigin) throw new Error("cross-origin"); return { origin: "https://app.test" }; },
    } : null,
    close: () => { closed = true; },
  };
  const document = { getElementById: (id) => (id === "completion" ? { dataset: { type: attrs.type, returnTo: attrs["return-to"] } } : null) };
  new Function("window", "document", COMPLETION_SCRIPT)(window, document);
  return { posted, closed, replaced };
}

test("the completion script posts the word to a same-origin opener and closes its own pop-up", async () => {
  const payloadHtml = await completionPage({ type: "app:sign-in-complete", returnTo: "/home", title: "x", scriptSrc: "/c.js" }).text();
  const r = runScript({ name: POPUP_WINDOW_NAME, payloadHtml });
  assert.deepEqual(r.posted, [[{ type: "app:sign-in-complete", returnTo: "/home" }, "https://app.test"]]);
  assert.equal(r.closed, true);
  assert.equal(r.replaced, null);
});

test("in any other window the completion script goes on to returnTo instead of closing", async () => {
  const payloadHtml = await completionPage({ type: "t", returnTo: "/home", title: "x", scriptSrc: "/c.js" }).text();
  const other = runScript({ name: "", payloadHtml });
  assert.equal(other.closed, false);
  assert.equal(other.replaced, "/home");
  const alone = runScript({ name: POPUP_WINDOW_NAME, hasOpener: false, payloadHtml });
  assert.equal(alone.closed, false);
  assert.equal(alone.replaced, "/home");
  const foreign = runScript({ name: POPUP_WINDOW_NAME, openerSameOrigin: false, payloadHtml });
  assert.equal(foreign.closed, false);
});

// app-kit #30: handle()'s pop-ups are opened by the MemberSpark browser
// kit, under its own window name.
test("the completion script closes the MemberSpark kit's pop-up too", async () => {
  const payloadHtml = await completionPage({ type: "t", returnTo: "/home", title: "x", scriptSrc: "/c.js" }).text();
  const r = runScript({ name: "memberspark-sign-in", payloadHtml });
  assert.equal(r.closed, true);
  assert.equal(r.replaced, null);
});

test("a page for a parent frame posts its word to the parent and neither closes nor moves", async () => {
  const payloadHtml = await completionPage({ type: "t", returnTo: "/home", title: "x", scriptSrc: "/c.js", to: "parent" }).text();
  assert.match(payloadHtml, /data-to="parent"/);
  const posted = [];
  let closed = false;
  let replaced = null;
  const window = {
    name: "",
    location: { origin: "https://app.test", replace: (u) => { replaced = u; } },
    opener: null,
    close: () => { closed = true; },
  };
  window.parent = { postMessage: (m, o) => posted.push([m, o]) };
  const document = { getElementById: () => ({ dataset: { type: "t", returnTo: "/home", to: "parent" } }) };
  new Function("window", "document", COMPLETION_SCRIPT)(window, document);
  assert.deepEqual(posted, [[{ type: "t", returnTo: "/home" }, "https://app.test"]]);
  assert.equal(closed, false);
  assert.equal(replaced, null);
});
