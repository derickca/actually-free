// agent-report/agent-report.js: every site reports its agent use to MemberSpark's counter (app-kit #243,
// MemberSpark #5742 and #5749). Lifted from the Meme Desk's lib/agent-report.js and functions/_middleware.js
// (derickca/memes, #50, commits 96b18db, 38535ed, f55f95c), where it is proven live: the classifier, the
// route groups and the report body are the same; the transport and the wrappers are what the kit adds.
// Nothing is stored here. The counter classifies the user agent into a family on arrival and keeps daily rollups.
// The report goes out after the response is built, through waitUntil; it can never change or delay the response.

export const REPORT_TIMEOUT_MS = 2000;
export const KEY_NAME = "AGENT_COUNTER_KEY";
export const BINDING_NAME = "MEMBERSPARK";
export const URL_NAME = "AGENT_COUNTER_URL";

// Named AI crawlers and assistants, and the generic fetchers an agent's code usually runs under. This is the
// Meme Desk's list as proven live; add a name only with a reason in a comment here.
const AGENT_RE = new RegExp([
  "claude-searchbot", "claude-user", "claudebot", "anthropic-ai", "chatgpt-user", "oai-searchbot", "gptbot",
  "perplexity-user", "perplexitybot", "google-extended", "googlebot", "bingbot", "bytespider", "ccbot", "amazonbot",
  "applebot", "meta-external(?:agent|fetcher)", "cohere-ai", "duckassistbot", "youbot", "diffbot",
  "(?:^|[^a-z])curl/", "(?:^|[^a-z])wget/", "python-requests", "python-httpx", "aiohttp", "node-fetch", "undici",
  "axios/", "go-http-client", "okhttp", "libwww-perl", "java/",
].join("|"), "i");

const KEY_RE = /^md_[A-Za-z0-9_-]{32}$/;
const GROUPS = new Set(["page", "api", "agent-api", "docs", "other"]);

/** True for a named AI agent or a generic fetcher. Ordinary browsers and an empty user agent are not. */
export function isAgent(ua) {
  return typeof ua === "string" && ua !== "" && AGENT_RE.test(ua);
}

// A route map is an ordered list of [pattern, group]; the first match wins, no match is "other".
// A pattern is a RegExp, an exact path ("/llms.txt"), or a path ending "/*" meaning that path or anything under it.
// This default is the Meme Desk's own routes; a site passes its own map.
export const DEFAULT_ROUTE_MAP = [
  ["/api/agent/*", "agent-api"], ["/agents/vote", "agent-api"],
  ["/api/*", "api"],
  ["/llms.txt", "docs"], ["/templates.json", "docs"], ["/agents/*", "docs"], [/^\/data\//, "docs"],
  ["/", "page"], ["/m/*", "page"], ["/top/*", "page"], ["/today/*", "page"],
];

function matches(pattern, p) {
  if (pattern instanceof RegExp) return pattern.test(p);
  const s = String(pattern);
  if (s.endsWith("/*")) { const base = s.slice(0, -2); return p === base || p.startsWith(base + "/"); }
  return p === s;
}

/** The counter's route group for a path: page | api | agent-api | docs | other. A map the site passes replaces the default. */
export function routeGroup(pathname, map = DEFAULT_ROUTE_MAP) {
  const p = String(pathname || "/");
  for (const [pattern, group] of Array.isArray(map) ? map : DEFAULT_ROUTE_MAP) {
    try { if (matches(pattern, p)) return GROUPS.has(group) ? group : "other"; } catch { /* a bad rule never matches */ }
  }
  return "other";
}

/** The report body, field for field the Meme Desk's: { p, u, g } plus k when the request carried an agent key. */
export function reportBody(request, routeMap) {
  const url = new URL(request.url);
  const auth = request.headers.get("Authorization") || "";
  const carried = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const body = { p: url.pathname, u: request.headers.get("User-Agent") || "", g: routeGroup(url.pathname, routeMap) };
  if (KEY_RE.test(carried)) body.k = carried;
  return body;
}

// Where the report goes. The service binding to the memberspark Worker is the road: a fetch to a site's own zone
// never reaches the counter's route (measured, memes#50). The URL is only for a site on another zone, and only when set.
function transport(env, request, { binding = BINDING_NAME, url, host } = {}) {
  const bound = env?.[binding];
  if (bound && typeof bound.fetch === "function") {
    // The counter reads the site from the host of the URL it is given, so the binding is called with the site's own host.
    const site = host || new URL(request.url).hostname;
    return { target: `https://${site}/c/agent`, send: (u, o) => bound.fetch(u, o) };
  }
  const configured = url || env?.[URL_NAME];
  if (configured && typeof configured === "string") return { target: configured, send: (u, o) => fetch(u, o) };
  return null;
}

/**
 * Sends one report. Resolves whatever happens, within timeoutMs (a transport that ignores the abort is raced);
 * logs a status or an error name, never the key.
 */
export async function report(env, request, options = {}) {
  let timer;
  try {
    const key = env?.[KEY_NAME];
    if (!key) return;
    const road = transport(env, request, options);
    if (!road) return;
    const timeoutMs = options.timeoutMs ?? REPORT_TIMEOUT_MS;
    const ctl = new AbortController();
    const body = JSON.stringify(reportBody(request, options.routeMap));
    const timeout = new Promise((resolve) => { timer = setTimeout(() => { ctl.abort(); resolve(null); }, timeoutMs); });
    const sent = Promise.resolve().then(() => road.send(road.target, {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body,
      signal: ctl.signal,
    }));
    sent.catch(() => {});
    const res = await Promise.race([sent, timeout]);
    if (res && res.ok === false) console.log("agent-report answered " + res.status);
    try { await res?.body?.cancel(); } catch { /* ignore */ }
  } catch (e) {
    try { console.log("agent-report error " + (e && e.name ? e.name : "failed")); } catch { /* ignore */ }
  } finally { clearTimeout(timer); }
}

/**
 * After a response: if the request was an agent's and a key is set, hands the report to waitUntil.
 * Never throws, never awaits the report.
 */
export function reportAgentUse(request, env, waitUntil, options = {}) {
  try {
    if (!env?.[KEY_NAME] || typeof waitUntil !== "function") return false;
    if (!isAgent(request.headers.get("User-Agent"))) return false;
    waitUntil(report(env, request, options));
    return true;
  } catch { return false; }
}

/** Pages Functions middleware: `export const onRequest = pagesMiddleware();` in functions/_middleware.js. */
export function pagesMiddleware(options = {}) {
  return async (context) => {
    const res = await context.next();
    reportAgentUse(context.request, context.env, context.waitUntil?.bind(context), options);
    return res;
  };
}

/** A plain Worker: `export default { fetch: withAgentReport(handler) };` handler is (request, env, ctx) => Response. */
export function withAgentReport(handler, options = {}) {
  return async (request, env, ctx) => {
    const res = await handler(request, env, ctx);
    reportAgentUse(request, env, ctx?.waitUntil?.bind(ctx), options);
    return res;
  };
}
