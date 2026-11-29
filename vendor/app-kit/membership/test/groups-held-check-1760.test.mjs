// #1760: Spec 9 step 4 — the kit's groups calls. groups.check is
// held up to 5 minutes and dropped the moment its notice arrives
// (record 0003); the event handler carries the new kinds' fields;
// a product that was offline catches up from the change feed; and
// past the 5-minute clock a held answer is never used. The groups
// roads are stood in by a counting stub; events come signed from
// the fake, as the real centre sends them.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit } from "../../signin-memberspark/memberspark.js";
import { createMembership } from "../membership.js";
import { fakeMemberSpark } from "../../signin-memberspark/fake.js";

// The app's shape (Spec 2): the sign-in kit, with membership/ built on it.
const withMembership = (kit) => ({ ...kit, ...createMembership(kit) });

const REDIRECT = "https://product.example.test/auth/callback";
const asSent = (token) => ({
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: "event_token=" + encodeURIComponent(token),
});

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  const discovery = await (await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"))).json();
  const centre = {
    calls: [], answers: new Map(), feed: [], cursor: 0, down: false,
  };
  let clock = 1_000_000;
  const kit = withMembership(createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    now: () => clock,
    fetch: async (url, opts = {}) => {
      const u = new URL(url);
      const path = u.pathname.replace(/^\/api\/v1/, "");
      const m = /^\/groups\/([^/]+)\/check\/([^/]+)$/.exec(path);
      if (m || path === "/changes" || path.startsWith("/groups") || /^\/accounts\/[^/]+\/groups/.test(path)) {
        centre.calls.push((opts.method || "GET") + " " + path + u.search);
        if (centre.down) throw new TypeError("fetch failed");
        if (m) return Response.json({ group_id: m[1], sub: m[2], answer: centre.answers.get(m[1] + "/" + m[2]) || "not_in" });
        if (path === "/changes") {
          const since = Number(u.searchParams.get("since") || 0);
          const changes = centre.feed.filter((c) => c.id > since);
          return Response.json({ changes, cursor: String(changes.length ? changes[changes.length - 1].id : since) });
        }
        return Response.json({ ok: true, path, body: opts.body ? JSON.parse(opts.body) : null });
      }
      return fake.fetch(new Request(url, opts));
    },
  }));
  const tick = (ms) => { clock += ms; };
  const checks = () => centre.calls.filter((c) => c.includes("/check/")).length;
  const send = async (claims, handlers = {}) => {
    await fake.sendEvent("x", { clientId: "testproduct", ...claims }).catch(() => {});
    const token = fake.sentTo[fake.sentTo.length - 1].token;
    return kit.events(new Request("https://product.example.test/events", { method: "POST", ...asSent(token) }), handlers);
  };
  return { fake, kit, centre, tick, checks, send };
}

test("groups.check is held up to 5 minutes, then asked again", async () => {
  const { kit, centre, tick, checks } = await rig();
  centre.answers.set("grp_a/sub-1", "in");
  assert.equal(await kit.groups.check("grp_a", "sub-1"), "in");
  assert.equal(await kit.groups.check("grp_a", "sub-1"), "in");
  assert.equal(checks(), 1, "the second check answers from the held answer");
  centre.answers.set("grp_a/sub-1", "not_in");
  tick(5 * 60 * 1000 + 1);
  assert.equal(await kit.groups.check("grp_a", "sub-1"), "not_in");
  assert.equal(checks(), 2);
});

test("a held check is dropped when its group.standing_changed arrives", async () => {
  const { kit, centre, checks, send } = await rig();
  centre.answers.set("grp_a/sub-1", "in");
  centre.answers.set("grp_a/sub-2", "in");
  await kit.groups.check("grp_a", "sub-1");
  await kit.groups.check("grp_a", "sub-2");
  centre.answers.set("grp_a/sub-1", "not_in");
  const got = [];
  const res = await send({ kind: "group.standing_changed", group_id: "grp_a", sub: "sub-1" },
    { "group.standing_changed": async (e) => { got.push(e); } });
  assert.equal(res.status, 200);
  assert.equal(got[0].group_id, "grp_a", "the handler hears the group id");
  assert.equal(got[0].sub, "sub-1");
  assert.equal(await kit.groups.check("grp_a", "sub-1"), "not_in", "the dropped answer is asked again");
  assert.equal(await kit.groups.check("grp_a", "sub-2"), "in");
  assert.equal(checks(), 3, "only the person named lost their held answer");
});

test("group.deleted and use.ended drop every held check of that group", async () => {
  for (const kind of ["group.deleted", "use.ended"]) {
    const { kit, centre, checks, send } = await rig();
    centre.answers.set("grp_a/sub-1", "in");
    centre.answers.set("grp_b/sub-1", "in");
    await kit.groups.check("grp_a", "sub-1");
    await kit.groups.check("grp_b", "sub-1");
    centre.answers.set("grp_a/sub-1", "not_in");
    assert.equal((await send({ kind, group_id: "grp_a" })).status, 200);
    assert.equal(await kit.groups.check("grp_a", "sub-1"), "not_in", kind);
    assert.equal(await kit.groups.check("grp_b", "sub-1"), "in", kind);
    assert.equal(checks(), 3, kind);
  }
});

test("a product offline past its notice catches up from the feed", async () => {
  const { kit, centre, tick, checks } = await rig();
  centre.answers.set("grp_a/sub-1", "in");
  await kit.groups.check("grp_a", "sub-1");
  // The removal's push never arrived; the feed carries it.
  centre.answers.set("grp_a/sub-1", "not_in");
  centre.feed.push({ id: 7, kind: "group.standing_changed", group_id: "grp_a", sub: "sub-1" });
  // A minute on, the answer is still inside its hold, but the
  // kit's feed re-read (due: never yet read) drops it first.
  tick(60 * 1000);
  assert.equal(await kit.groups.check("grp_a", "sub-1"), "not_in");
  assert.ok(centre.calls.some((c) => c.startsWith("GET /changes")), "the feed was read");
  assert.equal(checks(), 2);
});

test("while the centre is unreachable a held answer serves its 5 minutes, and never past them", async () => {
  const { kit, centre, tick } = await rig();
  centre.answers.set("grp_a/sub-1", "in");
  await kit.groups.check("grp_a", "sub-1");
  centre.down = true;
  tick(60 * 1000);
  assert.equal(await kit.groups.check("grp_a", "sub-1"), "in", "held inside its clock");
  tick(5 * 60 * 1000);
  await assert.rejects(kit.groups.check("grp_a", "sub-1"), (e) => e.code === "unavailable");
});

test("a write through the kit drops the group's held checks", async () => {
  const { kit, centre, checks } = await rig();
  centre.answers.set("grp_a/sub-1", "in");
  await kit.groups.check("grp_a", "sub-1");
  await kit.groups.removePerson("grp_a", "sub-1", "acting-token");
  centre.answers.set("grp_a/sub-1", "not_in");
  assert.equal(await kit.groups.check("grp_a", "sub-1"), "not_in");
  assert.equal(checks(), 2);
});

test("the groups calls reach the centre's roads with the acting token", async () => {
  const { kit, centre } = await rig();
  const t = "acting-token";
  await kit.groups.create("org-1", "Sopranos", { leaveSetting: "keep" }, t);
  await kit.groups.create(null, "Tuesday Pickup", { timeZone: "America/Vancouver" }, t);
  await kit.groups.rename("grp_a", "Altos", t);
  await kit.groups.setLeaveSetting("grp_a", "remove", t);
  await kit.groups.addPerson("grp_a", "sub-1", t, { endsOn: "2027-01-01" });
  await kit.groups.undoRemove("grp_a", "sub-1", t);
  await kit.groups.setEndsOn("grp_a", "sub-1", "2028-01-01", t);
  await kit.groups.leave("grp_a", t);
  await kit.groups.addOwner("grp_a", "sub-2", t);
  await kit.groups.removeOwner("grp_a", "sub-2", t);
  await kit.groups.addManager("grp_a", "sub-3", t);
  await kit.groups.removeManager("grp_a", "sub-3", t);
  await kit.groups.rotateJoinLink("grp_a", t);
  await kit.groups.setJoinApproval("grp_a", true, t);
  await kit.groups.join("gjl_token", t);
  await kit.groups.invite("grp_a", ["p@example.test"], t);
  await kit.groups.askToJoin("grp_a", t);
  await kit.groups.registerUse("grp_a", t);
  await kit.groups.endUse("grp_a");
  await kit.groups.endUse("grp_a", "otherproduct", t);
  await kit.groups.delete("grp_a", t);
  await kit.groups.get("grp_a");
  await kit.groups.people("grp_a", t);
  await kit.groups.personState("grp_a", "sub-1");
  await kit.groups.joinLink("grp_a", t);
  await kit.groups.memberOf("sub-1");
  await kit.groups.manages("sub-1");
  const posts = centre.calls.filter((c) => c.startsWith("POST"));
  for (const want of [
    "POST /groups", "POST /groups/grp_a/rename", "POST /groups/grp_a/leave-setting", "POST /groups/grp_a/people",
    "POST /groups/grp_a/people/sub-1/undo-remove", "POST /groups/grp_a/people/sub-1/ends-on", "POST /groups/grp_a/leave",
    "POST /groups/grp_a/owners", "POST /groups/grp_a/owners/sub-2/remove", "POST /groups/grp_a/managers",
    "POST /groups/grp_a/managers/sub-3/remove", "POST /groups/grp_a/join-link/rotate", "POST /groups/grp_a/join-approval",
    "POST /groups/join", "POST /groups/grp_a/invitations", "POST /groups/grp_a/join-requests", "POST /groups/grp_a/uses",
    "POST /groups/grp_a/uses/end", "POST /groups/grp_a/delete",
  ]) assert.ok(posts.includes(want), want + " in " + posts.join(", "));
  for (const want of ["GET /groups/grp_a", "GET /groups/grp_a/people", "GET /groups/grp_a/people/sub-1",
    "GET /groups/grp_a/join-link"]) assert.ok(centre.calls.includes(want), want);
});
