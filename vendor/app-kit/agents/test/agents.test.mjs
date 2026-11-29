// The agents kit's own suite (Spec 2, "agents/"): the kit wired to the
// sign-in kit and the fake MemberSpark, run with node --test. No
// network, no real MemberSpark, no secrets; every person is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../../signin-memberspark/memberspark.js";
import { fakeMemberSpark } from "../../signin-memberspark/fake.js";
import { createAgents, directionsLimitGaps, assertDirectionsStateLimits } from "../agents.js";

const PRODUCT = "https://product.example.test";

// A rig with a clock the test moves and a count of the kit's calls to
// the centre's key check, so a test sees whether a key went home.
async function rig({ down = false } = {}) {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: PRODUCT + "/auth/callback" });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const discovery = await (await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"))).json();
  const state = { clock: 1_800_000_000_000, checks: 0, bodies: [], auth: [], down };
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: PRODUCT + "/auth/callback",
    issuer: discovery.issuer,
    now: () => state.clock,
    fetch: async (url, opts) => {
      if (String(url).includes("/ai-keys/check")) {
        state.checks += 1;
        state.bodies.push(JSON.parse(opts.body));
        state.auth.push(new Headers(opts.headers).get("authorization"));
        if (state.down) throw new TypeError("fetch failed");
      }
      return fake.fetch(new Request(url, opts));
    },
  });
  return { fake, kit, agents: createAgents(kit), state };
}

const req = (key, ip = "203.0.113.7") => new Request(PRODUCT + "/api/things", {
  headers: { authorization: "Bearer " + key, "cf-connecting-ip": ip },
});

async function refusal(res, status) {
  assert.ok(res instanceof Response, "a refusal is a Response");
  assert.equal(res.status, status);
  return res.json();
}

test("aiKey: a good key answers { sub, keyId, keyName, access }", async () => {
  const { fake, agents } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
  const who = await agents.aiKey(req(key), { access: "write" });
  assert.deepEqual(Object.keys(who).sort(), ["access", "keyId", "keyName", "sub"]);
  assert.equal(who.sub, "person-1");
  assert.equal(who.access, "write");
});

test("aiKey: an unmarked route counts as write", async () => {
  const { fake, agents } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "read" });
  assert.deepEqual(await refusal(await agents.aiKey(req(key)), 401), { error: "invalid", reason: "invalid" });
  assert.equal((await agents.aiKey(req(key), { access: "read" })).access, "read");
});

test("aiKey: 401, 429 and 503 are three answers an agent can tell apart", async () => {
  const { fake, agents, state } = await rig();
  // 401: a key the centre does not know.
  const bad = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
  fake.aiKeys.get(bad).valid = false;
  const r401 = await agents.aiKey(req(bad), { access: "read" });
  assert.deepEqual(await refusal(r401, 401), { error: "invalid", reason: "invalid" });
  assert.equal(r401.headers.get("retry-after"), null);
  // 429: twenty unknown keys from one source inside a minute.
  for (let i = 0; i < 19; i++) {
    const k = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
    fake.aiKeys.get(k).valid = false;
    await refusal(await agents.aiKey(req(k), { access: "read" }), 401);
  }
  const good = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
  const r429 = await agents.aiKey(req(good), { access: "read" });
  assert.deepEqual(await refusal(r429, 429), { error: "rate_limited", reason: "rate_limited" });
  assert.equal(r429.headers.get("retry-after"), "60");
  // Another source is not held back by the first one's count.
  assert.equal((await agents.aiKey(req(good, "198.51.100.9"), { access: "read" })).sub, "person-1");
  // The count is a minute wide.
  state.clock += 61 * 1000;
  assert.equal((await agents.aiKey(req(good), { access: "read" })).sub, "person-1");
  // 503: the centre could not be checked.
  const fresh = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
  state.down = true;
  const r503 = await agents.aiKey(req(fresh), { access: "read" });
  assert.deepEqual(await refusal(r503, 503), { error: "unavailable", reason: "unavailable" });
  assert.equal(r503.headers.get("retry-after"), "60");
});

test("aiKey: a write answer is held 60 seconds", async () => {
  const { fake, agents, state } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
  await agents.aiKey(req(key), { access: "write" });
  fake.aiKeys.get(key).valid = false; // revoked at the centre
  state.clock += 59 * 1000;
  assert.equal((await agents.aiKey(req(key), { access: "write" })).sub, "person-1", "held inside 60 s");
  assert.equal(state.checks, 1);
  state.clock += 2 * 1000;
  await refusal(await agents.aiKey(req(key), { access: "write" }), 401);
  assert.equal(state.checks, 2, "asked again after 60 s");
});

test("aiKey: a read answer is held 5 minutes", async () => {
  const { fake, agents, state } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "read" });
  await agents.aiKey(req(key), { access: "read" });
  fake.aiKeys.get(key).valid = false;
  state.clock += 299 * 1000;
  assert.equal((await agents.aiKey(req(key), { access: "read" })).sub, "person-1", "held inside 5 minutes");
  assert.equal(state.checks, 1);
  state.clock += 2 * 1000;
  await refusal(await agents.aiKey(req(key), { access: "read" }), 401);
  assert.equal(state.checks, 2, "asked again after 5 minutes");
});

test("aiKey: a refusal is held 60 seconds", async () => {
  const { fake, agents, state } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "read" });
  fake.aiKeys.get(key).valid = false;
  await refusal(await agents.aiKey(req(key), { access: "read" }), 401);
  fake.aiKeys.get(key).valid = true; // restored at the centre
  state.clock += 59 * 1000;
  await refusal(await agents.aiKey(req(key), { access: "read" }), 401);
  assert.equal(state.checks, 1);
  state.clock += 2 * 1000;
  assert.equal((await agents.aiKey(req(key), { access: "read" })).sub, "person-1");
  assert.equal(state.checks, 2);
});

test("aiKey: a key from another home goes to the check, and the centre decides", async () => {
  const { fake, agents, state } = await rig();
  const covering = await fake.mintAiKey({ clientId: "otherproduct", sub: "person-1", access: "read", covers: ["otherproduct", "testproduct"] });
  assert.equal((await agents.aiKey(req(covering), { access: "read" })).sub, "person-1");
  const notCovering = await fake.mintAiKey({ clientId: "otherproduct", sub: "person-1", access: "read" });
  await refusal(await agents.aiKey(req(notCovering), { access: "read" }), 401);
  assert.equal(state.checks, 2, "each foreign key went home");
});

test("aiKey: each kit holds its own memory (per isolate)", async () => {
  const { fake, kit, state } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "read" });
  await createAgents(kit).aiKey(req(key), { access: "read" });
  await createAgents(kit).aiKey(req(key), { access: "read" });
  assert.equal(state.checks, 2);
});

test("the sign-in kit's aiKey and directions are the agents kit's, kept until v2.0.0", async () => {
  const { fake, kit, state } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "read" });
  assert.equal((await kit.aiKey(req(key), { access: "read" })).sub, "person-1");
  const text = await kit.directions([], "b1").text();
  assert.match(text, /per isolate/);
  assert.equal(state.checks, 1);
});

test("adminKeyCheck posts the Ops question with the product's own credential", async () => {
  const { fake, agents, state } = await rig();
  const key = await fake.mintAiKey({ clientId: "memberspark", sub: "person-1", access: "write", covers: ["memberspark", "testproduct"], admin: true });
  const answer = await agents.adminKeyCheck(key);
  assert.deepEqual(answer, { admin: true, sub: "person-1", keyId: fake.aiKeys.get(key).key_id, keyName: "Fake key" });
  assert.deepEqual(state.bodies.at(-1), { key, question: "admin" });
  assert.equal(state.auth.at(-1), "Basic " + btoa("testproduct:test-secret"));
});

test("adminKeyCheck answers { admin: false } for a key without admin standing, and asks each time", async () => {
  const { fake, agents, state } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
  assert.deepEqual(await agents.adminKeyCheck(key), { admin: false });
  assert.deepEqual(await agents.adminKeyCheck(key), { admin: false });
  assert.equal(state.checks, 2, "judged live at every ask, never held");
  assert.deepEqual(await agents.adminKeyCheck("msk_not_a_key"), { admin: false });
});

test("adminKeyCheck throws a 503 when MemberSpark cannot be checked, never a no", async () => {
  const { fake, agents, state } = await rig();
  const key = await fake.mintAiKey({ clientId: "testproduct", sub: "person-1", access: "write" });
  state.down = true;
  await assert.rejects(agents.adminKeyCheck(key), (err) => err.status === 503 && err.retryAfter === 60);
});

test("directions: unchanged apart from the per-isolate line, in numbers", async () => {
  const { agents } = await rig();
  const res = agents.directions(["Routes: GET /api/things (read)."], "2026-11-29 build 3");
  assert.match(res.headers.get("content-type"), /text\/plain/);
  const text = await res.text();
  assert.equal(text.split("\n")[0], "Build: 2026-11-29 build 3");
  assert.match(text, /Routes: GET \/api\/things \(read\)\./);
  for (const s of ["401", "503 (with Retry-After)", "429 (with Retry-After)", "No public access."]) assert.ok(text.includes(s), s);
  const isolate = text.split("\n").find((l) => /per isolate/.test(l));
  assert.ok(isolate, "a line says the memory is per isolate");
  for (const n of ["20", "60 seconds", "300 seconds"]) assert.ok(isolate.includes(n), `the isolate line names ${n}`);
});

test("R7 helper: names each limit the product's lines do not state", () => {
  const lines = ["Each person may post 30 notes a day.", "A note longer than 2000 characters answers 413."];
  const limits = [
    { name: "notes a day", says: ["30", "a day"] },
    { name: "note length", says: ["2000 characters", "413"] },
    { name: "uploads", says: ["5 MB"] },
  ];
  assert.deepEqual(directionsLimitGaps(lines, limits), ["uploads"]);
  assert.throws(() => assertDirectionsStateLimits(lines, limits), /uploads/);
  assert.doesNotThrow(() => assertDirectionsStateLimits(lines, limits.slice(0, 2)));
  // One line must state the whole limit: halves on two lines do not count.
  assert.deepEqual(directionsLimitGaps(["30 of them.", "Once a day."], [{ name: "split", says: ["30", "a day"] }]), ["split"]);
  // The page itself, as directions() serves it, is read the same way.
  assert.deepEqual(directionsLimitGaps("Build: x\n\nEach person may post 30 notes a day.", limits.slice(0, 1)), []);
});

test("R7 helper: a limit must be stated in numbers", () => {
  assert.throws(() => directionsLimitGaps(["Be gentle."], [{ name: "vague", says: ["gentle"] }]), /in numbers/);
  assert.throws(() => directionsLimitGaps([], [{ name: "empty", says: [] }]), /in numbers/);
});
