// app-kit #100 (epic #98): the signed-out account control's own click
// is the sign-in. wireSignInControls(document, { signIn }) hands the
// click straight to the app's sign-in (the browser kit's pop-up), so
// the window opens on that gesture and no page stands between the
// person and MemberSpark. The control is a link to the app's full-page
// sign-in road, so with no script, a modified click, or a sign-in that
// cannot run, the link itself is the road.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { wireSignInControl, wireSignInControls } from "../index.js";
import { launchBrowser } from "./browser.mjs";

const MODULE = readFileSync(new URL("../account-control.js", import.meta.url), "utf8");

// A fake control, for the cases a real browser need not decide.
function fakeControl(href = "/auth/memberspark/sign-in") {
  const on = {};
  return {
    href, on,
    getAttribute: (n) => (n === "href" ? href : null),
    addEventListener: (t, f) => { (on[t] ||= []).push(f); },
    removeEventListener: (t, f) => { on[t] = (on[t] || []).filter((g) => g !== f); },
    click(extra = {}) {
      const e = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
      (on.click || []).forEach((f) => f(e));
      return e;
    },
  };
}

test("wireSignInControl needs a sign-in to call", () => {
  assert.throws(() => wireSignInControl(fakeControl(), {}), /signIn/);
});

test("a plain click calls the sign-in once, from the click itself, and keeps the page", () => {
  const el = fakeControl();
  const calls = [];
  const went = [];
  wireSignInControl(el, { signIn: (c) => { calls.push(c); return { mode: "popup" }; }, go: (u) => went.push(u) });
  const e = el.click();
  assert.equal(calls.length, 1);
  assert.equal(calls[0], el);
  assert.equal(e.defaultPrevented, true, "the link is not followed: the pop-up is the road");
  assert.deepEqual(went, []);
});

test("a redirect answer (pop-ups cannot work here, or were blocked) sends the page on that road at once", () => {
  const el = fakeControl();
  const went = [];
  wireSignInControl(el, { signIn: () => ({ mode: "redirect", url: "/auth/memberspark/sign-in?returnTo=%2Fa" }), go: (u) => went.push(u) });
  el.click();
  assert.deepEqual(went, ["/auth/memberspark/sign-in?returnTo=%2Fa"]);
});

test("a sign-in that throws or answers nothing leaves the link to be the road", () => {
  for (const signIn of [() => { throw new Error("no kit"); }, () => undefined]) {
    const el = fakeControl();
    const went = [];
    wireSignInControl(el, { signIn, go: (u) => went.push(u) });
    const e = el.click();
    assert.equal(e.defaultPrevented, false, "the browser follows the link");
    assert.deepEqual(went, []);
  }
});

test("a modified or middle click is the browser's: the link opens as the person asked", () => {
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    const el = fakeControl();
    let called = 0;
    wireSignInControl(el, { signIn: () => { called++; return { mode: "popup" }; }, go: () => {} });
    const e = el.click(extra);
    assert.equal(called, 0, JSON.stringify(extra));
    assert.equal(e.defaultPrevented, false);
  }
});

test("wiring twice adds no second listener, and destroy lets go", () => {
  const el = fakeControl();
  let called = 0;
  const h = wireSignInControl(el, { signIn: () => { called++; return { mode: "popup" }; } });
  assert.equal(wireSignInControl(el, { signIn: () => { called++; return { mode: "popup" }; } }), null);
  el.click();
  assert.equal(called, 1);
  h.destroy();
  el.click();
  assert.equal(called, 1);
});

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<a href="/full-page-road" data-ak-ui data-ak-account-signin id="out">Account</a>
<script type="module">
import { wireSignInControls } from "/account-control.js";
window.__opened = 0;
window.__wired = wireSignInControls(document, { signIn: () => {
  window.__opened++;
  const w = window.open("/door", "memberspark-sign-in", "popup,width=480,height=640");
  return w ? { mode: "popup" } : { mode: "redirect", url: "/full-page-road?blocked=1" };
} });
</script></body></html>`;

async function rig(t) {
  const browser = await launchBrowser();
  if (!browser) { t.skip("no Chromium on this machine"); return null; }
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    if (req.url === "/account-control.js") { res.setHeader("content-type", "text/javascript"); res.end(MODULE); return; }
    res.setHeader("content-type", "text/html");
    res.end(req.url === "/" ? PAGE : "<!doctype html><title>" + req.url + "</title>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__wired && window.__wired.length === 1);
  t.after(async () => { await browser.close(); server.close(); });
  return { page, context, asked };
}

test("in Chromium: one click on the signed-out control opens the door in a pop-up, and the page stays", async (t) => {
  const r = await rig(t); if (!r) return;
  const [popup] = await Promise.all([r.page.waitForEvent("popup"), r.page.click("#out")]);
  await popup.waitForLoadState();
  assert.equal(new URL(popup.url()).pathname, "/door");
  assert.equal(new URL(r.page.url()).pathname, "/", "no page between: the product page stays where it was");
  assert.equal(await r.page.evaluate(() => window.__opened), 1);
  assert.ok(!r.asked.includes("/full-page-road"), "the link was not followed");
});

test("in Chromium: with pop-ups blocked, the same click takes the full-page road at once", async (t) => {
  const r = await rig(t); if (!r) return;
  await r.page.evaluate(() => { window.open = () => null; });
  await Promise.all([r.page.waitForURL(/full-page-road\?blocked=1/), r.page.click("#out")]);
});
