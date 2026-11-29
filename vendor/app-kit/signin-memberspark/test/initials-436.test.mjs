// #436, part 2: the initials through the kit — the claims in the
// sign-in identity beside name and email, the account read, the
// pick write, and the shared drawing and picker pieces. The kit
// wired to the fake MemberSpark, run with node --test; the fake
// plays the centre, so what stands proven is the kit's side of
// the road (the centre's side stands in
// service/tests/initials-436.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import {
  createMemberSparkKit, INITIALS_COMBOS, DEFAULT_INITIALS_COMBO,
  initialsSvg, initialsPicker,
} from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  // Person One picked Lagoon Rings; Person Two never picked.
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test", initialsCombo: "Lagoon Rings" });
  fake.seedAccount({ sub: "person-2", name: "Una Unpicked", email: "una@example.test" });
  const discovery = await (await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"))).json();
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}

async function roundTrip(fake, kit, sub) {
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const authorizeUrl = start.headers.get("location");
  const cookie = (start.headers.get("set-cookie") || "").split(";")[0];
  const atFake = await fake.fetch(new Request(authorizeUrl + "&fake_sub=" + sub));
  assert.equal(atFake.status, 302);
  const back = atFake.headers.get("location");
  return kit.callback(new Request(back, { headers: { cookie } }));
}

test("the sign-in identity carries the initials beside name and email", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "person-1");
  assert.equal(done.identity.name, "Test Person");
  assert.equal(done.identity.initials, "TP");
  assert.equal(done.identity.initials_combo, "Lagoon Rings");
});

test("an unpicked person's identity reads Aurora, the assigned default", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "person-2");
  assert.equal(done.identity.initials, "UU");
  assert.equal(done.identity.initials_combo, "Aurora");
  assert.equal(DEFAULT_INITIALS_COMBO, "Aurora");
});

test("the account read carries the pick and the letters", async () => {
  const { kit } = await rig();
  const account = await kit.members.account("person-1");
  assert.equal(account.initials, "TP");
  assert.equal(account.initials_combo, "Lagoon Rings");
  const other = await kit.members.account("person-2");
  assert.equal(other.initials_combo, "Aurora");
});

test("setInitialsCombo writes the centre fact, and the read is fresh at once", async () => {
  const { fake, kit } = await rig();
  const done = await roundTrip(fake, kit, "person-1");
  const out = await kit.members.setInitialsCombo("person-1", "Ember Glow", done.idToken);
  assert.equal(out.sub, "person-1");
  assert.equal(out.initials, "TP");
  assert.equal(out.initials_combo, "Ember Glow");
  const account = await kit.members.account("person-1");
  assert.equal(account.initials_combo, "Ember Glow");
});

test("setInitialsCombo with another person's token writes nothing", async () => {
  const { fake, kit } = await rig();
  const other = await roundTrip(fake, kit, "person-2");
  await assert.rejects(
    kit.members.setInitialsCombo("person-1", "Mint Glow", other.idToken),
    /403/,
  );
  const account = await kit.members.account("person-1");
  assert.equal(account.initials_combo, "Lagoon Rings");
});

test("initialsSvg draws the standard's mark: clipped pattern, the combo's shadow, Part 2 sizes", () => {
  // [combo, shadow id suffix, two-letter size] — the standard's
  // Part 3 and Part 4 tables, pinned.
  const table = [
    ["Meadow Split", "shg", 36], ["Sunset Rays", "shd", 34], ["Mint Waves", "shd", 34],
    ["Berry Waves", "shd", 34], ["Dusk Drift", "shd", 34], ["Halftone Pop", "shd", 34],
    ["Peach Halftone", "shg", 36], ["Contour", "shg", 36], ["Lagoon Rings", "shgs", 36],
    ["Mint Glow", "shg", 36], ["Ember Glow", "shg", 36], ["Aurora", "shd", 34],
  ];
  assert.deepEqual(INITIALS_COMBOS, table.map(([name]) => name));
  for (const [name, shadow, size] of table) {
    const svg = initialsSvg(name, "DC", "t");
    assert.ok(svg.includes('<clipPath id="t-clip">'), name + " clip");
    assert.ok(svg.includes(`filter="url(#t-${shadow})"`), name + " shadow");
    assert.ok(svg.includes(`font-size="${size}"`), name + " two-letter size");
    assert.ok(svg.includes(">DC</text>"), name + " letters");
    assert.ok(!svg.includes('id="i-'), name + " ids re-prefixed");
  }
  // One letter stands larger: 42 in paper, 45 in ink.
  assert.ok(initialsSvg("Aurora", "M", "t").includes('font-size="42"'));
  assert.ok(initialsSvg("Contour", "M", "t").includes('font-size="45"'));
  // An unknown combo draws the default.
  assert.equal(initialsSvg("Neon Nights", "DC", "t"), initialsSvg("Aurora", "DC", "t"));
});

test("initialsPicker renders the twelve with the standing pick marked", () => {
  const html = initialsPicker({ current: "Mint Glow", letters: "TP", action: "/account/initials" });
  assert.equal((html.match(/type="radio"/g) || []).length, 12);
  for (const name of INITIALS_COMBOS) assert.ok(html.includes(`value="${name}"`), name);
  assert.ok(html.includes('value="Mint Glow" checked'));
  assert.equal((html.match(/ checked/g) || []).length, 1);
  assert.ok(html.includes('action="/account/initials"'));
  // An unknown standing pick marks the default.
  const fallen = initialsPicker({ current: "Neon Nights", letters: "TP", action: "/x" });
  assert.ok(fallen.includes('value="Aurora" checked'));
});
