// app-kit #21 (Spec 2, "membership/"): Spec 9's membership calls move
// out of the sign-in kit into createMembership(kit), unchanged in
// behaviour. The sign-in kit's one internal seam, kit._centre, carries
// apiJson, apiFetch, the config and the group-check cache with
// dropChecks; the sign-in kit still exposes the same names until v2.0.0.
import test from "node:test";
import assert from "node:assert/strict";
import { createMembership } from "../membership.js";
import { createMemberSparkKit } from "../../signin-memberspark/memberspark.js";
import { fakeMemberSpark } from "../../signin-memberspark/fake.js";

const REDIRECT = "https://product.example.test/auth/callback";
const NAMES = ["members", "groups", "orgs", "invitations", "joinRequests", "roleNames", "moves", "changes"];

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  const discovery = await (await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"))).json();
  const centre = { calls: [], answers: new Map() };
  let clock = 1_000_000;
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    now: () => clock,
    fetch: async (url, opts = {}) => {
      const u = new URL(url);
      const path = u.pathname.replace(/^\/api\/v1/, "");
      const m = /^\/groups\/([^/]+)\/check\/([^/]+)$/.exec(path);
      if (m || path === "/changes" || path.startsWith("/role-names")) {
        centre.calls.push((opts.method || "GET") + " " + path);
        if (m) return Response.json({ group_id: m[1], sub: m[2], answer: centre.answers.get(m[1] + "/" + m[2]) || "not_in" });
        if (path === "/changes") return Response.json({ changes: [], cursor: null });
        return Response.json({ names: ["Coach"] });
      }
      return fake.fetch(new Request(url, opts));
    },
  });
  return { fake, kit, centre, tick: (ms) => { clock += ms; } };
}

test("createMembership(kit) returns every membership name the sign-in kit carried", async () => {
  const { kit } = await rig();
  const ms = createMembership(kit);
  assert.deepEqual(Object.keys(ms).sort(), [...NAMES].sort());
  for (const name of NAMES) assert.ok(ms[name], name);
  assert.equal(typeof ms.groups.check, "function");
  assert.equal(typeof ms.members.setStanding, "function");
  assert.equal(typeof ms.changes, "function");
});

test("the sign-in kit still exposes the same names, built by createMembership", async () => {
  const { kit } = await rig();
  for (const name of NAMES) assert.ok(kit[name], name);
  const own = createMembership(kit);
  for (const name of NAMES) {
    if (typeof own[name] === "function") continue;
    assert.deepEqual(Object.keys(kit[name]).sort(), Object.keys(own[name]).sort(), name);
  }
});

test("kit._centre is the one seam: apiJson, apiFetch, config, the check cache and dropChecks", async () => {
  const { kit } = await rig();
  const c = kit._centre;
  assert.ok(c, "kit._centre");
  assert.equal(typeof c.apiJson, "function");
  assert.equal(typeof c.apiFetch, "function");
  assert.equal(typeof c.dropChecks, "function");
  assert.ok(c.checks instanceof Map);
  assert.equal(c.config.clientId, "testproduct");
  assert.equal(typeof c.config.now, "function");
  assert.deepEqual(await c.apiJson("/role-names"), { names: ["Coach"] });
});

test("a kit with no _centre seam is refused by name", () => {
  assert.throws(() => createMembership({}), /kit\._centre/);
  assert.throws(() => createMembership(null), /kit\._centre/);
});

test("a held check from createMembership is dropped by the sign-in kit's dropChecks: one cache", async () => {
  const { kit, centre } = await rig();
  const ms = createMembership(kit);
  centre.answers.set("grp_a/sub-1", "in");
  assert.equal(await ms.groups.check("grp_a", "sub-1"), "in");
  assert.equal(await ms.groups.check("grp_a", "sub-1"), "in");
  assert.equal(centre.calls.filter((c) => c.includes("/check/")).length, 1, "the second check is held");
  assert.equal(kit._centre.checks.size, 1);
  centre.answers.set("grp_a/sub-1", "not_in");
  kit._centre.dropChecks("grp_a", "sub-1");
  assert.equal(await ms.groups.check("grp_a", "sub-1"), "not_in");
  assert.equal(centre.calls.filter((c) => c.includes("/check/")).length, 2);
});

test("the kit's own groups.check and a separate createMembership share the held answer", async () => {
  const { kit, centre } = await rig();
  centre.answers.set("grp_b/sub-2", "in");
  assert.equal(await kit.groups.check("grp_b", "sub-2"), "in");
  assert.equal(await createMembership(kit).groups.check("grp_b", "sub-2"), "in");
  assert.equal(centre.calls.filter((c) => c.includes("/check/")).length, 1);
});

test("a held check past its 5-minute clock is asked again (record 0003)", async () => {
  const { kit, centre, tick } = await rig();
  const ms = createMembership(kit);
  await ms.groups.check("grp_c", "sub-3");
  tick(5 * 60 * 1000 + 1);
  await ms.groups.check("grp_c", "sub-3");
  assert.equal(centre.calls.filter((c) => c.includes("/check/")).length, 2);
});
