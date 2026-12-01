// app-kit #82, spec 02 "ui-memberspark/", signed out: the sign-in
// arrow Account control (#159) and its nudge, to agents-policy
// standards/product/memberspark-family/look.md MS-LOOK-9, -11 and -12 (the arrow: agents-policy DECISIONS.md 2026-11-30, #159).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { accountSignedOutHtml, startAccountNudge, NUDGE_DELAYS, UI_MEMBERSPARK_ACCOUNT_CSS } from "../index.js";
import { UI_SHARED_CSS } from "../../ui-shared/index.js";
import { launchBrowser } from "../../ui-shared/test/browser.mjs";

const ARROW = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/></svg>';

test("accountSignedOutHtml: a link to the sign-in door, named Sign in, the Lucide log-in arrow, no visible word, no dashed ring (#159)", () => {
  const html = accountSignedOutHtml();
  assert.equal(html, `<a class="ms-account" href="/account" aria-label="Sign in" data-ak-ui data-ak-account-signin data-ms-account-out>${ARROW}</a>`);
  assert.equal(html.replace(/<[^>]*>/g, ""), "", "no visible text at all");
  assert.doesNotMatch(html, /circle|dasharray|__pop|__ring/);
});

test("accountSignedOutHtml takes the app's own door and accessible name, escaped", () => {
  const html = accountSignedOutHtml({ href: "/auth/memberspark/sign-in?return=/a&b", label: "Sign in <x>" });
  assert.match(html, /href="\/auth\/memberspark\/sign-in\?return=\/a&amp;b" aria-label="Sign in &lt;x&gt;"/);
});

test("the stylesheet nudges by movement, never colour alone", () => {
  const nudge = UI_MEMBERSPARK_ACCOUNT_CSS.match(/@keyframes ms-account-nudge \{([^]*?)\n\}/)[1];
  assert.match(nudge, /transform/);
  assert.doesNotMatch(nudge, /color|background|opacity|fill|stroke/);
});

// A fake page for the nudge's schedule: timers run only when the test
// says, so no test waits on a real clock.
function fakePage({ reduce = false, stored = null } = {}) {
  const timers = new Map(); let next = 1; let now = 0;
  const listeners = {};
  const el = () => {
    const cls = new Set(); const on = {};
    return { cls, on, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      addEventListener: (t, f) => { (on[t] ||= []).push(f); }, fire: (t) => (on[t] || []).forEach((f) => f({})) };
  };
  const controls = [el(), el()];
  const store = new Map(stored === null ? [] : [["ms-account-nudges", String(stored)]]);
  const doc = { hidden: false, querySelectorAll: (s) => (s === "[data-ms-account-out]" ? controls : []),
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); } };
  const win = {
    matchMedia: (q) => ({ matches: reduce && q === "(prefers-reduced-motion: reduce)" }),
    setTimeout: (f, ms) => { const id = next++; timers.set(id, { f, at: now + ms }); return id; },
    clearTimeout: (id) => timers.delete(id),
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  };
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].f();
    }
    now = end;
  }
  const nudging = () => controls.every((c) => c.cls.has("ms-account--nudge"));
  const setHidden = (h) => { doc.hidden = h; (listeners.visibilitychange || []).forEach((f) => f({})); };
  return { doc, win, controls, store, advance, nudging, setHidden, pending: () => timers.size };
}

test("the nudge waits a few seconds, nudges three times with growing waits, and never returns", () => {
  const p = fakePage();
  startAccountNudge({ doc: p.doc, win: p.win });
  let count = 0;
  const times = [];
  let t = 0;
  for (let i = 0; i < 200; i++) {
    const was = p.nudging(); p.advance(500); t += 500;
    if (!was && p.nudging()) { count++; times.push(t); }
  }
  assert.equal(count, 3);
  assert.ok(times[0] >= 3000 && times[0] <= 5000, `first nudge a few seconds in, at ${times[0]}`);
  assert.ok(times[2] - times[1] > times[1] - times[0], "the waits grow");
  assert.equal(p.store.get("ms-account-nudges"), "3");
  assert.equal(p.pending(), 0, "nothing left scheduled");
  assert.deepEqual(NUDGE_DELAYS, [3500, 17000, 34000]);
});

test("three nudges already shown this browser session: none runs", () => {
  const p = fakePage({ stored: 3 });
  startAccountNudge({ doc: p.doc, win: p.win });
  p.advance(120000);
  assert.equal(p.nudging(), false);
  assert.equal(p.pending(), 0);
});

test("reduced motion: the nudge does not run at all", () => {
  const p = fakePage({ reduce: true });
  startAccountNudge({ doc: p.doc, win: p.win });
  p.advance(120000);
  assert.equal(p.nudging(), false);
  assert.equal(p.store.get("ms-account-nudges"), undefined);
});

test("a hidden tab pauses the nudge; it waits again from the start when the tab returns", () => {
  const p = fakePage();
  startAccountNudge({ doc: p.doc, win: p.win });
  p.advance(3000);
  p.setHidden(true);
  p.advance(60000);
  assert.equal(p.store.get("ms-account-nudges"), undefined, "no nudge while hidden");
  p.setHidden(false);
  p.advance(3000);
  assert.equal(p.nudging(), false);
  p.advance(600);
  assert.equal(p.nudging(), true);
});

test("hover or focus on the control means it was found: the nudge stops for good", () => {
  for (const ev of ["pointerenter", "focusin"]) {
    const p = fakePage();
    startAccountNudge({ doc: p.doc, win: p.win });
    p.advance(3600);
    assert.equal(p.nudging(), true);
    p.controls[1].fire(ev);
    assert.equal(p.nudging(), false, `${ev} ends the nudge on the spot`);
    p.advance(120000);
    assert.equal(p.store.get("ms-account-nudges"), "1");
  }
});

test("each nudge stands two seconds, then tucks away", () => {
  const p = fakePage();
  startAccountNudge({ doc: p.doc, win: p.win });
  p.advance(3500);
  assert.equal(p.nudging(), true);
  p.advance(1999);
  assert.equal(p.nudging(), true);
  p.advance(1);
  assert.equal(p.nudging(), false);
});

// The rendered checks (MS-LOOK-9, -11): sizes measured in Chromium.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>${UI_SHARED_CSS}${UI_MEMBERSPARK_ACCOUNT_CSS}
body { margin: 40px 200px; font: 16px sans-serif; }</style></head><body>${accountSignedOutHtml()}<a id="after" href="#">after</a>
<script type="module">import { startAccountNudge } from "/ui-memberspark/nudge.js"; window.__nudge = startAccountNudge({ doc: document, win: window });</script></body></html>`;

async function rig(t, contextOptions = {}) {
  const browser = await launchBrowser();
  if (!browser) { t.skip("no Chromium on this machine"); return null; }
  const files = { "/ui-memberspark/nudge.js": "../nudge.js", "/ui-shared/account-control.js": "../../ui-shared/account-control.js" };
  const server = http.createServer((req, res) => {
    if (files[req.url]) { res.setHeader("content-type", "text/javascript"); res.end(readFileSync(new URL(files[req.url], import.meta.url))); return; }
    res.setHeader("content-type", "text/html"); res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  await page.clock.install();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__nudge);
  t.after(async () => { await browser.close(); server.close(); });
  return page;
}

const measure = (page) => page.evaluate(() => {
  const a = document.querySelector(".ms-account");
  const r = a.getBoundingClientRect();
  const svg = a.querySelector("svg").getBoundingClientRect();
  return {
    control: [r.width, r.height], glyph: [svg.width, svg.height],
    stroke: getComputedStyle(a.querySelector("svg")).stroke === getComputedStyle(a).color,
    visibleText: a.innerText, anim: getComputedStyle(a).animationName,
  };
});

test("in Chromium: a 44px touch area, the 20px arrow in currentColor, no visible text, on hover and focus too (#159)", async (t) => {
  const page = await rig(t, { reducedMotion: "reduce" }); if (!page) return;
  for (const act of [async () => {}, () => page.hover(".ms-account"), () => page.keyboard.press("Tab")]) {
    await act();
    const m = await measure(page);
    assert.deepEqual(m.control, [44, 44]);
    assert.deepEqual(m.glyph, [20, 20]);
    assert.equal(m.stroke, true);
    assert.equal(m.visibleText, "");
  }
});

test("in Chromium: the arrow nudges by movement a few seconds in; reduced motion stills it", async (t) => {
  const page = await rig(t); if (!page) return;
  assert.equal((await measure(page)).anim, "none");
  await page.clock.runFor(3600);
  const m = await measure(page);
  assert.equal(m.anim, "ms-account-nudge");
  const still = await rig(t, { reducedMotion: "reduce" });
  await still.clock.runFor(3600);
  assert.equal((await measure(still)).anim, "none");
});
