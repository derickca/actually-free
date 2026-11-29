// app-kit ops/: the operator door, in full (Spec 2, "ops/"; app-kit #89).
// MemberSpark docs/spec/operator-doors.md is the contract, and this file
// defers to it on every detail. Plain Web-standard JavaScript, importing
// nothing: it runs in a Worker and in Node 22.
//
//   const res = await ops.handle(request, env, hooks)
//
// env: MEMBERSPARK_ISSUER (the centre's issuer; its discovery document
// names the JWKS), PRODUCT_ID (the assertion's aud), OPERATOR_DOOR_KEY
// (the plain door credential the centre sends as Bearer).
//
// hooks:
//   writeAuditLine(entry)    written before any answer or act runs; a
//                            throw or `false` refuses the call
//   acts                     the acts store, { get(act_id),
//                            putConfirmed(act_id, act, detail, at) };
//                            d1ActsStore(db) is the shipped one
//   isTestAccount(subject)   the machinery proof's test-account fence
//   <question or act>(call)  one hook per name the product answers,
//                            named after it; the `audit` standing
//                            question's hook is `auditStanding`
//
// A hook gets { kind, name, id, subject, actor, road, fields }: fields
// are the body's own fields past the call's ids, the explanation, an
// act's reason and its catalogue fields among them. A question hook
// returns its answer; an act hook returns { state, detail }, state
// `confirmed` or `outstanding`.

const MACHINERY_ACTOR = "machinery:machinery-acts";
const ASSERTION_LIFE_S = 60;
const KEYS_KEPT_MS = 60 * 60_000;
const LOOK_AGAIN_MS = 60_000; // an unknown kid re-reads the key set at most once a minute (#1153)
const EXPLANATION_MAX = 2000;

const owner = ["owner"];
const system = ["system"];
const q = (shapes, extra = {}) => ({ shapes, fields: [], ...extra });

// The admission table, copied from the contract (B2, B-new-1): which
// assertion shape may ask or fire each name, the fields each call adds,
// and which questions are standing answers carrying judged_at.
export const ADMISSION = Object.freeze({
  questions: {
    standing: q(owner), entries: q(owner), public: q(owner), orgs: q(owner),
    group_roster: q(system, { fields: ["org", "group"] }),
    group_picking: q(system),
    group_standing: q(system, { fields: ["org"] }),
    order: q(owner), order_queue: q(owner), listing: q(owner),
    orders_by_address: q(owner), listings_by_address: q(owner),
    listings_by_org: q(owner), listings_by_title: q(owner),
    errors: q(system, { standing: true }),
    audit: q(system, { standing: true, hook: "auditStanding" }),
    backups: q(system, { standing: true }),
    test_standing: q(system, { standing: true }),
    adoption: q(system, { standing: true }),
    test_account_signins: q(system, { standing: true }),
    explain_finding: q(owner, { fields: ["explanation"] }),
  },
  acts: {
    suspend: q(owner), lift: q(owner),
    erase: q(owner, { fields: ["basis"] }),
    note: q(["owner", "machinery"], { fields: ["text"] }),
    resend_invite: q(owner), clear_refusal_loop: q(owner), lift_machine_hold: q(owner),
    merge: q(owner, { fields: ["survivor", "basis"] }),
    email_change: q(owner, { fields: ["new_address"] }),
    org_restore_role: q(owner, { fields: ["org", "role"] }),
    org_add_member: q(owner, { fields: ["org"] }),
    org_remove_member: q(owner, { fields: ["org"] }),
    listing_takedown: q(owner), listing_restore: q(owner),
    group_news: q(system, { fields: ["org", "group", "binding", "sheet", "notice"] }),
    group_first_use: q(system, { fields: ["org", "group", "binding", "sheet", "product"] }),
  },
});

const ROAD = { owner: "admin", system: "centre", machinery: "machinery" };
const CALL_KEYS = ["lookup_id", "act_id", "question", "act", "subject", "assertion"];

const refuse = (status, body) => Response.json(body, { status });
const isWord = (v) => typeof v === "string" && v !== "";
const iso = (ms) => new Date(ms).toISOString();

const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const decode = (part) => JSON.parse(new TextDecoder().decode(unb64(part)));

async function sameCredential(given, held) {
  if (!isWord(held) || !isWord(given)) return false;
  const digest = async (v) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
  const [a, b] = [await digest(given), await digest(held)];
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// The assertion's shape, judged as it stands: sid present and null is
// the centre as itself; no sid at all, the machinery proof; a session id,
// the owner. Anything else is no shape.
function shapeOf(claims) {
  const { sub } = claims;
  const hasSid = Object.prototype.hasOwnProperty.call(claims, "sid");
  if (sub === "system") return hasSid && claims.sid === null ? "system" : null;
  if (typeof sub === "string" && sub.startsWith("machinery:")) {
    return !hasSid && sub === MACHINERY_ACTOR && Array.isArray(claims.scope) ? "machinery" : null;
  }
  return isWord(sub) && isWord(claims.sid) ? "owner" : null;
}

// The call's own shape, before any assertion work.
function readCall(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const isQuestion = body.question !== undefined;
  const isAct = body.act !== undefined;
  if (isQuestion === isAct) return null;
  const kind = isAct ? "act" : "question";
  const name = isAct ? body.act : body.question;
  const id = isAct ? body.act_id : body.lookup_id;
  if (!isWord(name) || !isWord(id) || !isWord(body.subject) || !isWord(body.assertion)) return null;
  if (isAct && body.reason !== undefined && typeof body.reason !== "string") return null;
  const fields = {};
  for (const [k, v] of Object.entries(body)) if (!CALL_KEYS.includes(k)) fields[k] = v;
  return { kind, name, id, subject: body.subject, assertion: body.assertion, fields, q: isAct ? "act:" + name : name };
}

export function createOps({ fetch: fetchImpl = (...args) => fetch(...args), now = () => Date.now() } = {}) {
  const keySets = new Map(); // issuer -> { keys, at }, per isolate
  const running = new Map(); // act_id -> the act's run in this isolate

  async function readKeys(issuer) {
    const found = await fetchImpl(issuer + "/.well-known/openid-configuration");
    if (!found.ok) throw new Error("discovery read failed: " + found.status);
    const { jwks_uri } = await found.json();
    if (!isWord(jwks_uri)) throw new Error("the discovery document names no jwks_uri");
    const res = await fetchImpl(jwks_uri);
    if (!res.ok) throw new Error("key set read failed: " + res.status);
    const kept = { keys: (await res.json()).keys ?? [], at: now() };
    keySets.set(issuer, kept);
    return kept;
  }

  async function keyFor(issuer, kid) {
    let kept = keySets.get(issuer);
    if (!kept || now() - kept.at >= KEYS_KEPT_MS) kept = await readKeys(issuer);
    let jwk = kept.keys.find((k) => k.kid === kid);
    if (!jwk && now() - kept.at >= LOOK_AGAIN_MS) jwk = (await readKeys(issuer)).keys.find((k) => k.kid === kid);
    if (!jwk) throw new Error("no signing key published for kid: " + kid);
    return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  }

  // The assertion, judged whole against the call; anything else throws.
  async function judge(token, call, env) {
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error("not a compact JWS");
    const header = decode(parts[0]);
    const claims = decode(parts[1]);
    if (header.alg !== "ES256") throw new Error("refused algorithm");
    if (header.typ !== "ms-operator-assertion") throw new Error("refused typ");
    if (!isWord(header.kid)) throw new Error("no signing key named");
    const key = await keyFor(env.MEMBERSPARK_ISSUER, header.kid);
    const signature = unb64(parts[2]);
    const ok = signature.length === 64 && (await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, new TextEncoder().encode(parts[0] + "." + parts[1])));
    if (!ok) throw new Error("signature does not check");
    if (claims.iss !== env.MEMBERSPARK_ISSUER) throw new Error("iss");
    if (Array.isArray(claims.aud) ? !claims.aud.includes(env.PRODUCT_ID) : claims.aud !== env.PRODUCT_ID) throw new Error("aud");
    const nowS = Math.floor(now() / 1000);
    if (typeof claims.exp !== "number" || claims.exp <= nowS || claims.exp - nowS > ASSERTION_LIFE_S) throw new Error("exp");
    if (claims.iat !== undefined && (typeof claims.iat !== "number" || claims.exp - claims.iat > ASSERTION_LIFE_S)) throw new Error("iat");
    if (claims.jti !== call.id || claims.q !== call.q || claims.subject !== call.subject) throw new Error("the assertion names another call");
    return claims;
  }

  async function runAct(call, hook, hooks, at) {
    const stored = await hooks.acts.get(call.id);
    if (stored) return { state: "confirmed", ...(stored.detail !== undefined ? { detail: stored.detail } : {}) };
    const answer = await hook(call);
    if (!answer || !["confirmed", "outstanding"].includes(answer.state) || (answer.detail !== undefined && typeof answer.detail !== "string")) return null;
    const out = { state: answer.state, ...(answer.detail !== undefined ? { detail: answer.detail } : {}) };
    if (out.state === "confirmed") await hooks.acts.putConfirmed(call.id, call.name, answer.detail, at);
    return out;
  }

  async function handle(request, env, hooks) {
    if (request.method !== "POST") return refuse(405, { error: "method" });
    const bearer = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!(await sameCredential(bearer, env.OPERATOR_DOOR_KEY))) return refuse(401, { error: "refused", reason: "credential" });

    let call;
    try { call = readCall(await request.json()); } catch { call = null; }
    if (!call) return refuse(400, { error: "bad_request" });
    const row = ADMISSION[call.kind === "act" ? "acts" : "questions"][call.name];
    if (!row) return refuse(403, { error: "refused", reason: "not a contract shape" });
    for (const f of row.fields) if (!isWord(call.fields[f])) return refuse(400, { error: "bad_request", reason: f });
    if (call.name === "explain_finding" && call.fields.explanation.length > EXPLANATION_MAX) return refuse(400, { error: "bad_request", reason: "explanation" });
    if (call.kind === "act" && !hooks.acts) throw new Error("ops: an act needs hooks.acts, the acts store");

    let claims;
    try { claims = await judge(call.assertion, call, env); } catch { claims = null; }
    const shape = claims && shapeOf(claims);
    if (!shape) return refuse(401, { error: "refused", reason: "assertion" });
    if (!row.shapes.includes(shape)) return refuse(403, { error: "refused", reason: "shape not admitted" });
    if (shape === "machinery") {
      if (!claims.scope.includes(env.PRODUCT_ID)) return refuse(403, { error: "refused", reason: "scope" });
      if (typeof hooks.isTestAccount !== "function" || (await hooks.isTestAccount(call.subject)) !== true) {
        return refuse(403, { error: "refused", reason: "not a standing test account" });
      }
    }

    const at = iso(now());
    const { assertion: _, q: __, ...shown } = call;
    const hookCall = { ...shown, actor: claims.sub, road: ROAD[shape] };
    const entry = { at, kind: call.kind === "act" ? "operator_act" : "operator_lookup", road: hookCall.road, actor: claims.sub, name: call.name, id: call.id, subject: call.subject, fields: call.fields };
    let written;
    try { written = typeof hooks.writeAuditLine === "function" && (await hooks.writeAuditLine(entry)) !== false; } catch { written = false; }
    if (!written) return refuse(503, { error: "refused", reason: "audit not written" });

    const hook = hooks[row.hook ?? call.name];
    if (typeof hook !== "function") return refuse(400, { error: "unknown_shape" });

    let answer;
    if (call.kind === "act") {
      let run = running.get(call.id);
      if (!run) {
        run = runAct(hookCall, hook, hooks, at);
        running.set(call.id, run);
        const done = () => running.delete(call.id);
        run.then(done, done);
      }
      answer = await run;
      if (!answer) return refuse(500, { error: "bad_answer" });
    } else {
      answer = await hook(hookCall);
      if (row.standing && answer && typeof answer === "object" && answer.judged_at === undefined) answer = { ...answer, judged_at: at };
    }
    return Response.json({ answered_at: iso(now()), audit: { written: true, at }, answer });
  }

  return { handle };
}

// One door per isolate: its key set is kept here.
export const ops = createOps();

// The shipped acts store, over the app's D1 (migrations/0001_ops_acts.sql).
// The first confirmation of an act_id stands; a second is ignored.
export function d1ActsStore(db) {
  return {
    async get(actId) {
      const row = await db.prepare("SELECT act, detail, confirmed_at FROM ops_acts WHERE act_id = ?").bind(actId).first();
      return row ? { act: row.act, state: "confirmed", detail: row.detail ?? undefined, at: row.confirmed_at } : null;
    },
    async putConfirmed(actId, act, detail, at) {
      await db.prepare("INSERT INTO ops_acts (act_id, act, detail, confirmed_at) VALUES (?, ?, ?, ?) ON CONFLICT(act_id) DO NOTHING")
        .bind(actId, act, detail ?? null, at).run();
    },
  };
}
