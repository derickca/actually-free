// #295 + #256: the kit's flow cookie must live at least as long as
// the emailed link (15 minutes), and two flows for one product in
// one browser — two tabs, or a pop-up start beside a full-page
// start — must coexist: the second start never overwrites the
// first, and each callback answers in its own journey's mode.
// Run: node --test kit/test/flow-cookies-295-256.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit, POPUP_COMPLETE_TYPE } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: fake.issuer,
    apiBase: fake.issuer + "/api/v1",
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}

// A tiny browser cookie jar: applies Set-Cookie headers the way a
// browser does — same name replaces, Max-Age=0 removes — so two
// starts sharing one name collide here exactly as in a real tab.
function jar() {
  const store = new Map();
  return {
    apply(response) {
      const lines = typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [response.headers.get("set-cookie")].filter(Boolean);
      for (const line of lines) {
        const [pair, ...attrs] = line.split(";");
        const at = pair.indexOf("=");
        const name = pair.slice(0, at).trim();
        const value = pair.slice(at + 1).trim();
        const dead = value === "" || attrs.some((a) => /max-age=0/i.test(a));
        if (dead) store.delete(name); else store.set(name, value);
      }
    },
    header() {
      return [...store.entries()].map(([k, v]) => k + "=" + v).join("; ");
    },
    names() { return [...store.keys()]; },
  };
}

async function complete(fake, kit, startRes, cookies) {
  const atFake = await fake.fetch(new Request(startRes.headers.get("location") + "&fake_sub=person-1"));
  assert.equal(atFake.status, 302);
  const back = atFake.headers.get("location");
  return kit.callback(new Request(back, { headers: { cookie: cookies.header() } }));
}

test("#295: the flow cookie lives at least the emailed link's 15 minutes", async () => {
  const { kit } = await rig();
  const res = await kit.signIn(new Request(PRODUCT + "/private"));
  const line = res.headers.get("set-cookie") || "";
  const m = /Max-Age=(\d+)/.exec(line);
  assert.ok(m, "the flow cookie carries a Max-Age");
  assert.ok(Number(m[1]) >= 900, "flow cookie Max-Age " + m[1] + " must be at least 900 (the link's 15 minutes)");
});

test("#256: two tabs — the second start does not overwrite the first flow", async () => {
  const { fake, kit } = await rig();
  const cookies = jar();
  const startA = await kit.signIn(new Request(PRODUCT + "/tab-a"));
  cookies.apply(startA);
  const startB = await kit.signIn(new Request(PRODUCT + "/tab-b"));
  cookies.apply(startB);
  assert.equal(cookies.names().length, 2, "two flows stand as two cookies, not one overwritten");
  // The first tab's journey completes against its own flow…
  const doneA = await complete(fake, kit, startA, cookies);
  assert.equal(doneA.identity.sub, "person-1");
  assert.equal(doneA.redirect.status, 302);
  assert.equal(doneA.redirect.headers.get("location"), "/tab-a");
  cookies.apply(doneA.redirect);
  // …and the second tab's flow still stands afterwards.
  const doneB = await complete(fake, kit, startB, cookies);
  assert.equal(doneB.identity.sub, "person-1");
  assert.equal(doneB.redirect.headers.get("location"), "/tab-b");
});

test("#256: a pop-up start and a full-page start each answer in their own mode", async () => {
  const { fake, kit } = await rig();
  const cookies = jar();
  const startPop = await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup?returnTo=/pop-page"));
  cookies.apply(startPop);
  const startFull = await kit.signIn(new Request(PRODUCT + "/full-page"));
  cookies.apply(startFull);
  // The pop-up journey answers with the completion page (its own
  // mode), not a redirect borrowed from the full-page flow.
  const donePop = await complete(fake, kit, startPop, cookies);
  assert.equal(donePop.redirect.status, 200);
  const body = await donePop.redirect.text();
  assert.match(body, new RegExp(POPUP_COMPLETE_TYPE.replace(/[:\-]/g, "\\$&")));
  cookies.apply(donePop.redirect);
  // The full-page journey answers with its redirect.
  const doneFull = await complete(fake, kit, startFull, cookies);
  assert.equal(doneFull.redirect.status, 302);
  assert.equal(doneFull.redirect.headers.get("location"), "/full-page");
});

test("a flow cookie written by the old single-cookie kit still completes (legacy read)", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  // Rebuild the same flow under the old cookie's bare name, the way
  // a journey started just before a product re-pinned would stand.
  const line = start.headers.get("set-cookie") || "";
  const value = line.split(";")[0].split("=").slice(1).join("=");
  const legacy = "__Host-ms_state=" + value;
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const done = await kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie: legacy } }));
  assert.equal(done.identity.sub, "person-1");
});

test("a forged state is still refused, and a missing flow still refuses", async () => {
  const { fake, kit } = await rig();
  const cookies = jar();
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  cookies.apply(start);
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const back = new URL(atFake.headers.get("location"));
  back.searchParams.set("state", "forged-state");
  await assert.rejects(kit.callback(new Request(back.toString(), { headers: { cookie: cookies.header() } })), /state/);
  await assert.rejects(
    kit.callback(new Request(atFake.headers.get("location"), { headers: { cookie: "" } })),
    /no sign-in flow|state/);
});
