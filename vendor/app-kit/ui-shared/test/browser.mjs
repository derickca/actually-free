// A real Chromium for the ui tests: Playwright's own build when its
// cache holds the one playwright-core 1.65.0 wants, else the machine's
// installed Chrome, else Edge. Null where none launches, so the test
// skips rather than passes. playwright-core is app-kit's dev package,
// which an app running its copy of the kit need not install (app-kit
// #75): without it, too, the answer is null.
export async function launchBrowser() {
  let chromium;
  try { ({ chromium } = await import("playwright-core")); } catch { return null; }
  for (const opts of [{}, { channel: "chrome" }, { channel: "msedge" }]) {
    try { return await chromium.launch(opts); } catch { /* try the next */ }
  }
  return null;
}
