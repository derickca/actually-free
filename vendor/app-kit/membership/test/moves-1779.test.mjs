// #1779: Spec 9 step 8 — the move road. A product copies its own
// records into the centre during its move (rule 2, "copy records
// during a move", recorded as product:<client>), through the
// centre's road — never direct writes — so the centre's guards and
// audit apply. Proven here through the kit's moves.write / status /
// close against the real centre (service/src/index.js on an
// in-memory store holding every migration), with invented people:
//
//  - a GallerySpark-shaped batch (an organization, members,
//    standing, invitations, a join request, a group and its people)
//    and a GrabASpot-shaped batch (a person-owned group, its
//    owners, managers and people) are written, each record once,
//    keyed by the source map, records naming earlier ones by their
//    source ids; an organization the move brings is connected to
//    the product with read_members and grace days 0;
//  - nothing is mailed or pushed and no feed row is written: the
//    copy carries records, not new joins;
//  - every write lands one audit line, actor product:<client>,
//    carrying the move's id;
//  - a re-run writes nothing twice and never brings back a record
//    the centre has since ended;
//  - a record naming what the product's map does not hold, a
//    person with no account or a deleted one, an organization the
//    product is no longer connected to, or a centre row that stands
//    already, is refused by word, record by record;
//  - a product reaches only its own move; status counts per table
//    and per state; after close every write is refused, and the
//    status still reads.
//
// Run: node --test kit/test/moves-1779.test.mjs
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

const ORIGIN = "http://localhost:8787";
// The sign-in library's signing value, minted per run: no fixed value stands in the file.
const mint = () => crypto.randomUUID() + crypto.randomUUID();
const PEOPLE = ["olive", "mia", "nell", "pia", "ivy", "gus", "hal"];

const D1_COMPOUND_TERMS = 5;

async function centre() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  // D1 refuses a compound SELECT of more than five terms (#1793,
  // measured on workerd's D1); node:sqlite allows 500. The store
  // refuses as production does.
  const stmt = (sql) => {
    if ((sql.match(/\bUNION\b/gi) || []).length + 1 > D1_COMPOUND_TERMS) {
      throw new Error("D1_ERROR: too many terms in compound SELECT: SQLITE_ERROR");
    }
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
  jwk.kid = "test-1779"; jwk.alg = "ES256"; jwk.use = "sig";
  const queued = [];
  const mailed = [];
  const env = {
    DB: db,
    ENVIRONMENT: "staging",
    BETTER_AUTH_SECRET: mint(),
    OIDC_SIGNING_KEY: JSON.stringify(jwk),
    EVENT_ISSUER: ORIGIN,
    EVENTS: { send: async (m) => { queued.push(m); } },
    MAIL_SERVICE: { fetch: async (req) => { mailed.push(req); return new Response("{}", { status: 200 }); } },
  };
  const CTX = { waitUntil: () => {} };
  const PAST = "2026-01-01T00:00:00.000Z";
  const T = Date.parse(PAST);
  for (const p of PEOPLE) {
    sqlite.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, add_policy, terms_seen, status) VALUES (?, ?, ?, 1, ?, ?, 'invite', 'x', 'active')")
      .run("sub-" + p, "Test " + p, p + "@example.test", T, T);
  }
  const ERASE = "msmc_TESTCREDENTIAL1779_ACCOUNTERASE";
  sqlite.prepare("INSERT INTO machinery_credentials (name, credential_hash, created_at) VALUES ('account-erase', ?, ?)").run(await sha256hex(ERASE), PAST);
  const erase = async (sub) => (await worker.fetch(new Request(ORIGIN + "/api/v1/admin/erase-account", {
    method: "POST", headers: { authorization: "Bearer " + ERASE, "content-type": "application/json" },
    body: JSON.stringify({ account_id: sub, reason: "test" }),
  }), env, CTX)).status;
  const kits = {};
  const raw = {};
  for (const pid of ["gallery", "grabaspot"]) {
    const secret = pid + "-test-pw-1779";
    sqlite.prepare("INSERT INTO products (id, name, status, created_at, secret_hash, events_uri) VALUES (?, ?, 'active', ?, ?, ?)")
      .run(pid, "Test " + pid, PAST, await sha256hex(secret), "https://" + pid + ".example.test/events");
    const fetcher = (url, opts = {}) => worker.fetch(new Request(url, opts), env, CTX);
    kits[pid] = withMembership(createMemberSparkKit({
      clientId: pid,
      clientSecret: secret,
      redirectUri: "https://" + pid + ".example.test/auth/callback",
      issuer: ORIGIN,
      fetch: fetcher,
    }));
    // The same credential, for calls the kit would never make.
    raw[pid] = (path, opts = {}) => fetcher(ORIGIN + path, {
      ...opts, headers: { authorization: "Basic " + btoa(pid + ":" + secret), "content-type": "application/json", ...(opts.headers || {}) },
    });
  }
  const plain = (row) => (row ? { ...row } : row);
  const all = (sql, ...a) => sqlite.prepare(sql).all(...a).map(plain);
  const one = (sql, ...a) => plain(sqlite.prepare(sql).get(...a));
  return { kits, raw, sqlite, all, one, queued, mailed, erase };
}

const refusedWith = (word) => (e) => e && e.code === word;
const outcomes = (res) => res.records.map((r) => `${r.kind}:${r.source_id}=${r.outcome}`);

// GallerySpark's shape: its own kinds name its own source tables
// (source_kind), so its reconciliation reads the map as it does now.
const GALLERY_BATCH = [
  { kind: "organization", source_id: "page-1", name: "Test Move Gallery", handle: "test-move-gallery", created_at: "2025-03-01T00:00:00.000Z" },
  { kind: "member", source_id: "om-1", organization: "page-1", sub: "sub-olive", state: "full", member_since: "2025-03-01", joined_at: "2025-03-01T00:00:00.000Z", paid_through: "2099-12-31" },
  { kind: "member", source_id: "om-2", organization: "page-1", sub: "sub-mia", state: "trial", member_since: "2025-04-01", joined_at: "2025-04-01T00:00:00.000Z", trial_starts_at: "2025-04-01T00:00:00.000Z", trial_ends_at: "2099-01-01T00:00:00.000Z" },
  { kind: "standing", source_id: "page-1:u-olive", organization: "page-1", sub: "sub-olive", standing: "owner" },
  { kind: "invitation", source_kind: "import_entry", source_id: "ie-1", organization: "page-1", email: "invited-1779@example.test", invited_by: "sub-olive", created_at: "2025-05-01T00:00:00.000Z", expires_at: "9999-12-31T23:59:59.999Z", state: "sent", source: "import" },
  { kind: "join_request", source_id: "rq-1", organization: "page-1", sub: "sub-nell", state: "asked", asked_at: "2025-06-01T00:00:00.000Z" },
  { kind: "group", source_id: "og-1", organization: "page-1", name: "Hanging Crew", leave_setting: "remove", created_by: "sub-olive", created_at: "2025-03-02T00:00:00.000Z" },
  { kind: "group", source_id: "og-2", organization: "page-1", name: "hanging crew", leave_setting: "keep", created_at: "2025-03-03T00:00:00.000Z" },
  { kind: "group_person", source_id: "gp-1", group: "og-1", sub: "sub-mia", state: "active", added_by: "sub-olive", added_at: "2025-03-02T00:00:00.000Z" },
  { kind: "invitation", source_kind: "group_invitation", source_id: "gp-2", group: "og-1", email: "group-invited-1779@example.test", created_at: "2025-03-02T00:00:00.000Z", expires_at: "9999-12-31T23:59:59.999Z", state: "sent", source: "invite" },
];

const GRAB_BATCH = [
  { kind: "group", source_id: "gg-1", name: "Tuesday Tennis", time_zone: "America/Vancouver", created_by: "sub-pia", created_at: "2025-02-01T00:00:00.000Z" },
  { kind: "group_owner", source_id: "gg-1:pia", group: "gg-1", sub: "sub-pia", added_at: "2025-02-01T00:00:00.000Z" },
  { kind: "group_manager", source_id: "gg-1:ivy", group: "gg-1", sub: "sub-ivy", added_by: "sub-pia", added_at: "2025-02-02T00:00:00.000Z" },
  { kind: "group_person", source_id: "gm-1", group: "gg-1", sub: "sub-olive", state: "lapsed", added_at: "2025-02-03T00:00:00.000Z", ends_on: "2025-02-28" },
  { kind: "group_person", source_id: "gm-2", group: "gg-1", sub: "sub-hal", state: "ended", added_at: "2025-02-03T00:00:00.000Z", ended_at: "2025-03-01T00:00:00.000Z", ended_reason: "left" },
];

test("status before any move: no move, no map rows, counts empty, never a 500 (#1793)", async () => {
  const { kits, raw } = await centre();
  const res = await raw.gallery("/api/v1/moves/gallery");
  assert.equal(res.status, 200, await res.clone().text());
  const st = await kits.gallery.moves.status();
  assert.equal(st.state, "none");
  assert.equal(st.move_id, null);
  assert.deepEqual(st.counts, []);
  assert.deepEqual(st.records, {});
  assert.equal(st.comparison, null);
});

test("the move road: copy, re-run, refusals, status and close, through the kit against the real centre", async () => {
  const { kits, raw, all, one, sqlite, queued, mailed, erase } = await centre();
  const gallery = kits.gallery, grab = kits.grabaspot;

  // No move yet.
  const before = await gallery.moves.status();
  assert.equal(before.state, "none");
  assert.equal(before.product, "gallery");

  // The copy.
  const first = await gallery.moves.write(GALLERY_BATCH);
  assert.deepEqual(outcomes(first), GALLERY_BATCH.map((r) => `${r.kind}:${r.source_id}=written`));
  const moveId = first.move_id;
  assert.match(moveId, /^mv_/);

  const orgId = first.records[0].id;
  const org = one("SELECT * FROM organizations WHERE id = ?", orgId);
  assert.equal(org.name, "Test Move Gallery");
  assert.equal(org.slug, "test-move-gallery");
  assert.equal(org.grace_days, 0);
  assert.deepEqual(one("SELECT grant, connected_by FROM organization_products WHERE organization_id = ? AND product_id = 'gallery' AND ended_at IS NULL", orgId),
    { grant: "read_members", connected_by: "product:gallery" });
  assert.deepEqual(all("SELECT account_id, state, paid_through FROM organization_members WHERE organization_id = ? ORDER BY account_id", orgId),
    [{ account_id: "sub-mia", state: "trial", paid_through: null }, { account_id: "sub-olive", state: "full", paid_through: "2099-12-31" }]);
  assert.equal(one("SELECT standing FROM organization_standing WHERE organization_id = ? AND account_id = 'sub-olive'", orgId).standing, "owner");
  assert.deepEqual(one("SELECT state, source, invited_by FROM membership_invitations WHERE organization_id = ?", orgId),
    { state: "sent", source: "import", invited_by: "sub-olive" });
  assert.equal(one("SELECT state FROM join_requests WHERE organization_id = ?", orgId).state, "asked");
  // Note 9: a name taken in its organization, ignoring case, gets " (2)".
  assert.deepEqual(all("SELECT name, leave_setting FROM centre_groups WHERE owner_organization_id = ? ORDER BY created_at", orgId),
    [{ name: "Hanging Crew", leave_setting: "remove" }, { name: "hanging crew (2)", leave_setting: "keep" }]);
  const groupId = first.records[6].id;
  assert.equal(one("SELECT state FROM group_people WHERE group_id = ? AND account_id = 'sub-mia'", groupId).state, "active");
  assert.equal(one("SELECT COUNT(*) AS n FROM membership_invitations WHERE group_id = ?", groupId).n, 1);
  assert.ok(one("SELECT token FROM group_join_links WHERE group_id = ?", groupId), "the group's join link stands");
  // The source map, keyed by the product's own kinds.
  assert.equal(one("SELECT centre_id FROM source_map WHERE product_id = 'gallery' AND record_kind = 'import_entry' AND source_id = 'ie-1'").centre_id,
    first.records[4].id);
  assert.equal(one("SELECT centre_id FROM source_map WHERE product_id = 'gallery' AND record_kind = 'member' AND source_id = 'om-1'").centre_id,
    orgId + ":sub-olive");

  // Nothing mailed, pushed or fed.
  assert.equal(mailed.length, 0);
  assert.equal(queued.length, 0);
  assert.equal(one("SELECT COUNT(*) AS n FROM membership_changes").n, 0);

  // One audit line per write, product:gallery, carrying the move's id.
  const lines = all("SELECT actor, act, record, move_id FROM membership_audit ORDER BY id");
  assert.equal(lines.length, GALLERY_BATCH.length);
  assert.ok(lines.every((l) => l.actor === "product:gallery" && l.move_id === moveId && l.act.startsWith("move.copied.")), JSON.stringify(lines));
  assert.equal(lines[1].record, "sub-olive", "a person's line names the person, so erasure can clear it");

  // A re-run writes nothing twice.
  const again = await gallery.moves.write(GALLERY_BATCH);
  assert.deepEqual(outcomes(again), GALLERY_BATCH.map((r) => `${r.kind}:${r.source_id}=already`));
  assert.equal(again.move_id, moveId);
  assert.equal(one("SELECT COUNT(*) AS n FROM organizations").n, 1);
  assert.equal(one("SELECT COUNT(*) AS n FROM membership_audit").n, GALLERY_BATCH.length);

  // A record the centre has since ended is never brought back.
  sqlite.prepare("UPDATE organization_members SET state = 'ended', ended_at = ?, ended_reason = 'removed' WHERE organization_id = ? AND account_id = 'sub-mia'")
    .run(new Date().toISOString(), orgId);
  const ended = await gallery.moves.write([GALLERY_BATCH[2]]);
  assert.deepEqual(outcomes(ended), ["member:om-2=ended"]);
  assert.equal(one("SELECT state FROM organization_members WHERE organization_id = ? AND account_id = 'sub-mia'", orgId).state, "ended");

  // Refusals, record by record; the good record in the batch still lands.
  sqlite.prepare("INSERT INTO organization_members (organization_id, account_id, state, member_since, joined_at) VALUES (?, 'sub-ivy', 'full', '2026-01-01', ?)")
    .run(orgId, new Date().toISOString());
  const mixed = await gallery.moves.write([
    { kind: "member", source_id: "om-x", organization: "page-unknown", sub: "sub-gus", state: "full", member_since: "2025-01-01", joined_at: "2025-01-01T00:00:00.000Z" },
    { kind: "member", source_id: "om-y", organization: "page-1", sub: "sub-nobody", state: "full", member_since: "2025-01-01", joined_at: "2025-01-01T00:00:00.000Z" },
    { kind: "member", source_id: "om-z", organization: "page-1", sub: "sub-ivy", state: "full", member_since: "2025-01-01", joined_at: "2025-01-01T00:00:00.000Z" },
    { kind: "member", source_id: "om-bad", organization: "page-1", sub: "sub-gus", state: "golden", member_since: "2025-01-01", joined_at: "2025-01-01T00:00:00.000Z" },
    { kind: "plan", source_id: "pl-1" },
    { kind: "member", source_id: "om-3", organization: "page-1", sub: "sub-gus", state: "lapsed", member_since: "2025-01-01", joined_at: "2025-01-01T00:00:00.000Z", paid_through: "2025-06-30" },
  ]);
  assert.deepEqual(outcomes(mixed), [
    "member:om-x=not_found", "member:om-y=not_found", "member:om-z=exists",
    "member:om-bad=bad_request", "plan:pl-1=bad_request", "member:om-3=written",
  ]);

  // A deleted person's records are refused, and erasure clears the map's rows naming them.
  assert.equal(await erase("sub-gus"), 200);
  assert.equal(one("SELECT COUNT(*) AS n FROM source_map WHERE centre_id LIKE '%sub-gus'").n, 0);
  const gone = await gallery.moves.write([GALLERY_BATCH[1], { ...GALLERY_BATCH[1], source_id: "om-4", sub: "sub-gus" }]);
  assert.deepEqual(outcomes(gone), ["member:om-1=already", "member:om-4=deleted"]);

  // A product reaches only its own move, and only its own map.
  const other = await raw.grabaspot("/api/v1/moves/gallery/records", { method: "POST", body: JSON.stringify({ records: [] }) });
  assert.equal(other.status, 403);
  assert.equal((await other.json()).error, "not_allowed");
  const notMine = await grab.moves.write([{ kind: "member", source_id: "om-1", organization: "page-1", sub: "sub-hal", state: "full", member_since: "2025-01-01", joined_at: "2025-01-01T00:00:00.000Z" }]);
  assert.deepEqual(outcomes(notMine), ["member:om-1=not_found"]);
  // A batch over the cap is refused whole.
  const big = await raw.gallery("/api/v1/moves/gallery/records", { method: "POST", body: JSON.stringify({ records: Array.from({ length: 101 }, (_, i) => ({ kind: "plan", source_id: "p" + i })) }) });
  assert.equal(big.status, 400);

  // GrabASpot's shape: a person's group, its owners, managers and people.
  const grabbed = await grab.moves.write(GRAB_BATCH);
  assert.deepEqual(outcomes(grabbed), GRAB_BATCH.map((r) => `${r.kind}:${r.source_id}=written`));
  const pg = one("SELECT * FROM centre_groups WHERE id = ?", grabbed.records[0].id);
  assert.equal(pg.owner_kind, "person");
  assert.equal(pg.time_zone, "America/Vancouver");
  assert.equal(one("SELECT COUNT(*) AS n FROM group_owners WHERE group_id = ? AND account_id = 'sub-pia'", pg.id).n, 1);
  assert.equal(one("SELECT COUNT(*) AS n FROM group_managers WHERE group_id = ? AND account_id = 'sub-ivy'", pg.id).n, 1);
  assert.deepEqual(all("SELECT account_id, state, ends_on, ended_reason FROM group_people WHERE group_id = ? ORDER BY account_id", pg.id), [
    { account_id: "sub-hal", state: "ended", ends_on: null, ended_reason: "left" },
    { account_id: "sub-olive", state: "lapsed", ends_on: "2025-02-28", ended_reason: null },
  ]);
  assert.equal(one("SELECT COUNT(*) AS n FROM group_uses WHERE group_id = ? AND product_id = 'grabaspot' AND ended_at IS NULL", pg.id).n, 1,
    "the moving product holds a use of the person's group it brought");
  assert.notEqual(grabbed.move_id, moveId);

  // A disconnected organization takes no more records.
  const disc = await raw.gallery(`/api/v1/organizations/${orgId}/disconnect`, { method: "POST", body: "{}" });
  assert.equal(disc.status, 200);
  const late = await gallery.moves.write([{ kind: "standing", source_id: "page-1:u-mia2", organization: "page-1", sub: "sub-nell", standing: "admin" }]);
  assert.deepEqual(outcomes(late), ["standing:page-1:u-mia2=not_connected"]);

  // Status: counts per table and per state, for the records the map names.
  const status = await gallery.moves.status();
  assert.equal(status.state, "open");
  assert.equal(status.move_id, moveId);
  const count = (table, state, source) => (status.counts.find((c) => c.table === table && c.state === state && (source === undefined || c.source === source)) || { n: 0 }).n;
  assert.equal(count("organizations", "disconnected"), 1);
  assert.equal(count("organization_members", "full"), 1);
  assert.equal(count("organization_members", "ended"), 1);
  assert.equal(count("organization_standing", "owner"), 1);
  assert.equal(count("membership_invitations", "sent", "import"), 1);
  assert.equal(count("membership_invitations", "sent", "invite"), 1);
  assert.equal(count("join_requests", "asked"), 1);
  assert.equal(count("centre_groups", "remove"), 1);
  assert.equal(count("centre_groups", "keep"), 1);
  assert.equal(count("group_people", "active"), 1);
  assert.equal(status.records.import_entry, 1);
  assert.equal(status.records.member, 2, "an erased person's map rows go with them");

  // Close: every later write is refused, the status still reads.
  const closed = await gallery.moves.close();
  assert.equal(closed.state, "closed");
  assert.ok(closed.closed_at);
  await assert.rejects(gallery.moves.write(GALLERY_BATCH), refusedWith("move_closed"));
  assert.equal((await gallery.moves.close()).state, "closed", "closing twice answers closed");
  assert.equal((await gallery.moves.status()).state, "closed");
  assert.equal(one("SELECT COUNT(*) AS n FROM membership_audit WHERE act = 'move.closed' AND move_id = ?", moveId).n, 1);
  // GrabASpot's own move stands open.
  assert.equal((await grab.moves.status()).state, "open");
});

// #1782: the product's nightly comparison, reported to the centre:
// stored per product and day (the day's last report stands), read
// back by moves.status() for Membership health.
test("the nightly move comparison: reported, stored per day, read by status", async () => {
  const { kits, raw, all, one } = await centre();
  const gallery = kits.gallery, grab = kits.grabaspot;
  const report = (at, differences, n = 2) => ({
    at,
    tables: [
      { table: "organization_members", state: "full", product_count: n, centre_count: 2 },
      { table: "organizations", state: "connected", product_count: 1, centre_count: 1 },
    ],
    differences,
  });

  // No move, no report.
  await assert.rejects(gallery.moves.reportComparison(report("2026-11-27T03:00:00.000Z", 0)), refusedWith("not_found"));
  await gallery.moves.write([GALLERY_BATCH[0]]);
  assert.equal((await gallery.moves.status()).comparison, null);

  const clean = await gallery.moves.reportComparison(report("2026-11-27T03:00:00.000Z", 0));
  assert.deepEqual([clean.product, clean.day, clean.differences], ["gallery", "2026-11-27", 0]);
  let status = await gallery.moves.status();
  assert.equal(status.comparison.day, "2026-11-27");
  assert.equal(status.comparison.differences, 0);
  assert.equal(status.comparison.at, "2026-11-27T03:00:00.000Z");
  assert.ok(status.comparison.received_at);
  assert.deepEqual(status.comparison.tables[0], { table: "organization_members", state: "full", product_count: 2, centre_count: 2 });

  // The same day again: the later report stands, one row per day.
  const later = [{ table: "organization_members", state: "full", source_id: "om-9", note: "missing at the centre" }];
  await gallery.moves.reportComparison(report("2026-11-27T04:00:00.000Z", later, 3));
  assert.equal(one("SELECT COUNT(*) AS n FROM move_comparisons WHERE product_id = 'gallery'").n, 1);
  status = await gallery.moves.status();
  assert.equal(status.comparison.differences, 1);
  assert.deepEqual(status.comparison.difference_list, later);
  // The next day is its own row, and the newest is the one status reads.
  await gallery.moves.reportComparison(report("2026-11-28T03:00:00.000Z", 0));
  assert.deepEqual(all("SELECT day, differences FROM move_comparisons WHERE product_id = 'gallery' ORDER BY day"),
    [{ day: "2026-11-27", differences: 1 }, { day: "2026-11-28", differences: 0 }]);
  assert.equal((await gallery.moves.status()).comparison.day, "2026-11-28");

  // Shape refusals.
  for (const bad of [
    { ...report("2026-11-28T03:00:00.000Z", 0), at: "yesterday" },
    { ...report("2026-11-28T03:00:00.000Z", 0), tables: "all" },
    { ...report("2026-11-28T03:00:00.000Z", 0), differences: -1 },
    { ...report("2026-11-28T03:00:00.000Z", 0), tables: [{ table: "organizations", state: "x", product_count: -2, centre_count: 1 }] },
    { ...report("2026-11-28T03:00:00.000Z", 0), tables: Array.from({ length: 501 }, () => ({ table: "t", state: "s", product_count: 0, centre_count: 0 })) },
  ]) await assert.rejects(gallery.moves.reportComparison(bad), refusedWith("bad_request"), JSON.stringify(bad).slice(0, 80));

  // Only a product's own move; another product's status holds no report.
  const other = await raw.grabaspot("/api/v1/moves/gallery/comparison", { method: "POST", body: JSON.stringify(report("2026-11-28T03:00:00.000Z", 0)) });
  assert.equal(other.status, 403);
  assert.equal((await grab.moves.status()).comparison, null);

  // A closed move still takes its nightly report (the comparison runs
  // until the source map's deletion date).
  await gallery.moves.close();
  assert.equal((await gallery.moves.reportComparison(report("2026-11-29T03:00:00.000Z", 0))).day, "2026-11-29");
  // Each report lands one audit line, actor product:gallery, on the move.
  assert.equal(one("SELECT COUNT(*) AS n FROM membership_audit WHERE act = 'move.compared' AND actor = 'product:gallery'").n, 4);
});

// #1789: the move's steps before the copy and after the switch,
// reported to the centre for Membership health — the restore point
// (step 1), the dry run's reconciliation (step 2) and the drop
// (step 5), from which the source map's deletion date runs 90 days.
test("the move's restore point, dry run and drop: reported, read by status", async () => {
  const { kits, raw, one } = await centre();
  const gallery = kits.gallery, grab = kits.grabaspot;
  // Before any report, status names none.
  let status = await gallery.moves.status();
  assert.deepEqual(status.stages, { restore_point: null, dry_run: null, dropped_at: null, source_map_deletes_on: null });

  // Step 1 comes before the move opens: it needs no move.
  const rp = { at: "2026-11-20T02:00:00.000Z", product_bookmark: "bm-product-1", centre_bookmark: "bm-centre-1", restore_proved: true };
  const got = await gallery.moves.reportRestorePoint(rp);
  assert.equal(got.product, "gallery");
  status = await gallery.moves.status();
  assert.equal(status.state, "none");
  assert.deepEqual(
    { at: status.stages.restore_point.at, product_bookmark: status.stages.restore_point.product_bookmark,
      centre_bookmark: status.stages.restore_point.centre_bookmark, restore_proved: status.stages.restore_point.restore_proved },
    rp);
  assert.ok(status.stages.restore_point.received_at);

  // Step 2: the reconciliation, its mismatches counted by the centre.
  const tables = [
    { table: "organization_members", state: "full", source_count: 4, centre_count: 4 },
    { table: "organizations", state: "connected", source_count: 2, centre_count: 1 },
  ];
  const dry = await gallery.moves.reportDryRun({ at: "2026-11-20T03:00:00.000Z", tables });
  assert.equal(dry.mismatches, 1);
  status = await gallery.moves.status();
  assert.equal(status.stages.dry_run.mismatches, 1);
  assert.deepEqual(status.stages.dry_run.tables, tables);
  // A later dry run replaces it.
  await gallery.moves.reportDryRun({ at: "2026-11-20T04:00:00.000Z", tables: [{ ...tables[1], centre_count: 2 }] });
  assert.equal((await gallery.moves.status()).stages.dry_run.mismatches, 0);

  // Shape refusals.
  for (const bad of [
    { ...rp, at: "soon" },
    { ...rp, product_bookmark: "" },
    { ...rp, centre_bookmark: 7 },
    { ...rp, restore_proved: "yes" },
  ]) await assert.rejects(gallery.moves.reportRestorePoint(bad), refusedWith("bad_request"), JSON.stringify(bad));
  for (const bad of [
    { at: "2026-11-20T03:00:00.000Z", tables: "all" },
    { at: "2026-11-20T03:00:00.000Z", tables: [{ table: "t", state: "s", source_count: -1, centre_count: 0 }] },
    { at: "2026-11-20T03:00:00.000Z", tables: Array.from({ length: 501 }, () => ({ table: "t", state: "s", source_count: 0, centre_count: 0 })) },
  ]) await assert.rejects(gallery.moves.reportDryRun(bad), refusedWith("bad_request"), JSON.stringify(bad).slice(0, 80));

  // Step 5: the drop needs a move, and a closed one — the switch
  // comes before the drop.
  await assert.rejects(gallery.moves.reportDrop({ at: "2026-11-28T00:00:00.000Z" }), refusedWith("not_found"));
  await gallery.moves.write([GALLERY_BATCH[0]]);
  await assert.rejects(gallery.moves.reportDrop({ at: "2026-11-28T00:00:00.000Z" }), refusedWith("move_open"));
  await gallery.moves.close();
  await assert.rejects(gallery.moves.reportDrop({ at: "later" }), refusedWith("bad_request"));
  const drop = await gallery.moves.reportDrop({ at: "2026-11-28T00:00:00.000Z" });
  assert.deepEqual([drop.dropped_at, drop.source_map_deletes_on], ["2026-11-28T00:00:00.000Z", "2027-02-26"]);
  // A second drop report answers the first: the drop happened once.
  const again = await gallery.moves.reportDrop({ at: "2026-12-05T00:00:00.000Z" });
  assert.equal(again.dropped_at, "2026-11-28T00:00:00.000Z");
  status = await gallery.moves.status();
  assert.equal(status.stages.dropped_at, "2026-11-28T00:00:00.000Z");
  assert.equal(status.stages.source_map_deletes_on, "2027-02-26");
  // A closed move takes no new restore point or dry run.
  await assert.rejects(gallery.moves.reportRestorePoint(rp), refusedWith("move_closed"));
  await assert.rejects(gallery.moves.reportDryRun({ at: "2026-11-29T00:00:00.000Z", tables }), refusedWith("move_closed"));

  // Only a product's own move.
  const other = await raw.grabaspot("/api/v1/moves/gallery/restore-point", { method: "POST", body: JSON.stringify(rp) });
  assert.equal(other.status, 403);
  assert.equal((await grab.moves.status()).stages.restore_point, null);
  // Each report lands one audit line, actor product:gallery.
  assert.equal(one("SELECT COUNT(*) AS n FROM membership_audit WHERE act IN ('move.restore_point', 'move.dry_run', 'move.dropped') AND actor = 'product:gallery'").n, 4);
});
