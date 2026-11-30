// services: stats.report, problems.report and release.record build the
// product's answers to the centre's door questions adoption, errors and
// test_standing (MemberSpark docs/spec/operator-doors.md; app-kit #13).
import { test } from "node:test";
import assert from "node:assert/strict";
import { init } from "../index.js";

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
const ISO = new Date(NOW).toISOString();
const s = init({ product: "example-app", stats: { key: "d".repeat(40) } }, { now: () => NOW });

test("stats.report builds the adoption answer with judged_at", () => {
  assert.deepEqual(s.stats.report({ accounts_standing: 12, new_day: 1, new_week: 3, new_month: 9, active_day: 4, active_week: 7, active_month: 11 }), {
    accounts_standing: 12, new_day: 1, new_week: 3, new_month: 9, active_day: 4, active_week: 7, active_month: 11, judged_at: ISO,
  });
});

test("adoption: accounts_standing is required, a count or 'not applicable', with active_figure where kept", () => {
  assert.throws(() => s.stats.report({ new_day: 1 }), /accounts_standing/);
  assert.throws(() => s.stats.report({ accounts_standing: -1 }), /accounts_standing/);
  assert.throws(() => s.stats.report({ accounts_standing: "none" }), /accounts_standing/);
  assert.throws(() => s.stats.report({ accounts_standing: 1, new_day: 1.5 }), /new_day/);
  assert.throws(() => s.stats.report({ accounts_standing: 1, active_figure: { name: "views", day: 1, week: 2 } }), /active_figure/);
  assert.throws(() => s.stats.report({ accounts_standing: 1, signups: 3 }), /signups/);
  assert.deepEqual(s.stats.report({ accounts_standing: "not applicable", active_figure: { name: "views", day: 1, week: 2, month: 3 }, judged_at: "2026-11-29T00:00:00.000Z" }), {
    accounts_standing: "not applicable", active_figure: { name: "views", day: 1, week: 2, month: 3 }, judged_at: "2026-11-29T00:00:00.000Z",
  });
});

const SIG = { signature: "TypeError at /cart", count: 3, previous_count: 0, first_seen: "2026-11-28T10:00:00.000Z", last_seen: "2026-11-29T11:00:00.000Z" };
const WINDOW = { window_start: "2026-11-28T00:00:00.000Z", window_end: "2026-11-29T00:00:00.000Z" };

test("problems.report builds the errors answer with judged_at", () => {
  assert.deepEqual(s.problems.report({ log_state: "present", ...WINDOW, window_total: 3, previous_window_total: 0, newest_at: SIG.last_seen, signatures: [{ ...SIG, log: "server" }] }), {
    log_state: "present", ...WINDOW, window_total: 3, previous_window_total: 0, newest_at: SIG.last_seen, signatures: [{ ...SIG, log: "server" }], judged_at: ISO,
  });
});

test("errors: the required fields, the log words, and a product with no log stands at zero", () => {
  assert.throws(() => s.problems.report({ ...WINDOW, window_total: 0 }), /log_state/);
  assert.throws(() => s.problems.report({ log_state: "maybe", ...WINDOW, window_total: 0 }), /log_state/);
  assert.throws(() => s.problems.report({ log_state: "present", window_start: "yesterday", window_end: WINDOW.window_end, window_total: 0 }), /window_start/);
  assert.throws(() => s.problems.report({ log_state: "present", ...WINDOW }), /window_total/);
  const { previous_count, ...partial } = SIG;
  assert.throws(() => s.problems.report({ log_state: "present", ...WINDOW, window_total: 3, signatures: [partial] }), /previous_count/);
  assert.throws(() => s.problems.report({ log_state: "present", ...WINDOW, window_total: 3, signatures: [{ ...SIG, log: "browser" }] }), /log/);
  assert.throws(() => s.problems.report({ log_state: "none", ...WINDOW, window_total: 2 }), /none/);
  assert.throws(() => s.problems.report({ log_state: "none", ...WINDOW, window_total: 0, signatures: [SIG] }), /none/);
  assert.equal(s.problems.report({ log_state: "none", ...WINDOW, window_total: 0 }).log_state, "none");
});

const RUN = (n, result, at, checks) => ({ run: `rel-${n}`, ...(result ? { result, at } : {}), ...(checks ? { checks } : {}) });
const day = (d) => new Date(NOW - d * 86400_000).toISOString();

test("release.record checks one Release Review run", () => {
  assert.deepEqual(s.release.record({ run: "rel-1", result: "pass", at: day(0), checks: [{ name: "home page", ok: true }] }),
    { run: "rel-1", result: "pass", at: day(0), detail: { checks: [{ name: "home page", ok: true }] } });
  assert.deepEqual(s.release.record({ run: "rel-2" }), { run: "rel-2" });
  assert.throws(() => s.release.record({ result: "pass", at: day(0) }), /run/);
  assert.throws(() => s.release.record({ run: "rel-3", result: "ok", at: day(0) }), /result/);
  assert.throws(() => s.release.record({ run: "rel-3", result: "pass" }), /at/);
  assert.throws(() => s.release.record({ run: "rel-3", at: day(0) }), /result/);
  assert.throws(() => s.release.record({ run: "rel-3", result: "fail", at: day(0), checks: [{ name: "x" }] }), /ok/);
  assert.deepEqual(s.release.record({ run: "rel-4", result: "fail", at: day(0), checks: [{ name: "price", ok: false, detail: "total", expected: "10", got: "12" }] }).detail.checks[0],
    { name: "price", ok: false, detail: "total", expected: "10", got: "12" });
});

test("release.standing is the Release Review event group: marks from the newest finish, open runs and the newest finishes", () => {
  const runs = [RUN(1, "pass", day(3)), RUN(2, "fail", day(1), [{ name: "checkout", ok: false, statement: "no button" }]), RUN(3)];
  assert.deepEqual(s.release.standing(runs), {
    group: "Release Review", kind: "event", finishes: 2, newest_finish_at: day(1), result: "fail", at: day(1),
    detail: { checks: [{ name: "checkout", ok: false, statement: "no button" }] },
    runs: [
      { run: "rel-3" },
      { run: "rel-2", result: "fail", at: day(1), detail: { checks: [{ name: "checkout", ok: false, statement: "no button" }] } },
      { run: "rel-1", result: "pass", at: day(3) },
    ],
  });
  assert.deepEqual(s.release.standing([]), { group: "Release Review", kind: "event", finishes: 0, runs: [] });
});

test("release.standing keeps at least thirty finishes and every finish of the last thirty days", () => {
  const old = Array.from({ length: 40 }, (_, i) => RUN(i, "pass", day(40 + i)));
  assert.equal(s.release.standing(old).runs.length, 30);
  assert.equal(s.release.standing(old).finishes, 40);
  const recent = Array.from({ length: 45 }, (_, i) => RUN(i, "pass", new Date(NOW - i * 3600_000).toISOString()));
  assert.equal(s.release.standing([...recent, ...old]).runs.length, 45);
});

test("release.answer is the whole test_standing answer, with judged_at", () => {
  const group = s.release.standing([RUN(1, "pass", day(0))]);
  const daily = { group: "Backups", kind: "daily", subject: "d1:r2", finishes: 0 };
  assert.deepEqual(s.release.answer([group, daily]), { groups: [group, daily], judged_at: ISO });
  assert.throws(() => s.release.answer([{ group: "X", kind: "weekly", finishes: 0 }]), /kind/);
  assert.throws(() => s.release.answer([{ group: "X", kind: "daily" }]), /finishes/);
  assert.throws(() => s.release.answer([{ group: "X", kind: "interval", finishes: 0 }]), /period_seconds/);
});

test("the door answers need no key to build: stats, problems and release stand without a stats key", () => {
  const bare = init({ product: "example-app" }, { now: () => NOW });
  assert.equal(bare.problems.report({ log_state: "none", ...WINDOW, window_total: 0 }).judged_at, ISO);
  assert.equal(bare.release.standing([]).group, "Release Review");
});

test("stats.key is the door credential: credentialMatches compares the bearer the centre sends", async () => {
  const call = (auth) => new Request("https://example.test/door", { method: "POST", headers: auth ? { authorization: auth } : {} });
  assert.equal(await s.stats.credentialMatches(call(`Bearer ${"d".repeat(40)}`)), true);
  assert.equal(await s.stats.credentialMatches(call(`Bearer ${"d".repeat(39)}e`)), false);
  assert.equal(await s.stats.credentialMatches(call(`Bearer ${"d".repeat(41)}`)), false);
  assert.equal(await s.stats.credentialMatches(call("d".repeat(40))), false);
  assert.equal(await s.stats.credentialMatches(call()), false);
});

test("stats.report needs no stats block, as problems and release do not (#47)", async () => {
  const bare = init({ product: "example-app" }, { now: () => NOW });
  assert.equal(bare.stats.report({ accounts_standing: 3 }).judged_at, ISO);
  await assert.rejects(bare.stats.credentialMatches(new Request("https://example.test/door")), /stats\.key or stats\.keyHash/);
});

test("stats.keyHash: a door holding only the credential's SHA-256 hex matches the same bearer as one holding the value (#47)", async () => {
  const value = "d".repeat(40);
  const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const call = (auth) => new Request("https://example.test/door", { method: "POST", headers: auth ? { authorization: auth } : {} });
  for (const keyHash of [hex, hex.toUpperCase()]) {
    const h = init({ product: "mail-service", stats: { keyHash } });
    assert.equal(await h.stats.credentialMatches(call(`Bearer ${value}`)), true);
    assert.equal(await h.stats.credentialMatches(call(`Bearer ${"d".repeat(39)}e`)), false);
    assert.equal(await h.stats.credentialMatches(call(`Bearer ${hex}`)), false, "the hash itself is not the credential");
    assert.equal(await h.stats.credentialMatches(call()), false);
  }
  assert.throws(() => init({ product: "p", stats: { keyHash: "abc" } }), /stats\.keyHash/);
  assert.throws(() => init({ product: "p", stats: { key: value, keyHash: hex } }), /stats\.key or stats\.keyHash/);
  assert.throws(() => init({ product: "p", stats: {} }), /stats\.key or stats\.keyHash/);
});
