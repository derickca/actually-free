// A real Chromium for the ui tests: Playwright's own build when its
// cache holds the one playwright-core 1.65.0 wants, else the machine's
// installed Chrome, else Edge. Null where none launches, so the test
// skips rather than passes.
import { chromium } from "playwright-core";

export async function launchBrowser() {
  for (const opts of [{}, { channel: "chrome" }, { channel: "msedge" }]) {
    try { return await chromium.launch(opts); } catch { /* try the next */ }
  }
  return null;
}
