// #1761: Spec 9 step 5 — the kit's completeness proof. Every
// membership call the kit carries is made here against the real
// centre (service/src/index.js on an in-memory store holding every
// migration), not the fake: a GallerySpark-shaped walk (an
// organization, read_members) and a GrabASpot-shaped walk (a
// person's group, check only) each create, invite, accept, add,
// check, lapse, remove, hear the notice, end a use and delete. The
// centre's queued events are delivered, signed, to the kit's own
// events() — so a held check is dropped by the real notice. The
// people are invented; the service's own node_modules stand (the
// gate runs the in-process suite, which needs them, first).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createMemberSparkKit } from "../../signin-memberspark/memberspark.js";
import { createMembership } from "../membership.js";

// The app's shape (Spec 2): the sign-in kit, with membership/ built on it.
const withMembership = (kit) => ({ ...kit, ...createMembership(kit) });

const SERVICE = new URL("../../service/", import.meta.url);
const jose = await import(pathToFileURL(createRequire(new URL("package.json", SERVICE)).resolve("jose")).href);
const { default: worker, sha256hex } = await import(new URL("src/index.js", SERVICE).href);

// A signing value minted per run: no fixed value stands in the file.
const mint = () => crypto.randomUUID() + crypto.randomUUID();
const ORIGIN = "http://localhost:8787";
const PEOPLE = ["olive", "mia", "adam", "nell", "pia", "ivy", "gus", "hal", "kim", "lou", "otto"];
const FIVE = ["Admin", "Call manager", "Comms manager", "Finance manager", "Member manager"];

async function centre() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  const stmt = (sql) => {
    const st = sqlite.prepare(sql);
    const bound = (args) => ({
      async first() { return st.get(...args) ?? null; },
      async all() { return { results: st.all(...args) }; },
      async raw() { return st.all(...args).map((row) => Object.values(row)); },
      async run() { const r = st.run(...args); return { meta: { changes: r.changes } }; },
    });
    return { bind: (...args) => bound(args), ...bound([]) };
  };
  const db = {
    prepare: (sql) => stmt(sql),
    async batch(list) {
      sqlite.exec("BEGIN");
      try { const out = []; for (const s of list) out.push(await s.run()); sqlite.exec("COMMIT"); return out; }
      catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    },
    async exec(sql) { sqlite.exec(sql); },
  };
  const migrations = new URL("migrations/", SERVICE);
  for (const name of readdirSync(migrations).filter((n) => n.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), "utf8"));
  }
  const { privateKey } = await jose.generateKeyPair("ES256", { extractable: true });
  const jwk = await jose.exportJWK(privateKey);
  jwk.kid = "test-1761"; jwk.alg = "ES256"; jwk.use = "sig";
  const signKey = await jose.importJWK(jwk, "ES256");
  const queued = [];
  // Every mail the centre sends (#1780), and the sends it hands to waitUntil.
  const mailed = [];
  const pending = [];
  const env = {
    DB: db,
    ENVIRONMENT: "staging",
    BETTER_AUTH_SECRET: mint(),
    MAIL_APP_KEY: mint(),
    MAIL_SERVICE: { fetch: async (url, init) => { mailed.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); } },
    OIDC_SIGNING_KEY: JSON.stringify(jwk),
    EVENT_ISSUER: ORIGIN,
    EVENTS: { send: async (m) => { queued.push(m); } },
  };
  const CTX = { waitUntil: (p) => { pending.push(p); } };
  const settled = async () => { await Promise.all(pending.splice(0)); return mailed.length; };
  const PAST = "2026-01-01T00:00:00.000Z";
  const T = Date.parse(PAST);
  for (const p of PEOPLE) {
    sqlite.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, add_policy, terms_seen, status) VALUES (?, ?, ?, 1, ?, ?, 'invite', 'x', 'active')")
      .run("sub-" + p, "Test " + p, p + "@example.test", T, T);
  }
  const ERASE = "msmc_TESTCREDENTIAL1761_ACCOUNTERASE";
  sqlite.prepare("INSERT INTO machinery_credentials (name, credential_hash, created_at) VALUES ('account-erase', ?, ?)").run(await sha256hex(ERASE), PAST);
  // Erasure, as the centre's machinery runs it.
  const erase = async (sub) => (await worker.fetch(new Request(ORIGIN + "/api/v1/admin/erase-account", {
    method: "POST", headers: { authorization: "Bearer " + ERASE, "content-type": "application/json" },
    body: JSON.stringify({ account_id: sub, reason: "test" }),
  }), env, CTX)).status;
  const kits = {};
  const heard = {};
  for (const pid of ["gallery", "grabaspot"]) {
    const secret = pid + "-test-pw-1761";
    sqlite.prepare("INSERT INTO products (id, name, status, created_at, secret_hash, events_uri) VALUES (?, ?, 'active', ?, ?, ?)")
      .run(pid, "Test " + pid, PAST, await sha256hex(secret), "https://" + pid + ".example.test/events");
    for (const p of PEOPLE) {
      sqlite.prepare("INSERT INTO product_grants (id, account_id, product_id, sees, granted_at) VALUES (?, ?, ?, '[\"own_details\"]', ?)")
        .run("grant-" + pid + "-" + p, "sub-" + p, pid, PAST);
    }
    kits[pid] = withMembership(createMemberSparkKit({
      clientId: pid,
      clientSecret: secret,
      redirectUri: "https://" + pid + ".example.test/auth/callback",
      issuer: ORIGIN,
      fetch: (url, opts = {}) => worker.fetch(new Request(url, opts), env, CTX),
    }));
    heard[pid] = [];
  }
  // A person's fresh ID token, minted for the product they act in.
  const t = async (pid, who) => {
    const now = Math.floor(Date.now() / 1000);
    return new jose.SignJWT({ auth_time: now - 30 })
      .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
      .setIssuer(ORIGIN).setAudience(pid).setSubject("sub-" + who)
      .setIssuedAt(now).setExpirationTime(now + 300)
      .sign(signKey);
  };
  // The queue's consumer, run as the centre runs it: each message
  // signed and POSTed to the product's events address — here, the
  // product's kit.
  const record = (pid) => Object.fromEntries(
    ["membership.changed", "group.standing_changed", "group.deleted", "use.ended"].map((k) => [k, async (e) => { heard[pid].push({ kind: k, ...e }); }]));
  async function deliver() {
    const batch = queued.splice(0);
    const real = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const pid = new URL(url).hostname.split(".")[0];
      return kits[pid].events(new Request(url, opts), record(pid));
    };
    try {
      await worker.queue({ queue: "memberspark-events", messages: batch.map((body) => ({ body, ack() {}, retry() {} })) }, env, CTX);
    } finally { globalThis.fetch = real; }
  }
  const heardOf = (pid, kind) => heard[pid].filter((e) => e.kind === kind);
  return { kits, t, deliver, heardOf, sqlite, erase, mailed, settled };
}

const refusedWith = (word) => (e) => e && e.code === word;

test("a GallerySpark-shaped walk: an organization, read_members, against the real centre", async () => {
  const { kits, t, deliver, heardOf, erase, settled, sqlite } = await centre();
  const gallery = kits.gallery, grab = kits.grabaspot;

  // Rule 5's registry: GallerySpark registers its five.
  assert.deepEqual((await gallery.roleNames.register(FIVE)).names, FIVE);
  assert.deepEqual((await gallery.roleNames.list()).names, FIVE);

  // create, and the organization's own calls
  const org = await gallery.orgs.create("Test Gallery", { termsVersion: "t1", grant: "read_members" }, await t("gallery", "olive"));
  assert.match(org.id, /^org_/);
  assert.equal((await gallery.orgs.get(org.id)).name, "Test Gallery");
  assert.equal((await gallery.orgs.update(org.id, { province: "ON", grace_days: 0 }, await t("gallery", "olive"))).province, "ON");
  assert.ok((await gallery.orgs.mine("sub-olive")).organizations.some((o) => o.id === org.id));

  // invite, accept, decline, withdraw
  // GallerySpark mails its own invitations (#1780): the centre records
  // them, answers their ids and sends nothing.
  const sent = (await gallery.invitations.send(org.id, ["mia@example.test", "adam@example.test", "nell@example.test", "pia@example.test"], await t("gallery", "olive"), { mail: false })).invitations;
  assert.equal(sent.length, 4);
  assert.ok(sent.every((i) => /^inv_/.test(i.id)));
  assert.equal(await settled(), 0, "no mail left the centre");
  await assert.rejects(gallery.invitations.send(org.id, ["otto@example.test"], await t("gallery", "olive"), { mail: "no" }), (e) => e.code === "bad_request");
  const inv = Object.fromEntries(sent.map((i) => [i.email.split("@")[0], i.id]));
  const states = (page) => page.map((x) => x.state).sort();
  // #1781: the open invitations, to a read_members product.
  const open = await gallery.invitations.list(org.id);
  assert.deepEqual(open.invitations.map((i) => i.id).sort(), sent.map((i) => i.id).sort());
  assert.deepEqual(states(open.invitations), ["sent", "sent", "sent", "sent"]);
  assert.equal(open.invitations[0].organization_id, org.id);
  assert.equal(open.next_cursor, null);
  await assert.rejects(gallery.invitations.list(org.id, { state: "golden" }), refusedWith("bad_request"));
  await assert.rejects(grab.invitations.list(org.id), refusedWith("not_connected"));
  assert.equal((await gallery.invitations.accept(inv.mia, await t("gallery", "mia"))).state, "accepted");
  assert.equal((await gallery.invitations.accept(inv.adam, await t("gallery", "adam"))).state, "accepted");
  assert.equal((await gallery.invitations.decline(inv.nell, await t("gallery", "nell"))).state, "declined");
  assert.equal((await gallery.invitations.withdraw(inv.pia, await t("gallery", "olive"))).state, "withdrawn");
  await assert.rejects(gallery.invitations.accept(inv.pia, await t("gallery", "pia")), refusedWith("already_decided"));
  assert.deepEqual((await gallery.invitations.list(org.id, { state: "sent" })).invitations, [], "none open after withdraw");
  assert.deepEqual(states((await gallery.invitations.list(org.id)).invitations), ["accepted", "accepted", "declined", "withdrawn"]);
  assert.deepEqual((await gallery.invitations.list(org.id, { state: "withdrawn" })).invitations.map((i) => i.id), [inv.pia]);

  // join requests: approve, refuse, withdraw
  const askIvy = await gallery.joinRequests.ask(org.id, await t("gallery", "ivy"));
  const askGus = await gallery.joinRequests.ask(org.id, await t("gallery", "gus"));
  const askHal = await gallery.joinRequests.ask(org.id, await t("gallery", "hal"));
  assert.equal(askIvy.state, "asked");
  const asks = (await gallery.joinRequests.list(org.id, { state: "asked" })).join_requests;
  assert.deepEqual(asks.map((r) => r.sub).sort(), ["sub-gus", "sub-hal", "sub-ivy"]);
  await assert.rejects(gallery.joinRequests.list(org.id, { state: "golden" }), refusedWith("bad_request"));
  assert.equal((await gallery.joinRequests.approve(askIvy.id, await t("gallery", "olive"))).state, "approved");
  assert.equal((await gallery.joinRequests.refuse(askGus.id, await t("gallery", "olive"))).state, "refused");
  assert.equal((await gallery.joinRequests.withdraw(askHal.id, await t("gallery", "hal"))).state, "withdrawn");
  assert.deepEqual(states((await gallery.joinRequests.list(org.id)).join_requests), ["approved", "refused", "withdrawn"]);
  assert.deepEqual((await gallery.joinRequests.list(org.id, { state: "asked" })).join_requests, []);

  // members: list, get, standing
  const listed = await gallery.members.list(org.id);
  assert.deepEqual(listed.members.map((m) => m.sub).sort(), ["sub-adam", "sub-ivy", "sub-mia", "sub-olive"]);
  assert.equal((await gallery.members.get(org.id, "sub-mia")).sub, "sub-mia");
  assert.equal(await gallery.members.get(org.id, "sub-nell"), null, "not a member reads null");
  assert.equal((await gallery.members.setStanding(org.id, "sub-mia", "member_manager", await t("gallery", "olive"))).standing, "member_manager");

  // a group: the registered role names are refused (bad_name)
  for (const name of FIVE) {
    await assert.rejects(gallery.groups.create(org.id, name.toUpperCase(), {}, await t("gallery", "mia")), refusedWith("bad_name"), name);
  }
  const group = await gallery.groups.create(org.id, "Hanging crew", { leaveSetting: "remove" }, await t("gallery", "mia"));
  await assert.rejects(gallery.groups.rename(group.id, "finance manager", await t("gallery", "mia")), refusedWith("bad_name"));
  assert.equal((await gallery.groups.rename(group.id, "Hanging team", await t("gallery", "mia"))).name, "Hanging team");

  // a second product connects check only and holds a use
  assert.equal((await grab.orgs.connect(org.id, "check_only", await t("grabaspot", "olive"))).grant, "check_only");
  // Rule 4: a check-only product reads the lists only for a person who may write the organization.
  await assert.rejects(grab.invitations.list(org.id), refusedWith("not_allowed"));
  await assert.rejects(grab.joinRequests.list(org.id, {}, await t("grabaspot", "nell")), refusedWith("not_allowed"));
  assert.equal((await grab.invitations.list(org.id, {}, await t("grabaspot", "olive"))).invitations.length, 4);
  assert.equal((await grab.joinRequests.list(org.id, {}, await t("grabaspot", "olive"))).join_requests.length, 3);
  assert.equal((await grab.groups.registerUse(group.id, await t("grabaspot", "olive"))).use, "open");

  // add and check
  await gallery.groups.addPerson(group.id, "sub-adam", await t("gallery", "mia"));
  await gallery.groups.addPerson(group.id, "sub-ivy", await t("gallery", "mia"));
  assert.equal(await grab.groups.check(group.id, "sub-adam"), "in");
  assert.equal(await grab.groups.check(group.id, "sub-ivy"), "in");

  // lapse: paid through a past date, in a group set to remove; the
  // real notice drops the other product's held check
  await deliver();
  assert.equal((await gallery.members.setPaidThrough(org.id, "sub-adam", "2020-01-31")).state, "lapsed");
  await deliver();
  assert.ok(heardOf("gallery", "membership.changed").some((e) => e.sub === "sub-adam" && e.change === "state"), "the read_members product hears the lapse");
  assert.ok(heardOf("grabaspot", "group.standing_changed").some((e) => e.group_id === group.id && e.sub === "sub-adam"), "the use holder hears the group notice");
  assert.equal(await grab.groups.check(group.id, "sub-adam"), "not_in", "the held answer was dropped by the notice");

  // remove, and the notice
  assert.equal((await gallery.members.remove(org.id, "sub-ivy", await t("gallery", "olive"))).ended_reason, "removed");
  await deliver();
  assert.ok(heardOf("grabaspot", "group.standing_changed").some((e) => e.sub === "sub-ivy"));
  assert.equal(await grab.groups.check(group.id, "sub-ivy"), "not_in");
  assert.ok((await gallery.changes()).changes.some((c) => c.kind === "membership.changed" && c.sub === "sub-ivy"), "the feed carries it");

  // a member leaves
  assert.equal((await gallery.members.leave(org.id, await t("gallery", "adam"))).ended_reason, "left");

  // end a use, then delete
  assert.equal((await grab.groups.endUse(group.id)).use, "ended");
  await grab.groups.registerUse(group.id, await t("grabaspot", "olive"));
  assert.equal((await gallery.groups.delete(group.id, await t("gallery", "olive"))).deleted, true);
  await deliver();
  assert.ok(heardOf("grabaspot", "group.deleted").some((e) => e.group_id === group.id));
  assert.ok((await grab.changes()).changes.some((c) => c.kind === "group.deleted" && c.group_id === group.id));
  assert.equal((await grab.orgs.disconnect(org.id)).disconnected, true);
  await assert.rejects(grab.orgs.get(org.id), refusedWith("not_connected"));

  // The Spec 2 calls the kit already carried answer from the same roads.
  assert.equal((await gallery.members.organization(org.id)).id, org.id);
  assert.ok((await gallery.members.members(org.id)).members.length >= 1);
  assert.equal((await gallery.members.member(org.id, "sub-olive")).sub, "sub-olive");
  assert.ok((await gallery.members.organizations("sub-olive")).organizations.length >= 1);
  assert.equal((await gallery.members.setPaidUpUntil(org.id, "sub-mia", "2099-01-31")).sub, "sub-mia");
  const second = await gallery.members.createOrganization("Second Gallery", "t1", await t("gallery", "olive"));
  assert.equal((await gallery.members.invite(second.id, ["otto@example.test"], await t("gallery", "olive"))).invitations.length, 1);
  // Paginated 200 (#1781).
  const many = Array.from({ length: 200 }, (_, i) => "many-" + i + "@example.test");
  await gallery.invitations.send(second.id, many, await t("gallery", "olive"), { mail: false });
  await gallery.invitations.send(second.id, ["one-more@example.test"], await t("gallery", "olive"), { mail: false });
  const page1 = await gallery.invitations.list(second.id, {}, await t("gallery", "olive"));
  assert.equal(page1.invitations.length, 200);
  assert.ok(page1.next_cursor);
  const page2 = await gallery.invitations.list(second.id, { cursor: page1.next_cursor }, await t("gallery", "olive"));
  assert.equal(page2.invitations.length, 2);
  assert.equal(page2.next_cursor, null);
  assert.equal(new Set([...page1.invitations, ...page2.invitations].map((i) => i.id)).size, 202);
  // A sent invitation past its expiry reads, and filters, as expired.
  sqlite.prepare("UPDATE membership_invitations SET expires_at = '2026-01-02T00:00:00.000Z' WHERE id = ?").run(page2.invitations[1].id);
  const expired = await gallery.invitations.list(second.id, { state: "expired" }, await t("gallery", "olive"));
  assert.deepEqual(expired.invitations.map((i) => [i.id, i.state]), [[page2.invitations[1].id, "expired"]]);
  assert.equal((await gallery.invitations.list(second.id, { state: "sent" }, await t("gallery", "olive"))).invitations.length, 200);
  assert.equal((await gallery.members.joinRequest(second.id, await t("gallery", "lou"))).state, "asked");
  assert.equal((await gallery.members.account("sub-olive")).sub, "sub-olive");
  // A member erased: the product that missed account.deleted catches up.
  assert.equal(await erase("sub-mia"), 200);
  const gone = (await gallery.members.deletedAccounts()).accounts;
  assert.deepEqual(gone.map((a) => a.sub), ["sub-mia"]);
  assert.ok(Date.parse(gone[0].deleted_at) > 0);
  assert.deepEqual((await gallery.members.deletedAccounts(gone[0].deleted_at)).accounts, []);
});

test("a GrabASpot-shaped walk: a person's group, check only, against the real centre", async () => {
  const { kits, t, deliver, heardOf, mailed, settled } = await centre();
  const grab = kits.grabaspot;
  const as = (who) => t("grabaspot", who);

  // create, register a use, a manager
  const group = await grab.groups.create(null, "Tuesday Pickup", { timeZone: "America/Vancouver" }, await as("gus"));
  assert.equal(group.owner_kind, "person");
  assert.equal((await grab.groups.registerUse(group.id, await as("gus"))).use, "open");
  assert.equal((await grab.groups.get(group.id)).name, "Tuesday Pickup");
  assert.equal((await grab.groups.addManager(group.id, "sub-hal", await as("gus"))).manager, true);

  // invite and accept
  const [inv] = (await grab.invitations.send(group.id, ["kim@example.test"], await as("hal"))).invitations;
  // A group's list, to a person who may change its people (#1781).
  const gl = await grab.invitations.list(group.id, {}, await as("hal"));
  assert.deepEqual(gl.invitations.map((i) => [i.id, i.group_id, i.state]), [[inv.id, group.id, "sent"]]);
  await assert.rejects(grab.invitations.list(group.id), refusedWith("not_allowed"));
  await assert.rejects(grab.invitations.list(group.id, {}, await as("kim")), refusedWith("not_allowed"));
  // The default stays: the centre mails the invitee.
  assert.equal(await settled(), 1, "the centre mailed the one invitation");
  assert.deepEqual([mailed[0].to].flat(), ["kim@example.test"]);
  assert.equal((await grab.invitations.accept(inv.id, await as("kim"))).state, "accepted");
  assert.equal(await grab.groups.check(group.id, "sub-kim"), "in");

  // the join link, approval, asks
  const link = await grab.groups.joinLink(group.id, await as("gus"));
  assert.equal((await grab.groups.join(link.token, await as("lou"))).state, "active");
  assert.equal((await grab.groups.setJoinApproval(group.id, true, await as("gus"))).join_approval, true);
  const piaAsk = await grab.groups.join(link.token, await as("pia"));
  assert.equal(piaAsk.state, "asked");
  assert.equal((await grab.joinRequests.approve(piaAsk.id, await as("gus"))).state, "approved");
  const ottoAsk = await grab.groups.askToJoin(group.id, await as("otto"));
  assert.equal((await grab.joinRequests.refuse(ottoAsk.id, await as("hal"))).state, "refused");
  const gj = (await grab.joinRequests.list(group.id, {}, await as("gus"))).join_requests;
  assert.deepEqual(gj.map((r) => [r.sub, r.state]).sort(), [["sub-otto", "refused"], ["sub-pia", "approved"]]);
  assert.equal(gj[0].group_id, group.id);
  const rotated = await grab.groups.rotateJoinLink(group.id, await as("gus"));
  assert.notEqual(rotated.token, link.token);
  assert.equal((await grab.groups.join(link.token, await as("ivy"))).state, "old");

  // add with an ends-on date already passed: lapsed, then extended
  await grab.groups.addPerson(group.id, "sub-nell", await as("hal"), { endsOn: "2026-01-10" });
  assert.equal((await grab.groups.personState(group.id, "sub-nell")).state, "lapsed");
  assert.equal(await grab.groups.check(group.id, "sub-nell"), "not_in");
  await grab.groups.setEndsOn(group.id, "sub-nell", "2099-01-01", await as("hal"));
  assert.equal(await grab.groups.check(group.id, "sub-nell"), "in");

  // remove, the notice, and undo
  assert.equal(await grab.groups.check(group.id, "sub-kim"), "in");
  await deliver();
  assert.equal((await grab.groups.removePerson(group.id, "sub-kim", await as("hal"))).state, "ended");
  await deliver();
  assert.ok(heardOf("grabaspot", "group.standing_changed").some((e) => e.group_id === group.id && e.sub === "sub-kim"));
  assert.equal(await grab.groups.check(group.id, "sub-kim"), "not_in");
  await grab.groups.undoRemove(group.id, "sub-kim", await as("hal"));
  assert.equal(await grab.groups.check(group.id, "sub-kim"), "in");

  // reads
  const people = (await grab.groups.people(group.id, await as("gus"))).people.map((p) => p.sub).sort();
  for (const sub of ["sub-kim", "sub-lou", "sub-nell", "sub-pia"]) assert.ok(people.includes(sub), sub);
  assert.ok((await grab.groups.memberOf("sub-kim")).groups.some((g) => g.id === group.id));
  assert.ok((await grab.groups.manages("sub-hal")).groups.some((g) => g.id === group.id));

  // leave, owners
  await grab.groups.leave(group.id, await as("lou"));
  assert.equal(await grab.groups.check(group.id, "sub-lou"), "not_in");
  assert.equal((await grab.groups.addOwner(group.id, "sub-hal", await as("gus"))).owner, true);
  assert.equal((await grab.groups.removeOwner(group.id, "sub-hal", await as("gus"))).owner, false);
  await assert.rejects(grab.groups.removeOwner(group.id, "sub-gus", await as("gus")), refusedWith("last_owner"));
  assert.equal((await grab.groups.removeManager(group.id, "sub-hal", await as("gus"))).manager, false);
  assert.equal((await grab.groups.setLeaveSetting(group.id, "keep", await as("gus")).catch((e) => e)).code ?? "ok", "bad_request",
    "a person's group has no leave setting");

  // end the use, then delete
  assert.equal((await grab.groups.endUse(group.id)).use, "ended");
  await deliver();
  await grab.groups.registerUse(group.id, await as("gus"));
  assert.equal((await grab.groups.delete(group.id, await as("gus"))).deleted, true);
  await deliver();
  assert.ok(heardOf("grabaspot", "group.deleted").some((e) => e.group_id === group.id));
  assert.equal(await grab.groups.check(group.id, "sub-kim"), "not_in", "a group that is gone answers not_in");
});

test("every failure word the centre answers reaches the caller as its code", async () => {
  const { kits, t } = await centre();
  const grab = kits.grabaspot;
  await assert.rejects(grab.groups.create(null, "", {}, await t("grabaspot", "gus")), refusedWith("bad_name"));
  await assert.rejects(grab.groups.create(null, "Owner", {}, await t("grabaspot", "gus")), refusedWith("bad_name"));
  await assert.rejects(grab.orgs.get("org_nothing"), refusedWith("not_found"));
  await assert.rejects(grab.roleNames.register("Call manager"), refusedWith("bad_request"));
  const g = await grab.groups.create(null, "Thursday Pickup", {}, await t("grabaspot", "gus"));
  await assert.rejects(grab.groups.create(null, "thursday pickup", {}, await t("grabaspot", "gus")), refusedWith("name_taken"));
  await assert.rejects(grab.groups.rename(g.id, "Mine now", await t("grabaspot", "kim")), refusedWith("not_allowed"));
});
