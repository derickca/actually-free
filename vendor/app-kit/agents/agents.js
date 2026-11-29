// app-kit agents/ (Spec 2, "agents/"): the AI key check, the Ops key
// question and the agent directions page, for an app on
// signin-memberspark. It reaches the centre only through the sign-in
// kit's internal seam, kit._centre (apiFetch with the product's own
// client credential, and the kit's config for its clock), so it holds
// no credential of its own.
//
//   const agents = createAgents(kit);
//   const who = await agents.aiKey(request, { access: "read" });
//   if (who instanceof Response) return who;

// Every limit the kit can refuse with, in numbers. directions() states
// them; the tests pin them.
export const AGENT_LIMITS = Object.freeze({
  unknownPerSource: 20, // unknown keys from one source...
  unknownWindowMs: 60 * 1000, // ...inside this window earn a 429
  retryAfterSeconds: 60, // the Retry-After on a 429 and a 503
  writeHeldMs: 60 * 1000, // a write key's answer is held this long
  readHeldMs: 5 * 60 * 1000, // a read key's answer
  refusalHeldMs: 60 * 1000, // a refusal
});

// The check is the first 6 base32 characters of the body's SHA-256,
// the same construction the centre mints with.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Of(bytes) {
  let out = "";
  let buffer = 0, bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += B32[(buffer >> bits) & 31]; }
  }
  if (bits > 0) out += B32[(buffer << (5 - bits)) & 31];
  return out;
}
export async function aiKeyCheck(body) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)));
  return base32Of(digest).slice(0, 6);
}
export function parseAiKey(key) {
  const m = /^msk_([a-z0-9-]+)_([A-Z2-7]{16})_([A-Z2-7]{32})_([A-Z2-7]{6})$/.exec(String(key || ""));
  if (!m) return null;
  return { product: m[1], keyId: m[2], secret: m[3], check: m[4], body: `msk_${m[1]}_${m[2]}_${m[3]}` };
}
// A key whose shape and checksum hold. Anything else is refused with
// no call home.
async function wellFormed(key) {
  const parsed = parseAiKey(key);
  return !!parsed && (await aiKeyCheck(parsed.body)) === parsed.check;
}
async function sha256b64url(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function createAgents(kit) {
  const centre = kit && kit._centre;
  if (!centre || typeof centre.apiFetch !== "function") throw new Error("createAgents needs a signin-memberspark kit (kit._centre)");
  const now = () => (centre.config && centre.config.now ? centre.config.now() : Date.now());
  const L = AGENT_LIMITS;

  // The check memory and the unknown-key count live here, so they are
  // per isolate: each running copy of the app holds its own.
  const aiCache = new Map();
  const unknownBySource = new Map();

  const deny = (status, reason, retryAfter) => new Response(
    JSON.stringify({ error: reason, reason }),
    { status, headers: { "content-type": "application/json", ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) } });

  async function aiKey(request, route) {
    const header = request.headers.get("authorization") || "";
    if (!header.startsWith("Bearer ")) return deny(401, "invalid");
    const presented = header.slice("Bearer ".length).trim();
    // Refused with no call: a bad shape or checksum. A key naming
    // another product is not refused here (MemberSpark #1094, the AI
    // API spec's R1): the string's home segment names the product the
    // key was minted at, not the only product it may serve; its scope
    // list can cover this product too, and only the centre's check can
    // judge that. So the key goes to the check and the centre decides.
    if (!(await wellFormed(presented))) return deny(401, "invalid");
    const source = request.headers.get("cf-connecting-ip") || "unknown";
    const attempts = (unknownBySource.get(source) || []).filter((at) => now() - at < L.unknownWindowMs);
    if (attempts.length >= L.unknownPerSource) return deny(429, "rate_limited", L.retryAfterSeconds);
    // An unmarked route is a write; a read key is refused there.
    const need = route && route.access === "read" ? "read" : "write";
    const hash = await sha256b64url(presented);
    const hit = aiCache.get(hash);
    if (hit && now() < hit.until) {
      if (!hit.result) return deny(401, "invalid");
      if (need === "write" && hit.result.access !== "write") return deny(401, "invalid");
      return hit.result;
    }
    let answer;
    try {
      const res = await centre.apiFetch("/ai-keys/check", { method: "POST", body: JSON.stringify({ key: presented }) });
      if (!res.ok) throw new Error("check failed " + res.status);
      answer = await res.json();
    } catch {
      return deny(503, "unavailable", L.retryAfterSeconds); // could not check: 503, never 401
    }
    if (!answer.valid) {
      attempts.push(now()); unknownBySource.set(source, attempts);
      aiCache.set(hash, { result: null, until: now() + L.refusalHeldMs });
      return deny(401, "invalid");
    }
    if (need === "write" && answer.access !== "write") return deny(401, "invalid");
    const result = { sub: answer.sub, keyId: answer.key_id, keyName: answer.key_name, access: answer.access };
    aiCache.set(hash, { result, until: now() + (answer.access === "write" ? L.writeHeldMs : L.readHeldMs) });
    return result;
  }

  // The Ops key question (MemberSpark #1315; operator-doors.md, "The
  // Ops question"): does this key carry admin standing for this
  // product? An outgoing call on the product's own client credential,
  // with no assertion. Judged live at every ask, so nothing is held.
  // A centre that cannot be asked throws an error carrying status 503
  // and retryAfter, never a no.
  async function adminKeyCheck(key) {
    const presented = String(key || "").trim();
    if (!(await wellFormed(presented))) return { admin: false };
    let answer;
    try {
      const res = await centre.apiFetch("/ai-keys/check", { method: "POST", body: JSON.stringify({ key: presented, question: "admin" }) });
      if (!res.ok) throw new Error("check failed " + res.status);
      answer = await res.json();
    } catch (cause) {
      const err = new Error("MemberSpark could not be asked the Ops question", { cause });
      err.status = 503;
      err.retryAfter = L.retryAfterSeconds;
      throw err;
    }
    if (!answer || answer.admin !== true || typeof answer.sub !== "string" || !answer.sub) return { admin: false };
    return { admin: true, sub: answer.sub, keyId: answer.key_id, keyName: answer.key_name };
  }

  // The agent directions page (MemberSpark Spec 2, "Three answers the
  // AI can tell apart"): plain text, build stamp at the top, naming
  // 401, 503 with Retry-After and 429 with Retry-After, and the floor
  // on how often to check. The standing lines carry the kit's own
  // limits (R7, #1106) and that its memory is per isolate, in numbers,
  // so only a product's own limits are left to its own lines.
  function directions(lines, buildStamp) {
    const body = [
      `Build: ${buildStamp || "unstamped"}`,
      "",
      ...(lines || []),
      "",
      "Answers you can tell apart:",
      "401 — your key is not valid. Do not retry it; ask the person for a new key.",
      "503 (with Retry-After) — MemberSpark could not be checked just now. Wait, then retry; your key may still be good.",
      "429 (with Retry-After) — too many checks. Wait the time named, then retry.",
      "Check no more often than every 5 minutes, or use this service's own live updates.",
      "All API use need to be from real MemberSpark users. No public access.",
      "Limits that can refuse a call: twenty keys that fail the check from one address inside a minute earn that address a 429 for a minute. This service remembers a check — a write key for a minute, a read key for five minutes, a refusal for a minute — so a change at MemberSpark, a revocation above all, can take that long to stand here.",
      `That count and that memory are kept per isolate: each running copy of this service keeps its own, so the ${L.unknownPerSource} failed keys in ${L.unknownWindowMs / 1000} seconds are counted by each copy apart, and a copy that has not seen your key checks it afresh inside the ${L.writeHeldMs / 1000} seconds (write), ${L.readHeldMs / 1000} seconds (read) and ${L.refusalHeldMs / 1000} seconds (refusal) another copy holds it.`,
    ].join("\n");
    return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  return { aiKey, adminKeyCheck, directions };
}

// The R7 test helper (MemberSpark #1106, "Directions state every
// limit"): a product's own directions lines state, in numbers, every
// limit its own code can refuse a call with. Each limit is
// { name, says: [phrases] }; it is stated when one line holds every
// phrase (case does not matter), and at least one phrase carries a
// number. lines is the product's lines, or the page's text.
// directionsLimitGaps answers the names not stated;
// assertDirectionsStateLimits throws naming them.
export function directionsLimitGaps(lines, limits) {
  const all = (typeof lines === "string" ? lines.split("\n") : [...(lines || [])]).map((l) => String(l).toLowerCase());
  const gaps = [];
  for (const limit of limits || []) {
    const says = (limit && limit.says) || [];
    if (!says.some((s) => /\d/.test(String(s)))) throw new Error(`limit "${limit && limit.name}" must be stated in numbers: give a phrase with a number in it`);
    const wanted = says.map((s) => String(s).toLowerCase());
    if (!all.some((line) => wanted.every((w) => line.includes(w)))) gaps.push(limit.name);
  }
  return gaps;
}
export function assertDirectionsStateLimits(lines, limits) {
  const gaps = directionsLimitGaps(lines, limits);
  if (gaps.length) throw new Error("the directions lines do not state these limits: " + gaps.join(", "));
}
