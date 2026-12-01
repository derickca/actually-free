// app-kit ui-memberspark: the signed-out Account control's nudge
// (MS-LOOK-12), the page's half. Serve it beside ui-shared/, which it
// imports.
//
// A few seconds after the page loads the sign-in arrow nudges (no label
// comes out; it shows no word), then twice more, the waits between growing, and
// never again: the three stand in the browser session's own count. A
// nudge is movement, never colour alone (the stylesheet). The schedule
// pauses while the tab is hidden and starts its wait again when it
// returns; hover or focus on the control means the person found it,
// and the nudge stops for good. Under reduced motion it never runs.
import { prefersReducedMotion } from "../ui-shared/account-control.js";

export const NUDGE_DELAYS = [3500, 17000, 34000];
const NUDGE_MS = 2000;
const KEY = "ms-account-nudges";

export function startAccountNudge({ doc, win, delays = NUDGE_DELAYS }) {
  const controls = [...doc.querySelectorAll("[data-ms-account-out]")];
  let pending = null;
  let done = controls.length === 0 || prefersReducedMotion(win);

  function count() {
    try {
      const n = parseInt(win.sessionStorage.getItem(KEY) || "0", 10);
      return Number.isNaN(n) ? 0 : n;
    } catch { return 0; }
  }
  function bump() {
    try { win.sessionStorage.setItem(KEY, String(count() + 1)); } catch { /* a count that cannot stand stops nothing */ }
  }
  function clearPending() {
    if (pending !== null) { win.clearTimeout(pending); pending = null; }
  }
  function stop() {
    done = true;
    clearPending();
    for (const c of controls) c.classList.remove("ms-account--nudge");
  }
  function schedule() {
    clearPending();
    if (done || doc.hidden) return;
    const n = count();
    if (n >= delays.length) return;
    pending = win.setTimeout(nudge, delays[n]);
  }
  function nudge() {
    pending = null;
    if (done || doc.hidden) return;
    bump();
    for (const c of controls) {
      c.classList.add("ms-account--nudge");
      win.setTimeout(() => c.classList.remove("ms-account--nudge"), NUDGE_MS);
    }
    schedule();
  }

  if (!done) {
    for (const c of controls) {
      c.addEventListener("pointerenter", stop);
      c.addEventListener("focusin", stop);
    }
    doc.addEventListener("visibilitychange", () => (doc.hidden ? clearPending() : schedule()));
    schedule();
  }
  return { stop };
}
