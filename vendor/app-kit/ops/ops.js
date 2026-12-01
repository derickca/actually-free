// app-kit ops/: the operator door, in full (Spec 2, "ops/"; app-kit #89).
// MemberSpark docs/spec/operator-doors.md is the contract, and this file
// defers to it on every detail. Plain Web-standard JavaScript, importing
// nothing: it runs in a Worker and in Node 22.
//
//   const res = await ops.handle(request, env, hooks)
//
// env: MEMBERSPARK_ISSUER (the centre's issuer; its discovery document
// names the JWKS), PRODUCT_ID (the assertion's aud), and the door
// credential the centre sends as Bearer: OPERATOR_DOOR_KEY, its plain
// value, or OPERATOR_DOOR_CREDENTIAL_HASH, its SHA-256 hex (#103).
//
// hooks:
//   writeAuditLine(entry)    written before any answer is sent, and
//                            before any act or explain_finding runs; a
//                            question's gather runs beside it (#116); a
//                            throw or `false` refuses the call
//   acts                     the acts store, { get(act_id),
//                            putConfirmed(act_id, act, detail, at),
//                            claim(act_id, act, at, before)?,
//                            release(act_id)? }; d1ActsStore(db) is
//                            the shipped one
//   isTestAccount(subject)   the machinery proof's test-account fence
//   <question or act>(call)  one hook per name the product answers,
//                            named after it; the `audit` standing
//                            question's hook is `auditStanding`
//
// A hook gets { kind, name, id, subject, actor, road, fields }: fields
// are the body's own fields past the call's ids, the explanation, an
// act's reason and its catalogue fields among them. A question hook
// returns its answer; an act hook returns { state, detail }, state
// `confirmed` or `outstanding`. A hook that cannot answer returns or
// throws refusal(status, { error, reason }), answered after the audit
// line (#112).

const MACHINERY_ACTOR = "machinery:machinery-acts";
const ASSERTION_LIFE_S = 60;
const KEYS_KEPT_MS = 60 * 60_000;
const LOOK_AGAIN_MS = 60_000; // an unknown kid re-reads the key set at most once a minute (#1153)
const EXPLANATION_MAX = 2000;
const CLAIM_LIFE_MS = 15 * 60_000; // a claim older than this was left by an isolate that died (#96)
const RUNNING_ELSEWHERE = { state: "outstanding", detail: "the act is running on another call" };

const owner = ["owner"];
const system = ["system"];
const standing = ["owner", "system"]; // Admin reads them; the centre asks them as itself too (#107)
const q = (shapes, extra = {}) => ({ shapes, fields: [], ...extra });

// The admission table, copied from the contract (B2, B-new-1): which
// assertion shape may ask or fire each name, the fields each call adds,
// the closed words a field may carry (#113), and which questions are
// standing answers carrying judged_at, asked about the product itself.
// A standing answer without one was composed live: it is stamped with
// the time its hook answered (#118). A hook with no record behind it
// refuses, since judged_at would claim a judgement nothing made.
export const ADMISSION = Object.freeze({
  questions: {
    standing: q(owner), entries: q(owner), public: q(owner), orgs: q(owner),
    group_roster: q(system, { fields: ["org", "group"] }),
    group_picking: q(system),
    group_standing: q(system, { fields: ["org"] }),
    // The centre asks order_queue with subject null and signs the
    // question's name as the assertion's subject (#114).
    order: q(owner), order_queue: q(owner, { subjectless: true }), listing: q(owner),
    orders_by_address: q(owner), listings_by_address: q(owner),
    listings_by_org: q(owner), listings_by_title: q(owner),
    errors: q(standing, { standing: true }),
    audit: q(standing, { standing: true, hook: "auditStanding", words: { window: ["day", "hour"] } }),
    backups: q(standing, { standing: true }),
    test_standing: q(standing, { standing: true }),
    adoption: q(standing, { standing: true }),
    test_account_signins: q(standing, { standing: true }),
    explain_finding: q(owner, { fields: ["explanation"], writes: true }),
  },
  acts: {
    suspend: q(owner), lift: q(owner),
    erase: q(owner, { fields: ["basis"], words: { basis: ["own request", "owner decision"] } }),
    note: q(["owner", "machinery"], { fields: ["text"] }),
    resend_invite: q(owner), clear_refusal_loop: q(owner), lift_machine_hold: q(owner),
    merge: q(owner, { fields: ["survivor", "basis"], words: { basis: ["same address", "operator basis"] } }),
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

// A hook's refusal (#112): a status of the hook's own, 4xx or 5xx but
// never 401, which is the kit's (the credential and the assertion), and
// the contract's { error, reason? } body. Only refusal() makes one, so
// no answer of the product's can be read as a refusal by its shape.
const REFUSAL = Symbol("ops refusal");
export function refusal(status, { error = "refused", reason } = {}) {
  if (!Number.isInteger(status) || status < 400 || status > 599 || status === 401) throw new TypeError("ops: a refusal's status is 4xx or 5xx, never 401");
  if (!isWord(error)) throw new TypeError("ops: a refusal's error is a word");
  if (reason !== undefined && typeof reason !== "string") throw new TypeError("ops: a refusal's reason is a string");
  return Object.freeze({ [REFUSAL]: true, status, body: { error, ...(reason !== undefined ? { reason } : {}) } });
}
const isRefusal = (v) => Boolean(v && typeof v === "object" && v[REFUSAL] === true);
const isWord = (v) => typeof v === "string" && v !== "";
const iso = (ms) => new Date(ms).toISOString();

const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const decode = (part) => JSON.parse(new TextDecoder().decode(unb64(part)));

const digest = async (v) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));

function sameBytes(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// The bearer against the credential the door holds: its plain value,
// its SHA-256 hex, or both, when it must match both. Neither held, or a
// hash that is not 64 hex characters, the door never opens.
async function doorOpens(given, env) {
  const plain = env.OPERATOR_DOOR_KEY;
  const hash = env.OPERATOR_DOOR_CREDENTIAL_HASH;
  if (!isWord(given) || (!isWord(plain) && !isWord(hash))) return false;
  if (isWord(hash) && !/^[0-9a-f]{64}$/i.test(hash)) return false;
  const seen = await digest(given);
  if (isWord(plain) && !sameBytes(seen, await digest(plain))) return false;
  if (isWord(hash) && !sameBytes(seen, fromHex(hash))) return false;
  return true;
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

// An owner session's Ops claim, judged as signin-memberspark's opsCovers
// judges it (#104): the word "all", or a list of ids naming this
// product. Anything else, an absent claim included, covers nothing.
function opsCovers(ops, productId) {
  if (ops === "all") return true;
  return Array.isArray(ops) && ops.every((id) => typeof id === "string") && ops.includes(productId);
}

// app-kit #165: an act grant covers acts; a read grant (ops_scope "read", or any word but "act") does not. Absent is the act grant of old.
function opsMayAct(ops, scope, productId) {
  return opsCovers(ops, productId) && (scope === undefined || scope === "act");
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
  const subject = body.subject === null && !isAct && ADMISSION.questions[name]?.subjectless ? name : body.subject;
  if (!isWord(name) || !isWord(id) || !isWord(subject) || !isWord(body.assertion)) return null;
  if (isAct && body.reason !== undefined && typeof body.reason !== "string") return null;
  const fields = {};
  for (const [k, v] of Object.entries(body)) if (!CALL_KEYS.includes(k)) fields[k] = v;
  return { kind, name, id, subject, assertion: body.assertion, fields, q: isAct ? "act:" + name : name };
}

// keyStore, optional (#117): { get(issuer), put(issuer, { keys, at }) },
// the key set shared between isolates, as cacheKeyStore(caches.default)
// gives. A set read from it is kept here too; an unknown kid's look-again
// goes past it to the origin and puts what it read. A throw is a miss.
export function createOps({ fetch: fetchImpl = (...args) => fetch(...args), now = () => Date.now(), keyStore } = {}) {
  const keySets = new Map(); // issuer -> { keys, at }, per isolate
  const fresh = (kept) => !!kept && Array.isArray(kept.keys) && typeof kept.at === "number" && kept.at <= now() && now() - kept.at < KEYS_KEPT_MS;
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
    if (keyStore) try { await keyStore.put(issuer, kept); } catch {}
    return kept;
  }

  async function keptKeys(issuer) {
    const kept = keySets.get(issuer);
    if (fresh(kept)) return kept;
    if (keyStore) {
      let shared;
      try { shared = await keyStore.get(issuer); } catch {}
      if (fresh(shared)) { keySets.set(issuer, shared); return shared; }
    }
    return readKeys(issuer);
  }

  async function keyFor(issuer, kid) {
    const kept = await keptKeys(issuer);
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

  const confirmedAnswer = (stored) => ({ state: "confirmed", ...(stored.detail !== undefined ? { detail: stored.detail } : {}) });

  // A store with claim/release holds the act across isolates: the claim
  // is taken before the hook and let go on any end but a stored
  // confirmation (#96). A store without them is guarded per isolate only.
  async function runAct(call, hook, hooks, at) {
    const { acts } = hooks;
    const stored = await acts.get(call.id);
    if (stored) return confirmedAnswer(stored);
    const claims = typeof acts.claim === "function";
    if (claims) {
      if (!(await acts.claim(call.id, call.name, at, iso(now() - CLAIM_LIFE_MS)))) return RUNNING_ELSEWHERE;
      const landed = await acts.get(call.id);
      if (landed) { await acts.release?.(call.id); return confirmedAnswer(landed); }
    }
    try {
      const answer = await hook(call);
      if (isRefusal(answer)) return answer;
      if (!answer || !["confirmed", "outstanding"].includes(answer.state) || (answer.detail !== undefined && typeof answer.detail !== "string")) return null;
      const out = { state: answer.state, ...(answer.detail !== undefined ? { detail: answer.detail } : {}) };
      if (out.state === "confirmed") await acts.putConfirmed(call.id, call.name, answer.detail, at);
      return out;
    } finally {
      if (claims) await acts.release?.(call.id);
    }
  }

  // Every answer but a 200 is told to hooks.refused before it goes
  // (#115): its status, error and reason, and the call as far as it was
  // read, never the assertion. A throw there changes no answer.
  async function handle(request, env, hooks) {
    const seen = {};
    const res = await respond(request, env, hooks, seen);
    if (res.status !== 200 && typeof hooks?.refused === "function") {
      const body = await res.clone().json().catch(() => ({}));
      const told = { status: res.status, error: body.error, ...(body.reason !== undefined ? { reason: body.reason } : {}), ...seen.call };
      try { await hooks.refused(told); } catch {}
    }
    return res;
  }

  async function respond(request, env, hooks, seen) {
    if (request.method !== "POST") return refuse(405, { error: "method" });
    const bearer = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!(await doorOpens(bearer, env))) return refuse(401, { error: "refused", reason: "credential" });

    let call;
    try { call = readCall(await request.json()); } catch { call = null; }
    if (!call) return refuse(400, { error: "bad_request" });
    seen.call = { kind: call.kind, name: call.name, q: call.q, id: call.id, subject: call.subject };
    const row = ADMISSION[call.kind === "act" ? "acts" : "questions"][call.name];
    if (!row) return refuse(403, { error: "refused", reason: "not a contract shape" });
    for (const f of row.fields) if (!isWord(call.fields[f])) return refuse(400, { error: "bad_request", reason: f });
    for (const [f, allowed] of Object.entries(row.words ?? {})) {
      if (call.fields[f] !== undefined && !allowed.includes(call.fields[f])) return refuse(400, { error: "bad_request", reason: f });
    }
    if (call.name === "explain_finding" && (call.fields.explanation.trim() === "" || call.fields.explanation.length > EXPLANATION_MAX)) return refuse(400, { error: "bad_request", reason: "explanation" });
    if (row.standing && call.subject !== env.PRODUCT_ID) return refuse(400, { error: "bad_request", reason: "subject" });
    if (call.kind === "act" && !hooks.acts) throw new Error("ops: an act needs hooks.acts, the acts store");

    let claims;
    try { claims = await judge(call.assertion, call, env); } catch { claims = null; }
    const shape = claims && shapeOf(claims);
    if (!shape) return refuse(401, { error: "refused", reason: "assertion" });
    if (shape === "owner" && !opsCovers(claims.ops, env.PRODUCT_ID)) return refuse(401, { error: "refused", reason: "ops" });
    // app-kit #165: a read grant (the centre's ops_scope claim, anything but "act" or absent) reads; every act and the writing question are refused here, before the audit line.
    if (shape === "owner" && (call.kind === "act" || row.writes) && !opsMayAct(claims.ops, claims.ops_scope, env.PRODUCT_ID)) return refuse(403, { error: "refused", reason: "read-only grant" });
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
    // The product's own rules, before anything is written (#113).
    if (typeof hooks.refuse === "function") {
      let judged;
      try { judged = await hooks.refuse(hookCall); } catch (e) { if (isRefusal(e)) judged = e; else throw e; }
      if (isRefusal(judged)) return refuse(judged.status, judged.body);
      if (judged != null) return refuse(500, { error: "bad_answer" });
    }
    const entry = { at, kind: call.kind === "act" ? "operator_act" : "operator_lookup", road: hookCall.road, actor: claims.sub, name: call.name, id: call.id, subject: call.subject, fields: call.fields };
    const writing = (async () => {
      try { return typeof hooks.writeAuditLine === "function" && (await hooks.writeAuditLine(entry)) !== false; } catch { return false; }
    })();
    const notWritten = () => refuse(503, { error: "refused", reason: "audit not written" });

    const hook = hooks[row.hook ?? call.name];
    if (typeof hook !== "function") return (await writing) ? refuse(400, { error: "unknown_shape" }) : notWritten();

    // A plain question reads, so its gather runs beside the write and
    // the answer waits on both (#116). An act or a writing question
    // runs only once the line is written.
    const beside = call.kind !== "act" && !row.writes;
    if (!beside && !(await writing)) return notWritten();

    let answer, composedAt = at;
    try {
      if (beside) {
        const [gathered, written] = await Promise.all([Promise.resolve().then(() => hook(hookCall)).then((a) => ({ a, at: iso(now()) }), (e) => ({ e })), writing]);
        if (!written) return notWritten();
        if ("e" in gathered) throw gathered.e;
        answer = gathered.a;
        composedAt = gathered.at;
      } else if (call.kind === "act") {
        let run = running.get(call.id);
        if (!run) {
          run = runAct(hookCall, hook, hooks, at);
          running.set(call.id, run);
          const done = () => running.delete(call.id);
          run.then(done, done);
        }
        answer = await run;
      } else {
        answer = await hook(hookCall);
      }
    } catch (e) {
      if (isRefusal(e)) return refuse(e.status, e.body);
      throw e;
    }
    if (isRefusal(answer)) return refuse(answer.status, answer.body);
    if (call.kind === "act" && !answer) return refuse(500, { error: "bad_answer" });
    if (row.standing && answer && typeof answer === "object" && answer.judged_at === undefined) answer = { ...answer, judged_at: composedAt };
    return Response.json({ answered_at: iso(now()), audit: { written: true, at }, answer });
  }

  return { handle };
}

// One door per isolate: its key set is kept here.
export const ops = createOps();

// A keyStore over a Cache API cache (caches.default on a Worker or Pages):
// the set is held five minutes under a key of the issuer's own origin.
export function cacheKeyStore(cache, { seconds = 300 } = {}) {
  const at = (issuer) => new Request(issuer + "/.well-known/app-kit-ops-key-set");
  return {
    async get(issuer) {
      const res = await cache.match(at(issuer));
      return res ? res.json() : null;
    },
    async put(issuer, set) {
      await cache.put(at(issuer), Response.json(set, { headers: { "cache-control": "max-age=" + seconds } }));
    },
  };
}

// The shipped acts store, over the app's D1 (migrations/0001_ops_acts.sql).
// The first confirmation of an act_id stands; a second is ignored. A
// claim (migrations/0002_ops_act_claims.sql) is held while the act runs.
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
    async claim(actId, act, at, before) {
      const r = await db.prepare("INSERT INTO ops_act_claims (act_id, act, claimed_at) VALUES (?, ?, ?) ON CONFLICT(act_id) DO UPDATE SET act = excluded.act, claimed_at = excluded.claimed_at WHERE ops_act_claims.claimed_at < ?")
        .bind(actId, act, at, before).run();
      return r.meta.changes === 1;
    },
    async release(actId) {
      await db.prepare("DELETE FROM ops_act_claims WHERE act_id = ?").bind(actId).run();
    },
  };
}
