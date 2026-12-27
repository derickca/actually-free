// Issue #117: pages come from the network, and a phone that holds an old
// broken copy mends itself. The browser part needs Playwright and says so
// where it is missing. Run: node test_saved_copy.mjs
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
let pw = null;
for (const p of ["playwright", "playwright-core", process.env.PLAYWRIGHT_DIR,
  "C:/Git/daily-games/node_modules/playwright"]) {
  if (!p) continue;
  try { pw = require(p); break; } catch {}
}
let failed = 0;
const check = (name, bad) => {
  console.log((bad.length ? "FAIL " : "ok   ") + name + (bad.length ? " " + JSON.stringify(bad.slice(0, 6)) : ""));
  if (bad.length) failed++;
};
const sw = readFileSync(join(root, "sw.js"), "utf8");
check("sw.js goes to the network for pages first", /mode === "navigate"/.test(sw) && /actually-free-v2-/.test(sw) ? [] : ["cache first"]);
if (!pw) {
  console.log("SKIPPED the browser checks: no playwright on this machine");
  process.exit(failed ? 1 : 0);
}
const types = { html: "text/html;charset=utf-8", css: "text/css", js: "text/javascript", json: "application/json", svg: "image/svg+xml", png: "image/png", webp: "image/webp" };
let old = false; // the state before #116: a cache-first worker, bare addresses, old styles
const oldSw = `const C="actually-free-202612270246";self.addEventListener("install",e=>e.waitUntil(caches.open(C).then(c=>c.addAll(["/","/about","/assets/styles.css"])).then(()=>self.skipWaiting())));self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));self.addEventListener("fetch",e=>e.respondWith(caches.match(e.request).then(h=>h||fetch(e.request))));`;
const server = createServer((q, r) => {
  let f = q.url.split("?")[0].slice(1) || "index.html";
  if (!/\.\w+$/.test(f)) f += ".html";
  const file = join(root, f);
  if (!existsSync(file)) { r.statusCode = 404; return r.end(); }
  let body = readFileSync(file);
  if (old && f === "sw.js") body = oldSw;
  if (old && f === "assets/styles.css") body = "body{color:red}";
  if (old && f.endsWith(".html")) body = body.toString().replace(/\?v=[0-9a-f]+/g, "").replace("<title>", "<title>OLD ");
  r.setHeader("content-type", types[f.split(".").pop()] || "text/plain");
  r.setHeader("cache-control", /\.html$|^sw/.test(f) ? "max-age=0, must-revalidate" : "public, max-age=14400");
  r.end(body);
});
await new Promise((k) => server.listen(0, "127.0.0.1", k));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await pw.chromium.launch();
try {
  old = true;
  const q = await (await browser.newContext()).newPage();
  await q.goto(url + "/");
  await q.waitForFunction(() => navigator.serviceWorker.controller);
  old = false;
  await q.goto(url + "/");
  await q.waitForFunction(() => !document.title.startsWith("OLD "), null, { timeout: 15000 }).catch(() => {});
  const mended = await q.evaluate(() => ({ title: document.title, y: document.querySelector(".brand").getBoundingClientRect().y, css: document.querySelector("link[rel=stylesheet]").href.includes("?v="), row: getComputedStyle(document.querySelector(".foot-links")).display }));
  check("a phone with the old copy mends itself on the first visit", !mended.title.startsWith("OLD ") && mended.css && mended.row === "flex" ? [] : [mended]);
  await q.waitForFunction(() => caches.match("/").then((x) => !!x));
  await q.context().setOffline(true);
  await q.goto(url + "/about").catch(() => {});
  check("a saved page still opens offline", (await q.title()).includes("About") ? [] : [await q.title()]);
} finally {
  await browser.close();
  server.close();
}
console.log("failed:", failed);
process.exit(failed ? 1 : 0);
