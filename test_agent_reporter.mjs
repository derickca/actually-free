// The agent reporter suite (issue #95): the app-kit agent
// reporter stands on this content-only site as an
// owner-approved exception to the removal (issue #80). This
// suite proves the three things the rollout names:
//
//   1. The pin record matches the vendored kit files byte for
//      byte (line endings normalised), so what runs is the
//      pinned app-kit v1.14.0 agent-report kit and nothing else.
//   2. functions/_middleware.js reports an agent request
//      through the MEMBERSPARK service binding, with the
//      route groups this site declares; a browser request is
//      reported never; with no key set, nothing is queued.
//   3. The response is returned without waiting for the
//      report, even when the counter never answers.
//
// The counter is a fake binding throughout; no network, no
// real key, no live site is touched.
//
// Run: node test_agent_reporter.mjs
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log("PASS " + name);
  } else {
    failed++;
    console.log("FAIL " + name + (extra ? " — " + extra : ""));
  }
}

// 1. The pin.
const pin = JSON.parse(read("app-kit.pin.json"));
check("the pin names app-kit v1.14.0",
  pin.commit === "12c981a7569075975b36b90445933fb34f14b3d8", pin.commit);
check("the pin names the agent-report kit alone",
  JSON.stringify(pin.kits) === JSON.stringify(["agent-report"]),
  JSON.stringify(pin.kits));
for (const [rel, want] of Object.entries(pin.files)) {
  const bytes = readFileSync(join(ROOT, rel));
  const norm = Buffer.from(bytes.toString("binary").replace(/\r\n/g, "\n"), "binary");
  const got = createHash("sha256").update(norm).digest("hex");
  check("vendored " + rel + " matches the pin", got === want, got);
}

// 2 and 3. The wiring, through the middleware the site serves.
const { onRequest } = await import(pathToFileURL(join(ROOT, "functions/_middleware.js")));
const KEY = "test-agent-key-not-real";
const AGENT_UA = "Mozilla/5.0 (compatible; ClaudeBot/1.0)";
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

function fakeBinding(calls, impl) {
  return {
    fetch: (u, o) => {
      calls.push({ u, o });
      return impl ? impl(u, o) : Promise.resolve(new Response(null, { status: 204 }));
    },
  };
}

function context(path, ua, env) {
  const waits = [];
  const res = new Response("the page", { status: 200 });
  return {
    waits,
    res,
    ctx: {
      request: new Request("https://actually-free.com" + path, { headers: { "User-Agent": ua } }),
      env,
      next: async () => res,
      waitUntil: (p) => waits.push(p),
    },
  };
}

// An agent request: the response comes back untouched, one
// report is queued, and it carries this site's route group.
{
  const calls = [];
  const env = { AGENT_COUNTER_KEY: KEY, MEMBERSPARK: fakeBinding(calls) };
  const { ctx, waits, res } = context("/", AGENT_UA, env);
  const out = await onRequest(ctx);
  check("agent request: the response is returned untouched", out === res);
  check("agent request: exactly one report is queued", waits.length === 1, String(waits.length));
  await Promise.all(waits);
  check("agent request: the report went through the MEMBERSPARK binding", calls.length === 1, String(calls.length));
  if (calls.length === 1) {
    check("agent request: the report names this site's counter address",
      calls[0].u === "https://actually-free.com/c/agent", calls[0].u);
    check("agent request: the report carries the site key",
      calls[0].o.headers.Authorization === "Bearer " + KEY);
    const body = JSON.parse(calls[0].o.body);
    check("agent request: the home page reports as a page",
      body.p === "/" && body.u === AGENT_UA && body.g === "page", JSON.stringify(body));
  }
}

// The route groups this site declares.
for (const [path, group] of [
  ["/about", "page"],
  ["/app/2fas-ios", "page"],
  ["/category/games", "page"],
  ["/data/apps.json", "docs"],
  ["/assets/styles.css", "other"],
]) {
  const calls = [];
  const env = { AGENT_COUNTER_KEY: KEY, MEMBERSPARK: fakeBinding(calls) };
  const { ctx, waits } = context(path, AGENT_UA, env);
  await onRequest(ctx);
  await Promise.all(waits);
  const body = calls.length === 1 ? JSON.parse(calls[0].o.body) : {};
  check("route group for " + path + " is " + group, body.g === group, JSON.stringify(body));
}

// A browser request: nothing queued, nothing sent.
{
  const calls = [];
  const env = { AGENT_COUNTER_KEY: KEY, MEMBERSPARK: fakeBinding(calls) };
  const { ctx, waits, res } = context("/", BROWSER_UA, env);
  const out = await onRequest(ctx);
  check("browser request: the response is returned untouched", out === res);
  check("browser request: no report is queued", waits.length === 0, String(waits.length));
  await new Promise((r) => setTimeout(r, 10));
  check("browser request: nothing is sent", calls.length === 0, String(calls.length));
}

// No key set: the reporter stands down entirely.
{
  const calls = [];
  const env = { MEMBERSPARK: fakeBinding(calls) };
  const { ctx, waits, res } = context("/", AGENT_UA, env);
  const out = await onRequest(ctx);
  check("no key: the response is returned untouched", out === res);
  check("no key: no report is queued", waits.length === 0, String(waits.length));
}

// A counter that never answers: the response still returns at
// once — the report rides waitUntil and is never awaited.
{
  const env = {
    AGENT_COUNTER_KEY: KEY,
    MEMBERSPARK: { fetch: () => new Promise(() => {}) },
  };
  const { ctx, waits, res } = context("/", AGENT_UA, env);
  const out = await Promise.race([
    onRequest(ctx),
    new Promise((_, reject) => setTimeout(() => reject(new Error("the middleware waited")), 1000)),
  ]).catch((e) => e);
  check("hung counter: the response returns without waiting", out === res, String(out));
  check("hung counter: the report was still queued behind waitUntil", waits.length === 1, String(waits.length));
}

console.log(`\ntest_agent_reporter: ${passed} passed, ${failed} failed, ${passed + failed} checks`);
process.exit(failed ? 1 : 0);
