// app-kit ops/ (Spec 2, "ops/: the operator door, in full"; app-kit #89),
// against MemberSpark docs/spec/operator-doors.md. Every assertion here is
// really signed with a P-256 key minted per run and judged against a
// served JWKS; nothing skips the signature. Invented people only.
import test from "node:test";
import assert from "node:assert/strict";
import { createOps, ADMISSION, d1ActsStore } from "../ops.js";
import { OPS_MIGRATIONS } from "./migrations.mjs";
import { d1 } from "../../signin-shared/test/d1-stand-in.mjs";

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
  if (shape === "owner") return { ...base, sub: "admin-1", sid: "sess-1", ...extra };
  if (shape === "system") return { ...base, sub: "system", sid: null, ...extra };
  if (shape === "machinery") return { ...base, sub: "machinery:machinery-acts", scope: [PRODUCT], ...extra };
  throw new Error(shape);
}

async function setup({ hooks: more = {}, store } = {}) {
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
  const door = async ({ body, claims, sign = true, key = DOOR_KEY, raw }) => {
    const assertion = sign ? await c.key.sign(claims) : body.assertion;
    const payload = raw ?? JSON.stringify({ ...body, ...(sign ? { assertion } : {}) });
    const req = new Request("https://grabaspot.test/operator/door", {
      method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: payload,
    });
    const res = await ops.handle(req, ENV, hooks);
    return { status: res.status, body: await res.json() };
  };
  const ask = (question, subject, extra = {}, shape, claimExtra = {}) => {
    const lookup_id = crypto.randomUUID();
    return door({ body: { lookup_id, question, subject, ...extra }, claims: claimsFor({ shape, q: question, jti: lookup_id, subject, ...claimExtra }) });
  };
  const fire = (act, subject, extra = {}, shape, { act_id = crypto.randomUUID(), ...claimExtra } = {}) =>
    door({ body: { act_id, act, subject, ...extra }, claims: claimsFor({ shape, q: "act:" + act, jti: act_id, subject, ...claimExtra }) });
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
    owner: ["standing", "entries", "public", "orgs", "order", "order_queue", "listing", "orders_by_address", "listings_by_address", "listings_by_org", "listings_by_title", "explain_finding"],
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
        const r = kind === "acts" ? await t.fire(name, TEST_PERSON, FIELDS[name], shape) : await t.ask(name, "subj-1", FIELDS[name], shape);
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

test("a failed audit write refuses the question and runs no hook", async () => {
  const t = await setup({ hooks: { writeAuditLine: async () => { throw new Error("disk"); } } });
  const r = await t.ask("standing", "acct-1");
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { error: "refused", reason: "audit not written" });
  assert.equal(t.calls.length, 0);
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
  assert.equal(t.calls.length, 0);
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
