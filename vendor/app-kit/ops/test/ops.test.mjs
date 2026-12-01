// app-kit ops/ (Spec 2, "ops/: the operator door, in full"; app-kit #89),
// against MemberSpark docs/spec/operator-doors.md. Every assertion here is
// really signed with a P-256 key minted per run and judged against a
// served JWKS; nothing skips the signature. Invented people only.
import test from "node:test";
import assert from "node:assert/strict";
import { createOps, ADMISSION, d1ActsStore, refusal, cacheKeyStore } from "../ops.js";
import { OPS_MIGRATIONS } from "./migrations.mjs";
import { d1 } from "./d1-stand-in.mjs";

const ISSUER = "https://centre.example.test";
const PRODUCT = "grabaspot";
const DOOR_KEY = "door-" + crypto.randomUUID();
const ENV = { MEMBERSPARK_ISSUER: ISSUER, PRODUCT_ID: PRODUCT, OPERATOR_DOOR_KEY: DOOR_KEY };
const TEST_PERSON = "acct-test-olive";
const REAL_LOOKING = "acct-wren";

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const enc = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

async function signer(kid) {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid, alg: "ES256", use: "sig" };
  async function sign(claims, header = {}) {
    const input = enc({ alg: "ES256", typ: "ms-operator-assertion", kid, ...header }) + "." + enc(claims);
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(input));
    return input + "." + b64url(sig);
  }
  return { jwk, sign };
}

// The centre, as far as a door sees it: a discovery document and a key set.
async function centre() {
  const key = await signer("k1");
  const reads = { discovery: 0, jwks: 0 };
  const served = { keys: [key.jwk] };
  const fetch = async (url) => {
    const u = String(url);
    if (u === ISSUER + "/.well-known/openid-configuration") { reads.discovery++; return Response.json({ issuer: ISSUER, jwks_uri: ISSUER + "/keys/set.json" }); }
    if (u === ISSUER + "/keys/set.json") { reads.jwks++; return Response.json(served); }
    return new Response("not found", { status: 404 });
  };
  return { key, reads, served, fetch };
}

let clock = Date.parse("2026-11-29T12:00:00Z");
const now = () => clock;
const sec = () => Math.floor(clock / 1000);

// The three shapes the contract names, for one call.
function claimsFor({ shape = "owner", q, jti, subject, ...extra }) {
  const base = { iss: ISSUER, aud: PRODUCT, jti, q, subject, iat: sec(), exp: sec() + 60 };
  if (shape === "owner") return { ...base, sub: "admin-1", sid: "sess-1", ops: "all", ...extra };
  if (shape === "system") return { ...base, sub: "system", sid: null, ...extra };
  if (shape === "machinery") return { ...base, sub: "machinery:machinery-acts", scope: [PRODUCT], ...extra };
  throw new Error(shape);
}

async function setup({ hooks: more = {}, store, env = ENV } = {}) {
  const c = await centre();
  const ops = createOps({ fetch: c.fetch, now });
  const audit = [];
  const calls = [];
  const acts = store ?? d1ActsStore(await migrated());
  const hooks = {
    writeAuditLine: async (entry) => { audit.push(entry); },
    isTestAccount: async (subject) => subject === TEST_PERSON,
    acts,
    standing: async (call) => { calls.push(call); return { standing: "member", role: "spotter" }; },
    errors: async (call) => { calls.push(call); return { log_state: "none", window_start: "2026-11-28T00:00:00Z", window_end: "2026-11-29T00:00:00Z", window_total: 0 }; },
    auditStanding: async (call) => { calls.push(call); return { families: [], judged_at: "2026-11-29T11:00:00Z" }; },
    group_roster: async (call) => { calls.push(call); return { on_roster: true }; },
    explain_finding: async (call) => { calls.push(call); return { recorded: true }; },
    note: async (call) => { calls.push(call); return { state: "confirmed", detail: "noted" }; },
    erase: async (call) => { calls.push(call); return { state: "confirmed", detail: "erased" }; },
    suspend: async (call) => { calls.push(call); return { state: "outstanding", detail: "no suspension of our own" }; },
    ...more,
  };
  const door = async ({ body, claims, sign = true, key = DOOR_KEY, raw, via = ops }) => {
    const assertion = sign ? await c.key.sign(claims) : body.assertion;
    const payload = raw ?? JSON.stringify({ ...body, ...(sign ? { assertion } : {}) });
    const req = new Request("https://grabaspot.test/operator/door", {
      method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: payload,
    });
    const res = await via.handle(req, env, hooks);
    return { status: res.status, body: await res.json() };
  };
  const ask = (question, subject, extra = {}, shape, claimExtra = {}) => {
    const lookup_id = crypto.randomUUID();
    return door({ body: { lookup_id, question, subject, ...extra }, claims: claimsFor({ shape, q: question, jti: lookup_id, subject, ...claimExtra }) });
  };
  const fire = (act, subject, extra = {}, shape, { act_id = crypto.randomUUID(), via, ...claimExtra } = {}) =>
    door({ via, body: { act_id, act, subject, ...extra }, claims: claimsFor({ shape, q: "act:" + act, jti: act_id, subject, ...claimExtra }) });
  return { c, ops, audit, calls, hooks, acts, door, ask, fire };
}

async function migrated() {
  const db = d1();
  for (const sql of OPS_MIGRATIONS) await db.exec(sql);
  return db;
}

// ---- the admission table, row by row (B2, B-new-1) ----

const CONTRACT = {
  questions: {
    // The owner's live Admin session is the default caller for every
    // question; the per-product standing questions add the centre as
    // itself, they do not take the owner off them (app-kit #107).
    owner: ["standing", "entries", "public", "orgs", "order", "order_queue", "listing", "orders_by_address", "listings_by_address", "listings_by_org", "listings_by_title", "explain_finding",
      "errors", "audit", "backups", "test_standing", "adoption", "test_account_signins"],
    system: ["group_roster", "group_picking", "group_standing", "errors", "audit", "backups", "test_standing", "adoption", "test_account_signins"],
  },
  acts: {
    owner: ["suspend", "lift", "erase", "note", "resend_invite", "clear_refusal_loop", "lift_machine_hold", "merge", "email_change", "org_restore_role", "org_add_member", "org_remove_member", "listing_takedown", "listing_restore"],
    system: ["group_news", "group_first_use"],
    machinery: ["note"],
  },
};

test("the admission table holds every question and act the contract names, and no other", () => {
  const shapesOf = (kind, name) => Object.entries(CONTRACT[kind]).filter(([, names]) => names.includes(name)).map(([s]) => s).sort();
  for (const kind of ["questions", "acts"]) {
    const named = new Set(Object.values(CONTRACT[kind]).flat());
    assert.deepEqual(Object.keys(ADMISSION[kind]).sort(), [...named].sort(), kind);
    for (const name of named) assert.deepEqual([...ADMISSION[kind][name].shapes].sort(), shapesOf(kind, name), `${kind} ${name}`);
  }
});

// The table, asked through the door: each row admits its shapes and
// refuses the others, before any audit line or hook.
const FIELDS = {
  group_roster: { org: "o1", group: "g1" }, group_standing: { org: "o1" }, explain_finding: { explanation: "a known blip" },
  erase: { basis: "own request" }, note: { text: "hello" }, merge: { survivor: "acct-2", basis: "same address" },
  email_change: { new_address: "new@example.test" }, org_restore_role: { org: "o1", role: "lead" }, org_add_member: { org: "o1" }, org_remove_member: { org: "o1" },
  group_news: { org: "o1", group: "g1", binding: "b1", sheet: "s1", notice: "n1" }, group_first_use: { org: "o1", group: "g1", binding: "b1", sheet: "s1", product: "p1" },
};
for (const kind of ["questions", "acts"]) {
  for (const name of new Set(Object.values(CONTRACT[kind]).flat())) {
    for (const shape of ["owner", "system", "machinery"]) {
      const admitted = Boolean(CONTRACT[kind][shape]?.includes(name));
      test(`${kind} ${name} under the ${shape} shape is ${admitted ? "admitted" : "refused"}`, async () => {
        const answer = kind === "acts" ? async () => ({ state: "confirmed" }) : async () => ({});
        const t = await setup({ hooks: { [name === "audit" ? "auditStanding" : name]: answer } });
        const r = kind === "acts" ? await t.fire(name, TEST_PERSON, FIELDS[name], shape) : await t.ask(name, ADMISSION.questions[name].standing ? PRODUCT : "subj-1", FIELDS[name], shape);
        if (admitted) {
          assert.equal(r.status, 200, JSON.stringify(r.body));
          assert.equal(t.audit.length, 1);
        } else {
          assert.equal(r.status, 403, JSON.stringify(r.body));
          assert.deepEqual(r.body, { error: "refused", reason: "shape not admitted" });
          assert.equal(t.audit.length, 0, "a refused shape writes no audit line");
        }
      });
    }
  }
}

// ---- the credential, then the assertion ----

test("a call with no credential or the wrong one is refused 401 before anything is read", async () => {
  const t = await setup();
  const lookup_id = crypto.randomUUID();
  const r = await t.door({ key: "not-the-key", body: { lookup_id, question: "standing", subject: "acct-1" }, claims: claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }) });
  assert.equal(r.status, 401);
  assert.deepEqual(r.body, { error: "refused", reason: "credential" });
  assert.equal(t.c.reads.jwks, 0);
  assert.equal(t.audit.length, 0);
});

test("a door with no OPERATOR_DOOR_KEY set never opens", async () => {
  const c = await centre();
  const ops = createOps({ fetch: c.fetch, now });
  const res = await ops.handle(new Request("https://x.test/door", { method: "POST", headers: { authorization: "Bearer " }, body: "{}" }), { ...ENV, OPERATOR_DOOR_KEY: "" }, {});
  assert.equal(res.status, 401);
});

// app-kit #115: hooks.refused hears every refusal the door answers,
// before it is answered, with the call as far as it was read.
test("hooks.refused hears each refusal the kit answers, with the call as far as it was read (app-kit #115)", async () => {
  const heard = [];
  const t = await setup({ hooks: { refused: async (r) => { heard.push(r); } } });
  const lookup_id = crypto.randomUUID();
  await t.door({ key: "not-the-key", body: { lookup_id, question: "standing", subject: "acct-1" }, claims: claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }) });
  assert.deepEqual(heard.at(-1), { status: 401, error: "refused", reason: "credential" });
  await t.ask("standing", "acct-1", {}, "owner", { ops: undefined });
  assert.deepEqual(heard.at(-1), { status: 401, error: "refused", reason: "ops", kind: "question", name: "standing", q: "standing", id: heard.at(-1).id, subject: "acct-1" });
  await t.ask("explain_finding", "audit:x", { explanation: "x" }, "system");
  assert.equal(heard.at(-1).status, 403);
  assert.equal(heard.at(-1).reason, "shape not admitted");
  await t.fire("erase", "acct-1", { basis: "a whim" }, "owner");
  assert.deepEqual([heard.at(-1).status, heard.at(-1).error, heard.at(-1).reason, heard.at(-1).q], [400, "bad_request", "basis", "act:erase"]);
  assert.equal(heard.length, 4);
  assert.equal((await t.ask("standing", "acct-1")).status, 200);
  assert.equal(heard.length, 4, "an answer is not a refusal");
  assert.equal(JSON.stringify(heard).includes("assertion"), false, "the assertion is never handed on");
});

test("hooks.refused hears a product's own refusal too, and a throw in it changes no answer (app-kit #115)", async () => {
  const heard = [];
  const t = await setup({ hooks: { listing: async () => refusal(404, { error: "not_found", reason: "subject" }), refused: async (r) => { heard.push(r); throw new Error("log down"); } } });
  const r = await t.ask("listing", "listing-9");
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: "not_found", reason: "subject" });
  assert.equal(heard[0].status, 404);
  assert.equal(heard[0].name, "listing");
});

// app-kit #114: the centre asks order_queue with subject null in the
// body and the question's name as the assertion's subject
// (service/src/actions.js viewCall).
const nullSubject = (t, question, claimSubject) => {
  const lookup_id = crypto.randomUUID();
  return t.door({ body: { lookup_id, question, subject: null }, claims: claimsFor({ q: question, jti: lookup_id, subject: claimSubject }) });
};

test("order_queue with subject null, its assertion naming order_queue, is answered as the centre sends it (app-kit #114)", async () => {
  const seen = [];
  const t = await setup({ hooks: { order_queue: async (call) => { seen.push(call); return { orders: [] }; } } });
  const r = await nullSubject(t, "order_queue", "order_queue");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.answer, { orders: [] });
  assert.equal(seen[0].subject, "order_queue");
  assert.equal(t.audit[0].subject, "order_queue");
});

test("a null subject is refused when the assertion names another subject, or on any other question (app-kit #114)", async () => {
  const t = await setup({ hooks: { order_queue: async () => ({ orders: [] }), listing: async () => ({}) } });
  assert.equal((await nullSubject(t, "order_queue", "acct-1")).status, 401);
  const other = await nullSubject(t, "listing", "listing");
  assert.equal(other.status, 400);
  assert.deepEqual(other.body, { error: "bad_request" });
  assert.equal(t.audit.length, 0);
});

// app-kit #113: the catalogue's closed words are checked before any
// assertion work, and hooks.refuse(call) judges the product's own rules
// after the assertion and before the audit line.
test("a call outside the catalogue's closed words is refused 400 before any assertion work or audit line (app-kit #113)", async () => {
  const cases = [
    ["act", "erase", "acct-1", { basis: "a whim" }, "basis"],
    ["act", "merge", "acct-1", { survivor: "acct-2", basis: "vibes" }, "basis"],
    ["question", "explain_finding", "audit:x", { explanation: "   " }, "explanation"],
    ["question", "errors", "msub-person", {}, "subject"],
    ["question", "test_account_signins", "fundingspark", {}, "subject"],
    ["question", "audit", PRODUCT, { window: "week" }, "window"],
  ];
  for (const [kind, name, subject, fields, reason] of cases) {
    const t = await setup({ hooks: { merge: async () => ({ state: "confirmed" }) } });
    const shape = ADMISSION.questions[name]?.standing ? "system" : "owner";
    const r = kind === "act" ? await t.fire(name, subject, fields, shape) : await t.ask(name, subject, fields, shape);
    assert.equal(r.status, 400, name);
    assert.deepEqual(r.body, { error: "bad_request", reason }, name);
    assert.equal(t.c.reads.jwks, 0, name + ": no assertion work");
    assert.equal(t.audit.length, 0, name);
  }
});

test("the catalogue's own words pass: both erase and both merge bases, an audit window of day or hour (app-kit #113)", async () => {
  const t = await setup({ hooks: { merge: async () => ({ state: "confirmed" }) } });
  for (const basis of ["own request", "owner decision"]) assert.equal((await t.fire("erase", "acct-1", { basis }, "owner")).status, 200, basis);
  for (const basis of ["same address", "operator basis"]) assert.equal((await t.fire("merge", "acct-1", { survivor: "acct-2", basis }, "owner")).status, 200, basis);
  for (const window of ["day", "hour"]) assert.equal((await t.ask("audit", PRODUCT, { window }, "system")).status, 200, window);
});

test("hooks.refuse judges the call after the assertion and before the audit line; a refusal writes nothing and runs nothing (app-kit #113)", async () => {
  const seen = [];
  const t = await setup({ hooks: { refuse: async (call) => { seen.push(call); return call.fields.text.length > 20 ? refusal(400, { error: "bad_request", reason: "text" }) : null; } } });
  const long = await t.fire("note", "acct-1", { text: "x".repeat(21) }, "owner");
  assert.equal(long.status, 400);
  assert.deepEqual(long.body, { error: "bad_request", reason: "text" });
  assert.equal(t.audit.length, 0);
  assert.equal(t.calls.length, 0);
  assert.equal(seen[0].actor, "admin-1");
  assert.equal(seen[0].road, "admin");
  assert.equal(seen[0].name, "note");
  assert.equal((await t.fire("note", "acct-1", { text: "short" }, "owner")).status, 200);
  assert.equal(t.audit.length, 1);
});

test("hooks.refuse may throw its refusal; anything but a refusal or nothing is a product fault, with no audit line (app-kit #113)", async () => {
  const thrown = await setup({ hooks: { refuse: async () => { throw refusal(404, { reason: "subject" }); } } });
  const r = await thrown.ask("standing", "acct-1");
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: "refused", reason: "subject" });
  assert.equal(thrown.audit.length, 0);
  const odd = await setup({ hooks: { refuse: async () => ({ status: 404 }) } });
  const o = await odd.ask("standing", "acct-1");
  assert.equal(o.status, 500);
  assert.deepEqual(o.body, { error: "bad_answer" });
  assert.equal(odd.audit.length, 0);
});

test("an assertion that fails is refused 401 before hooks.refuse is asked (app-kit #113)", async () => {
  let asked = 0;
  const t = await setup({ hooks: { refuse: async () => { asked++; return null; } } });
  assert.equal((await t.ask("standing", "acct-1", {}, "owner", { ops: undefined })).status, 401);
  assert.equal(asked, 0);
});

// app-kit #112: a hook that cannot answer refuses through refusal(),
// returned or thrown, after the audit line, in the contract's shape.
test("a question hook returning a refusal answers its status and body, after its audit line (app-kit #112)", async () => {
  const t = await setup({ hooks: { auditStanding: async () => refusal(503, { reason: "unavailable" }) } });
  const r = await t.ask("audit", PRODUCT, {}, "system");
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { error: "refused", reason: "unavailable" });
  assert.equal(t.audit.length, 1, "the call is written before the hook refuses");
});

test("a question hook throwing a refusal answers it too (app-kit #112)", async () => {
  const t = await setup({ hooks: { listing: async () => { throw refusal(404, { error: "not_found", reason: "subject" }); } } });
  const r = await t.ask("listing", "listing-9");
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: "not_found", reason: "subject" });
  assert.equal(t.audit.length, 1);
});

test("an act hook's refusal is answered, stores nothing, and a retry runs again (app-kit #112)", async () => {
  let runs = 0;
  for (const road of ["return", "throw"]) {
    const t = await setup({ hooks: { erase: async () => { runs++; const r = refusal(404, { reason: "No account here stands under that id." }); if (road === "throw") throw r; return r; } } });
    const act_id = "act-" + crypto.randomUUID();
    const first = await t.fire("erase", "acct-9", { basis: "own request" }, "owner", { act_id });
    assert.equal(first.status, 404, road);
    assert.deepEqual(first.body, { error: "refused", reason: "No account here stands under that id." });
    assert.equal(await t.acts.get(act_id), null);
    assert.equal((await t.fire("erase", "acct-9", { basis: "own request" }, "owner", { act_id })).status, 404);
  }
  assert.equal(runs, 4);
});

test("refusal() takes only a 4xx or 5xx status the kit does not own, and a word for error (app-kit #112)", () => {
  for (const status of [200, 302, 401, 600, 404.5, "404"]) assert.throws(() => refusal(status), TypeError, String(status));
  assert.throws(() => refusal(404, { error: "" }), TypeError);
  assert.throws(() => refusal(404, { reason: 7 }), TypeError);
  refusal(400); refusal(409, { reason: "x" }); refusal(503);
});

test("a plain object shaped like a refusal is an answer, not a refusal (app-kit #112)", async () => {
  const t = await setup({ hooks: { listing: async () => ({ refuse: { status: 404 } }) } });
  const r = await t.ask("listing", "listing-9");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.answer, { refuse: { status: 404 } });
});

// app-kit #104: an owner session is admitted only when its Ops claim
// covers this product, as signin-memberspark's opsCovers judges it: the
// word "all", or a list naming the product. The centre mints the claim
// on the assertion from the person's ops grants (MemberSpark #1325).
test("an owner session whose ops claim does not cover this product is refused 401 before the audit line (app-kit #104)", async () => {
  for (const ops of [undefined, null, ["fundingspark"], PRODUCT, "ALL", [PRODUCT, 7], {}]) {
    const t = await setup();
    const r = await t.ask("standing", "acct-1", {}, "owner", { ops });
    assert.equal(r.status, 401, JSON.stringify(ops));
    assert.deepEqual(r.body, { error: "refused", reason: "ops" });
    assert.equal(t.audit.length, 0);
    assert.equal(t.calls.length, 0);
    const act = await t.fire("note", "acct-1", { text: "x" }, "owner", { ops });
    assert.equal(act.status, 401);
    assert.equal(t.audit.length, 0);
  }
});

test("an owner session whose ops claim is all, or lists this product, is admitted (app-kit #104)", async () => {
  for (const ops of ["all", [PRODUCT], ["fundingspark", PRODUCT]]) {
    const t = await setup();
    assert.equal((await t.ask("standing", "acct-1", {}, "owner", { ops })).status, 200, JSON.stringify(ops));
  }
});

test("the centre as itself and the machinery proof carry no ops claim, and are not judged on one (app-kit #104)", async () => {
  const t = await setup();
  assert.equal((await t.ask("group_roster", "acct-1", { org: "o", group: "g" }, "system")).status, 200);
  assert.equal((await t.fire("note", TEST_PERSON, { text: "m" }, "machinery")).status, 200);
});

// app-kit #103: mail-service, Feedback and GrabASpot hold only the
// SHA-256 hex of the door credential, OPERATOR_DOOR_CREDENTIAL_HASH.
const sha256Hex = async (v) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)))].map((b) => b.toString(16).padStart(2, "0")).join("");

test("a door holding only the credential's SHA-256 hex opens to the credential, and to nothing else (app-kit #103)", async () => {
  const hash = await sha256Hex(DOOR_KEY);
  for (const held of [hash, hash.toUpperCase()]) {
    const t = await setup({ env: { MEMBERSPARK_ISSUER: ISSUER, PRODUCT_ID: PRODUCT, OPERATOR_DOOR_CREDENTIAL_HASH: held } });
    const ok = await t.ask("standing", "acct-1");
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const lookup_id = crypto.randomUUID();
    const wrong = await t.door({ key: "not-the-key", body: { lookup_id, question: "standing", subject: "acct-1" }, claims: claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }) });
    assert.equal(wrong.status, 401);
    const asHash = await t.door({ key: hash, body: { lookup_id, question: "standing", subject: "acct-1" }, claims: claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }) });
    assert.equal(asHash.status, 401, "the hash itself is not the credential");
  }
});

test("a door credential hash that is not 64 hex characters never opens the door (app-kit #103)", async () => {
  for (const held of ["", "abc", (await sha256Hex(DOOR_KEY)).slice(1) + "z"]) {
    const t = await setup({ env: { MEMBERSPARK_ISSUER: ISSUER, PRODUCT_ID: PRODUCT, OPERATOR_DOOR_CREDENTIAL_HASH: held } });
    assert.equal((await t.ask("standing", "acct-1")).status, 401, held);
  }
});

test("a door holding the plain credential and its hash needs the bearer to match both (app-kit #103)", async () => {
  const t = await setup({ env: { ...ENV, OPERATOR_DOOR_CREDENTIAL_HASH: await sha256Hex("another-key") } });
  assert.equal((await t.ask("standing", "acct-1")).status, 401);
  const both = await setup({ env: { ...ENV, OPERATOR_DOOR_CREDENTIAL_HASH: await sha256Hex(DOOR_KEY) } });
  assert.equal((await both.ask("standing", "acct-1")).status, 200);
});

test("an owner session question answers in the standing envelope after its audit line", async () => {
  const t = await setup();
  const r = await t.ask("standing", "acct-1");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { answered_at: new Date(clock).toISOString(), audit: { written: true, at: new Date(clock).toISOString() }, answer: { standing: "member", role: "spotter" } });
  assert.equal(t.audit.length, 1);
  const [line] = t.audit;
  assert.equal(line.kind, "operator_lookup");
  assert.equal(line.road, "admin");
  assert.equal(line.actor, "admin-1");
  assert.equal(line.name, "standing");
  assert.equal(line.subject, "acct-1");
  assert.equal(t.calls[0].subject, "acct-1");
  assert.equal(t.calls[0].actor, "admin-1");
});

test("the JWKS comes from the issuer's discovery document and is kept", async () => {
  const t = await setup();
  await t.ask("standing", "acct-1");
  await t.ask("standing", "acct-1");
  assert.equal(t.c.reads.discovery, 1);
  assert.equal(t.c.reads.jwks, 1);
});

test("an unknown kid re-reads the key set at most once a minute (#1153)", async () => {
  const t = await setup();
  await t.ask("standing", "acct-1");
  const stranger = await signer("k-unknown");
  const forged = async () => {
    const lookup_id = crypto.randomUUID();
    const assertion = await stranger.sign(claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }));
    return t.door({ sign: false, body: { lookup_id, question: "standing", subject: "acct-1", assertion } });
  };
  clock += 61_000;
  assert.equal((await forged()).status, 401);
  assert.equal(t.c.reads.jwks, 2, "one re-read for the unknown kid");
  assert.equal((await forged()).status, 401);
  assert.equal(t.c.reads.jwks, 2, "no second re-read inside the minute");
  // A rotation: the new key is published, and a minute on it is read.
  t.c.served.keys.push(stranger.jwk);
  clock += 61_000;
  assert.equal((await forged()).status, 200);
  assert.equal(t.c.reads.jwks, 3);
});

// A key store the isolates share (app-kit #117): a fresh isolate reads
// the set from it, not from the origin; an unknown kid's look-again
// goes past it to the origin and puts what it read.
function sharedStore() {
  const held = new Map();
  const log = { gets: 0, puts: 0 };
  return { log, held, get: async (issuer) => { log.gets++; return held.get(issuer) ?? null; }, put: async (issuer, set) => { log.puts++; held.set(issuer, structuredClone(set)); } };
}

test("isolates sharing a keyStore read the origin's key set once between them (#117)", async () => {
  const t = await setup();
  const keyStore = sharedStore();
  const ask = (via) => { const lookup_id = crypto.randomUUID(); return t.door({ via, body: { lookup_id, question: "standing", subject: "acct-1" }, claims: claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }) }); };
  for (let i = 0; i < 3; i++) assert.equal((await ask(createOps({ fetch: t.c.fetch, now, keyStore }))).status, 200);
  assert.equal(t.c.reads.discovery, 1);
  assert.equal(t.c.reads.jwks, 1);
  assert.equal(keyStore.log.puts, 1);
  assert.deepEqual(keyStore.held.get(ISSUER).keys, t.c.served.keys);
});

test("a shared set an hour old is read again from the origin (#117)", async () => {
  const t = await setup();
  const keyStore = sharedStore();
  keyStore.held.set(ISSUER, { keys: t.c.served.keys, at: clock - 60 * 60_000 });
  const lookup_id = crypto.randomUUID();
  const r = await t.door({ via: createOps({ fetch: t.c.fetch, now, keyStore }), body: { lookup_id, question: "standing", subject: "acct-1" }, claims: claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }) });
  assert.equal(r.status, 200);
  assert.equal(t.c.reads.jwks, 1);
  assert.equal(keyStore.held.get(ISSUER).at, clock);
});

test("an unknown kid's look-again goes past the shared store to the origin, and puts the new set (#117)", async () => {
  const t = await setup();
  const keyStore = sharedStore();
  const rotated = await signer("k2");
  keyStore.held.set(ISSUER, { keys: t.c.served.keys.slice(), at: clock - 2 * 60_000 });
  t.c.served.keys.push(rotated.jwk);
  const lookup_id = crypto.randomUUID();
  const assertion = await rotated.sign(claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }));
  const r = await t.door({ via: createOps({ fetch: t.c.fetch, now, keyStore }), sign: false, body: { lookup_id, question: "standing", subject: "acct-1", assertion } });
  assert.equal(r.status, 200);
  assert.equal(t.c.reads.jwks, 1, "the look-again read the origin");
  assert.ok(keyStore.held.get(ISSUER).keys.some((k) => k.kid === "k2"));
});

test("a keyStore that throws is a miss, never a refusal (#117)", async () => {
  const t = await setup();
  const keyStore = { get: async () => { throw new Error("cache down"); }, put: async () => { throw new Error("cache down"); } };
  const lookup_id = crypto.randomUUID();
  const r = await t.door({ via: createOps({ fetch: t.c.fetch, now, keyStore }), body: { lookup_id, question: "standing", subject: "acct-1" }, claims: claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }) });
  assert.equal(r.status, 200);
  assert.equal(t.c.reads.jwks, 1);
});

test("cacheKeyStore keeps the set in a Cache API cache for five minutes (#117)", async () => {
  const kept = new Map();
  const cache = { match: async (req) => kept.get(new Request(req).url)?.clone(), put: async (req, res) => { kept.set(new Request(req).url, res); } };
  const store = cacheKeyStore(cache);
  assert.equal(await store.get(ISSUER), null);
  await store.put(ISSUER, { keys: [{ kid: "k1" }], at: clock });
  assert.deepEqual(await store.get(ISSUER), { keys: [{ kid: "k1" }], at: clock });
  const [res] = [...kept.values()];
  assert.equal(res.headers.get("cache-control"), "max-age=300");
});

const BAD_ASSERTIONS = {
  "a wrong signature": async (t, claims) => (await t.c.key.sign(claims)).slice(0, -4) + "AAAA",
  "another algorithm": async (t, claims) => t.c.key.sign(claims, { alg: "HS256" }),
  "another typ": async (t, claims) => t.c.key.sign(claims, { typ: "JWT" }),
  "another issuer": async (t, claims) => t.c.key.sign({ ...claims, iss: "https://elsewhere.test" }),
  "another product's aud": async (t, claims) => t.c.key.sign({ ...claims, aud: "fundingspark" }),
  "an expired exp": async (t, claims) => t.c.key.sign({ ...claims, iat: sec() - 120, exp: sec() - 1 }),
  "an exp more than 60 seconds off": async (t, claims) => t.c.key.sign({ ...claims, exp: sec() + 600 }),
  "an iat and exp minted ten minutes ahead": async (t, claims) => t.c.key.sign({ ...claims, iat: sec() + 540, exp: sec() + 600 }),
  "a mismatched jti": async (t, claims) => t.c.key.sign({ ...claims, jti: "another-call" }),
  "another question in q": async (t, claims) => t.c.key.sign({ ...claims, q: "entries" }),
  "another subject": async (t, claims) => t.c.key.sign({ ...claims, subject: "acct-2" }),
  "a wrong sid (empty)": async (t, claims) => t.c.key.sign({ ...claims, sid: "" }),
  "no sid at all on an owner call": async (t, claims) => { const { sid, ...rest } = claims; return t.c.key.sign(rest); },
  "a system sub with a session id": async (t, claims) => t.c.key.sign({ ...claims, sub: "system" }),
  "not a JWT": async () => "not-a-token",
};
for (const [what, make] of Object.entries(BAD_ASSERTIONS)) {
  test(`an assertion with ${what} is refused 401 with no audit line and no hook`, async () => {
    const t = await setup();
    const lookup_id = crypto.randomUUID();
    const assertion = await make(t, claimsFor({ q: "standing", jti: lookup_id, subject: "acct-1" }));
    const r = await t.door({ sign: false, body: { lookup_id, question: "standing", subject: "acct-1", assertion } });
    assert.equal(r.status, 401, JSON.stringify(r.body));
    assert.deepEqual(r.body, { error: "refused", reason: "assertion" });
    assert.equal(t.audit.length, 0);
    assert.equal(t.calls.length, 0);
  });
}

test("a system call must carry sid present and null; absent sid is not the system shape", async () => {
  const t = await setup();
  const lookup_id = crypto.randomUUID();
  const { sid, ...noSid } = claimsFor({ shape: "system", q: "errors", jti: lookup_id, subject: PRODUCT });
  const r = await t.door({ sign: false, body: { lookup_id, question: "errors", subject: PRODUCT, assertion: await t.c.key.sign(noSid) } });
  assert.equal(r.status, 401);
  assert.equal(t.audit.length, 0);
});

test("a body that is not the contract's shape is refused 400 before any assertion work", async () => {
  const t = await setup();
  for (const raw of ["not json", JSON.stringify({ question: "standing", subject: "a" }), JSON.stringify({ lookup_id: "x", act_id: "y", question: "standing", act: "note", subject: "a", assertion: "t" })]) {
    const r = await t.door({ sign: false, raw, body: {} });
    assert.equal(r.status, 400, raw);
    assert.equal(r.body.error, "bad_request");
  }
  assert.equal(t.c.reads.jwks, 0);
});

test("a question the contract does not name is refused 403 with no audit line", async () => {
  const t = await setup({ hooks: { everything: async () => ({}) } });
  const r = await t.ask("everything", "acct-1");
  assert.equal(r.status, 403);
  assert.deepEqual(r.body, { error: "refused", reason: "not a contract shape" });
  assert.equal(t.audit.length, 0);
});

// ---- unsupported shapes (N-a) ----

test("a named question the product has no hook for answers 400 unknown_shape, after the audit line", async () => {
  const t = await setup();
  const r = await t.ask("entries", "acct-1");
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { error: "unknown_shape" });
  assert.equal(t.audit.length, 1);
  assert.equal(t.audit[0].name, "entries");
});

test("a named act the product has no hook for answers 400 unknown_shape, after the audit line", async () => {
  const t = await setup();
  const r = await t.fire("lift", "acct-1");
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { error: "unknown_shape" });
  assert.equal(t.audit.length, 1);
});

// ---- the audit line, first ----

test("a failed audit write refuses the question and sends no answer", async () => {
  const t = await setup({ hooks: { writeAuditLine: async () => { throw new Error("disk"); } } });
  const r = await t.ask("standing", "acct-1");
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { error: "refused", reason: "audit not written" });
});

// A question's gather runs beside its audit write; the answer waits on
// both (app-kit #116). The contract wants the write before the answer
// is sent, not before the gather.
test("a question's hook runs beside its audit write, and the answer waits for the write (#116)", async () => {
  let finish, started = false;
  const write = new Promise((r) => { finish = r; });
  const t = await setup({ hooks: {
    writeAuditLine: () => write,
    standing: async () => { started = true; return { standing: "member" }; },
  } });
  let settled = false;
  const pending = t.ask("standing", "acct-1").then((r) => { settled = true; return r; });
  for (let i = 0; i < 50 && !started; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(started, true, "the hook ran while the write was still pending");
  assert.equal(settled, false, "no answer before the write lands");
  finish();
  const r = await pending;
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.answer, { standing: "member" });
});

test("a write that fails beside the gather refuses 503, even when the hook answered or refused (#116)", async () => {
  for (const standing of [async () => ({ standing: "member" }), async () => refusal(404, { reason: "no such person" }), async () => { throw new Error("gather"); }]) {
    const t = await setup({ hooks: { writeAuditLine: async () => false, standing } });
    const r = await t.ask("standing", "acct-1");
    assert.equal(r.status, 503);
    assert.deepEqual(r.body, { error: "refused", reason: "audit not written" });
  }
});

test("explain_finding writes, so its hook waits for the audit write and a failed write runs it not (#116)", async () => {
  let finish;
  const write = new Promise((r) => { finish = r; });
  const t = await setup({ hooks: { writeAuditLine: () => write } });
  const pending = t.ask("explain_finding", "audit:sign-ins:2026-11-12", { explanation: "a known sweep" });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(t.calls.length, 0, "no write runs before the audit line");
  finish();
  assert.equal((await pending).status, 200);
  const failed = await setup({ hooks: { writeAuditLine: async () => { throw new Error("disk"); } } });
  assert.equal((await failed.ask("explain_finding", "audit:sign-ins:2026-11-12", { explanation: "a known sweep" })).status, 503);
  assert.equal(failed.calls.length, 0);
});

test("a failed audit write refuses an act, runs nothing, and leaves it safe to fire again", async () => {
  let fail = true;
  const audit = [];
  const t = await setup({ hooks: { writeAuditLine: async (e) => { if (fail) throw new Error("disk"); audit.push(e); } } });
  const act_id = "act-" + crypto.randomUUID();
  const first = await t.fire("erase", "acct-1", { basis: "own request" }, "owner", { act_id });
  assert.equal(first.status, 503);
  assert.equal(t.calls.length, 0);
  assert.equal(await t.acts.get(act_id), null);
  fail = false;
  const again = await t.fire("erase", "acct-1", { basis: "own request" }, "owner", { act_id });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.answer, { state: "confirmed", detail: "erased" });
  assert.equal(t.calls.length, 1);
  assert.equal(audit.length, 1);
});

test("a write hook that answers false is a failed write", async () => {
  const t = await setup({ hooks: { writeAuditLine: async () => false } });
  assert.equal((await t.ask("standing", "acct-1")).status, 503);
  assert.equal((await t.fire("note", "acct-1", { text: "x" })).status, 503);
  assert.ok(!t.calls.some((c) => c.name === "note"), "no act runs on a failed write");
});

test("the audit question is answered by auditStanding, never by writeAuditLine", async () => {
  const t = await setup();
  const r = await t.ask("audit", PRODUCT, { window: "hour" }, "system");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.answer, { families: [], judged_at: "2026-11-29T11:00:00Z" });
  assert.deepEqual(t.calls[0].fields, { window: "hour" });
  assert.equal(t.audit[0].road, "centre");
  assert.equal(t.audit[0].actor, "system");
});

// ---- the envelope and judged_at ----

test("a standing answer without judged_at gets the time it was composed", async () => {
  const t = await setup();
  const r = await t.ask("errors", PRODUCT, {}, "system");
  assert.equal(r.body.answer.judged_at, new Date(clock).toISOString());
  assert.equal(r.body.answer.log_state, "none");
});

// The stamp is the contract's mark for an answer composed live: the time
// the hook composed it, not the audit time before it ran (app-kit #118).
test("a stamped judged_at is the time the hook answered, after the audit line (#118)", async () => {
  const t = await setup({ hooks: { adoption: async () => { clock += 5_000; return { accounts_standing: 3 }; } } });
  const asked = clock;
  const r = await t.ask("adoption", PRODUCT, {}, "system");
  assert.equal(r.status, 200);
  assert.equal(r.body.audit.at, new Date(asked).toISOString());
  assert.equal(r.body.answer.judged_at, new Date(asked + 5_000).toISOString());
});

test("a standing hook with no record behind it refuses, and no judgement is stamped (#118)", async () => {
  const t = await setup({ hooks: { adoption: async () => refusal(404, { reason: "no adoption record" }) } });
  const r = await t.ask("adoption", PRODUCT, {}, "system");
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: "refused", reason: "no adoption record" });
});

test("a non-standing answer carries no judged_at", async () => {
  const t = await setup();
  const r = await t.ask("group_roster", "acct-1", { org: "o1", group: "g1" }, "system");
  assert.deepEqual(r.body.answer, { on_roster: true });
  assert.deepEqual(t.calls[0].fields, { org: "o1", group: "g1" });
});

// ---- explain_finding ----

test("explain_finding carries the explanation to its hook and its audit line", async () => {
  const t = await setup();
  const r = await t.ask("explain_finding", "audit:sign-ins:2026-11-12", { explanation: "a known blip" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.answer, { recorded: true });
  assert.equal(t.audit[0].fields.explanation, "a known blip");
  assert.equal(t.audit[0].subject, "audit:sign-ins:2026-11-12");
});

test("an explanation missing, empty or over 2,000 characters is a request-shape refusal before assertion work", async () => {
  const t = await setup();
  for (const explanation of [undefined, "", "x".repeat(2001)]) {
    const r = await t.ask("explain_finding", "audit:x:2026-11-12", explanation === undefined ? {} : { explanation });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "bad_request");
  }
  assert.equal(t.c.reads.jwks, 0);
  assert.equal(t.audit.length, 0);
});

test("an act missing a field the contract names for it is refused 400", async () => {
  const t = await setup();
  const r = await t.fire("merge", "acct-1", { survivor: "acct-2" });
  assert.equal(r.status, 400);
  assert.equal(t.audit.length, 0);
});

// ---- acts land once (B4, B-new-2) ----

test("an act and its retry: the confirmed answer is stored, and the retry returns it without running again", async () => {
  const t = await setup();
  const act_id = "act-" + crypto.randomUUID();
  const first = await t.fire("erase", "acct-1", { basis: "owner decision" }, "owner", { act_id });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.answer, { state: "confirmed", detail: "erased" });
  assert.equal(first.body.audit.written, true);
  clock += 5_000;
  const retry = await t.fire("erase", "acct-1", { basis: "owner decision" }, "owner", { act_id });
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.body.answer, { state: "confirmed", detail: "erased" });
  assert.equal(t.calls.length, 1, "the erase ran once");
  assert.equal(t.audit.length, 2, "the retry is a call, and it is written");
  assert.equal(t.audit[0].kind, "operator_act");
  assert.equal(t.audit[0].id, act_id);
});

test("a retry of an outstanding act runs again", async () => {
  const t = await setup();
  const act_id = "act-" + crypto.randomUUID();
  const first = await t.fire("suspend", "acct-1", {}, "owner", { act_id });
  assert.deepEqual(first.body.answer, { state: "outstanding", detail: "no suspension of our own" });
  await t.fire("suspend", "acct-1", {}, "owner", { act_id });
  assert.equal(t.calls.length, 2);
  assert.equal(await t.acts.get(act_id), null);
});

test("two fires of one confirmed merge at once run it once", async () => {
  let runs = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const t = await setup({ hooks: { merge: async () => { runs++; await gate; return { state: "confirmed", detail: "merged" }; } } });
  const act_id = "act-" + crypto.randomUUID();
  const fields = { survivor: "acct-2", basis: "same address" };
  const a = t.fire("merge", "acct-1", fields, "owner", { act_id });
  const b = t.fire("merge", "acct-1", fields, "owner", { act_id });
  await new Promise((r) => setTimeout(r, 20));
  release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(runs, 1);
  assert.deepEqual(ra.body.answer, { state: "confirmed", detail: "merged" });
  assert.deepEqual(rb.body.answer, { state: "confirmed", detail: "merged" });
});

test("two fires of one act_id on two isolates at once run it once; the second answers outstanding (#96)", async () => {
  let runs = 0;
  let release, entered;
  const gate = new Promise((r) => { release = r; });
  const running = new Promise((r) => { entered = r; });
  const t = await setup({ hooks: { erase: async () => { runs++; entered(); await gate; return { state: "confirmed", detail: "erased" }; } } });
  const other = createOps({ fetch: t.c.fetch, now });
  const act_id = "act-" + crypto.randomUUID();
  const fields = { basis: "owner decision" };
  const a = t.fire("erase", "acct-1", fields, "owner", { act_id });
  await running; // the first fire holds the claim and is inside its hook
  const b = await t.fire("erase", "acct-1", fields, "owner", { act_id, via: other });
  release();
  const ra = await a;
  assert.equal(b.status, 200);
  assert.deepEqual(b.body.answer, { state: "outstanding", detail: "the act is running on another call" });
  assert.deepEqual(ra.body.answer, { state: "confirmed", detail: "erased" });
  const retry = await t.fire("erase", "acct-1", fields, "owner", { act_id, via: other });
  assert.deepEqual(retry.body.answer, { state: "confirmed", detail: "erased" });
  assert.equal(runs, 1);
});

test("an act's claim is let go when it answers outstanding, answers badly or throws, so a retry runs again (#96)", async () => {
  for (const answer of [async () => ({ state: "outstanding" }), async () => ({ state: "done" }), async () => { throw new Error("boom"); }]) {
    let runs = 0;
    const t = await setup({ hooks: { suspend: async () => { runs++; return answer(); } } });
    const act_id = "act-" + crypto.randomUUID();
    try { await t.fire("suspend", "acct-1", {}, "owner", { act_id }); } catch {}
    const other = createOps({ fetch: t.c.fetch, now });
    try { await t.fire("suspend", "acct-1", {}, "owner", { act_id, via: other }); } catch {}
    assert.equal(runs, 2);
  }
});

test("a claim left by an isolate that died is taken over once it is fifteen minutes old (#96)", async () => {
  const t = await setup();
  const act_id = "act-" + crypto.randomUUID();
  assert.equal(await t.acts.claim(act_id, "erase", new Date(clock).toISOString(), new Date(clock - 15 * 60_000).toISOString()), true);
  const early = await t.fire("erase", "acct-1", { basis: "own request" }, "owner", { act_id });
  assert.equal(early.body.answer.state, "outstanding");
  assert.equal(t.calls.length, 0);
  clock += 15 * 60_000 + 1000;
  const late = await t.fire("erase", "acct-1", { basis: "own request" }, "owner", { act_id });
  assert.deepEqual(late.body.answer, { state: "confirmed", detail: "erased" });
  assert.equal(t.calls.length, 1);
});

test("the D1 acts store's claim: one holder at a time, released, and a stale claim taken over (#96)", async () => {
  const store = d1ActsStore(await migrated());
  const at = "2026-11-29T12:00:00.000Z";
  const before = "2026-11-29T11:45:00.000Z";
  assert.equal(await store.claim("a1", "erase", at, before), true);
  assert.equal(await store.claim("a1", "erase", at, before), false);
  await store.release("a1");
  assert.equal(await store.claim("a1", "erase", at, before), true);
  assert.equal(await store.claim("a1", "erase", "2026-11-29T12:20:00.000Z", "2026-11-29T12:05:00.000Z"), true, "a claim older than before is taken over");
});

test("a store the app supplies is used through get and putConfirmed alone", async () => {
  const rows = new Map();
  const store = { get: async (id) => rows.get(id) ?? null, putConfirmed: async (id, act, detail, at) => { rows.set(id, { act, state: "confirmed", detail, at }); } };
  const t = await setup({ store });
  const act_id = "act-" + crypto.randomUUID();
  await t.fire("note", "acct-1", { text: "hello" }, "owner", { act_id });
  assert.deepEqual(rows.get(act_id), { act: "note", state: "confirmed", detail: "noted", at: new Date(clock).toISOString() });
});

test("an act hook answer outside the two standings is a product fault and stores nothing", async () => {
  const t = await setup({ hooks: { note: async () => ({ state: "done" }) } });
  const act_id = "act-" + crypto.randomUUID();
  const r = await t.fire("note", "acct-1", { text: "x" }, "owner", { act_id });
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { error: "bad_answer" });
  assert.equal(await t.acts.get(act_id), null);
});

test("an act's body fields and reason reach its hook", async () => {
  const t = await setup();
  await t.fire("note", "acct-1", { text: "hello", reason: "checking" });
  assert.deepEqual(t.calls[0].fields, { text: "hello", reason: "checking" });
  assert.equal(t.calls[0].kind, "act");
  assert.equal(t.audit[0].fields.reason, "checking");
});

// ---- the machinery proof ----

test("a machinery note on a standing test account is admitted and names the machinery actor", async () => {
  const t = await setup();
  const r = await t.fire("note", TEST_PERSON, { text: "machinery" }, "machinery");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(t.audit[0].road, "machinery");
  assert.equal(t.audit[0].actor, "machinery:machinery-acts");
});

test("a machinery fire on a subject outside the test-account placement is refused before any write", async () => {
  const t = await setup();
  const r = await t.fire("note", REAL_LOOKING, { text: "machinery" }, "machinery");
  assert.equal(r.status, 403);
  assert.deepEqual(r.body, { error: "refused", reason: "not a standing test account" });
  assert.equal(t.audit.length, 0);
  assert.equal(t.calls.length, 0);
});

test("a machinery fire with no isTestAccount hook is refused", async () => {
  const t = await setup({ hooks: { isTestAccount: undefined } });
  assert.equal((await t.fire("note", TEST_PERSON, { text: "m" }, "machinery")).status, 403);
  assert.equal(t.audit.length, 0);
});

test("a machinery fire whose scope leaves this product out is refused", async () => {
  const t = await setup();
  const r = await t.fire("note", TEST_PERSON, { text: "m" }, "machinery", { scope: ["fundingspark"] });
  assert.equal(r.status, 403);
  assert.equal(t.audit.length, 0);
});

test("a machinery fire with no scope claim, or another machinery actor, is not a machinery proof", async () => {
  const t = await setup();
  assert.equal((await t.fire("note", TEST_PERSON, { text: "m" }, "machinery", { scope: undefined })).status, 401);
  assert.equal((await t.fire("note", TEST_PERSON, { text: "m" }, "machinery", { sub: "machinery:account-erase" })).status, 401);
  assert.equal(t.audit.length, 0);
});

// ---- the D1 store ----

test("the D1 acts store keeps one row per act_id in ops_acts, the first confirmation standing", async () => {
  const db = await migrated();
  const store = d1ActsStore(db);
  assert.equal(await store.get("a1"), null);
  await store.putConfirmed("a1", "erase", "erased", "2026-11-29T12:00:00.000Z");
  await store.putConfirmed("a1", "erase", "erased again", "2026-11-29T12:01:00.000Z");
  assert.deepEqual(await store.get("a1"), { act: "erase", state: "confirmed", detail: "erased", at: "2026-11-29T12:00:00.000Z" });
  await store.putConfirmed("a2", "note", undefined, "2026-11-29T12:00:00.000Z");
  assert.deepEqual(await store.get("a2"), { act: "note", state: "confirmed", detail: undefined, at: "2026-11-29T12:00:00.000Z" });
});

test("a non-POST call is refused 405", async () => {
  const t = await setup();
  const res = await t.ops.handle(new Request("https://grabaspot.test/operator/door"), ENV, t.hooks);
  assert.equal(res.status, 405);
});

// app-kit #165: a read grant (the centre's `ops_scope` claim is "read") opens
// Ops and reads, but every act and the one writing question (explain_finding)
// is refused 403 on the server, before the audit line and before any hook.
// No `ops_scope` is the act grant of old; any other word fails closed to read.
test("a read grant reads every question and is refused every act and filing, with nothing written or run (app-kit #165)", async () => {
  const t = await setup();
  const read = { ops_scope: "read" };
  assert.equal((await t.ask("standing", "acct-1", {}, "owner", read)).status, 200);
  const written = t.audit.length, ran = t.calls.length;
  for (const [name, extra] of [["note", { text: "x" }], ["erase", { basis: "own request" }], ["suspend", {}], ["merge", { survivor: "s", basis: "same address" }], ["org_restore_role", { org: "o", role: "r" }], ["listing_takedown", {}]]) {
    const r = await t.fire(name, "acct-1", extra, "owner", read);
    assert.equal(r.status, 403, name);
    assert.deepEqual(r.body, { error: "refused", reason: "read-only grant" }, name);
  }
  const filing = await t.ask("explain_finding", "acct-1", { explanation: "why" }, "owner", read);
  assert.equal(filing.status, 403);
  assert.deepEqual(filing.body, { error: "refused", reason: "read-only grant" });
  assert.equal(t.audit.length, written);
  assert.equal(t.calls.length, ran);
});

test("an act grant, or none named, is unchanged; an unknown scope word fails closed to read (app-kit #165)", async () => {
  for (const claim of [{}, { ops_scope: "act" }]) {
    const t = await setup();
    assert.equal((await t.fire("note", "acct-1", { text: "x" }, "owner", claim)).status, 200, JSON.stringify(claim));
    assert.equal((await t.ask("explain_finding", "acct-1", { explanation: "why" }, "owner", claim)).status, 200);
  }
  for (const ops_scope of ["READ", "write", "", null, 1, ["act"]]) {
    const t = await setup();
    const r = await t.fire("note", "acct-1", { text: "x" }, "owner", { ops_scope });
    assert.equal(r.status, 403, JSON.stringify(ops_scope));
    assert.equal(t.audit.length, 0);
  }
});

test("a read grant with no ops cover for this product still gets the 401, not the read-only word (app-kit #165)", async () => {
  const t = await setup();
  const r = await t.fire("note", "acct-1", { text: "x" }, "owner", { ops_scope: "read", ops: ["fundingspark"] });
  assert.deepEqual(r.body, { error: "refused", reason: "ops" });
});
