// app-kit #99 (epic #98): no click between a person and MemberSpark.
// The full-page sign-in road asks the centre with prompt=none first,
// so a person already signed in there comes straight back signed in;
// a login_required answer goes on at once to the ordinary authorize,
// MemberSpark's own screen, with no product page between. handle()'s
// signInPage option lets the product's own /sign-in address be that
// road, so no product shows a "Continue with MemberSpark" button page.
// Invented people only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createMemberSparkKit } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";
import { handle } from "../handle.js";
import { d1 } from "../../signin-shared/test/d1-stand-in.mjs";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/memberspark/callback";
const SEAL = crypto.randomUUID() + crypto.randomUUID();
const MIGRATIONS = new URL("../../signin-shared/migrations/", import.meta.url);

async function rig({ signInPage } = {}) {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT, issuer: fake.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const db = d1();
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
  const hooks = { account: async (identity) => (identity.sub === "person-1" ? "acct-1" : null) };
  const options = { kit, db, secret: SEAL, ...(signInPage !== undefined ? { signInPage } : {}) };
  const jar = new Map();
  const keep = (res) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (value === "" || attrs.some((a) => /max-age=0\b/i.test(a.trim()))) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  };
  const cookie = () => [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
  const send = async (path) => {
    const res = await handle(new Request(PRODUCT + path, { headers: { cookie: cookie() } }), {}, { waitUntil() {} }, hooks, options);
    return res && keep(res);
  };
  // Follows the browser's road from a product address: every hop
  // is a redirect, the product's or the centre's, until a page that
  // is not one. Returns the hops' addresses and the last answer.
  async function ride(path, { sub = "person-1", until = () => false } = {}) {
    const hops = [];
    let res = await send(path);
    for (let i = 0; i < 10 && res && res.status >= 300 && res.status < 400; i++) {
      const to = new URL(res.headers.get("location"), PRODUCT);
      hops.push(to);
      if (until(to, hops)) break;
      if (to.origin === PRODUCT) { res = await send(to.pathname + to.search); continue; }
      if (sub) to.searchParams.set("fake_sub", sub);
      res = await fake.fetch(new Request(to.toString()));
    }
    return { hops, res };
  }
  return { fake, kit, send, ride, jar };
}

const authorizes = (hops) => hops.filter((u) => u.pathname === "/oauth2/authorize");

test("the full-page start asks the centre with prompt=none first", async () => {
  const { send } = await rig();
  const res = await send("/auth/memberspark/sign-in?returnTo=/private");
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.pathname, "/oauth2/authorize");
  assert.equal(loc.searchParams.get("prompt"), "none");
});

test("a person signed in at MemberSpark comes straight back signed in, on one authorize", async () => {
  const { ride, jar } = await rig();
  const { hops, res } = await ride("/auth/memberspark/sign-in?returnTo=/private");
  assert.equal(authorizes(hops).length, 1);
  const last = hops.at(-1);
  assert.equal(last.origin + last.pathname, PRODUCT + "/private");
  assert.equal(res, null, "the ride ends at the product's own page, which is not the kit's road");
  assert.ok(jar.has("app_session"), "signed in");
});

test("login_required goes on at once to MemberSpark's own screen, with the same returnTo and no product page between", async () => {
  const { fake, ride, jar } = await rig();
  fake.seedSilent({ signedIn: false, storageAccess: "granted" });
  // The ride stops at the second ask: MemberSpark's own screen, where
  // the person would now sign in.
  const { hops } = await ride("/auth/memberspark/sign-in?returnTo=/private", { until: (u, h) => authorizes(h).length === 2 });
  const asks = authorizes(hops);
  assert.equal(asks.length >= 2, true, "the prompt=none ask, then the ordinary one");
  assert.equal(asks[0].searchParams.get("prompt"), "none");
  assert.equal(asks[1].searchParams.get("prompt"), null, "the second ask is MemberSpark's own screen");
  // Between the two asks: only the callback's redirect, never a page.
  const between = hops.slice(hops.indexOf(asks[0]) + 1, hops.indexOf(asks[1]));
  assert.ok(between.every((u) => u.pathname === "/auth/memberspark/callback"), "nothing but the callback between: " + between.map(String));
  // The second ask's own flow cookie carries the same page onward.
  const flows = [...jar].filter(([n]) => n.startsWith("__Host-ms_state_"));
  assert.equal(flows.length, 1, "the first flow is cleared, the second stands");
  const flow = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(flows[0][1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
  assert.equal(flow.path, "/private");
  assert.equal(flow.state, asks[1].searchParams.get("state"));
});

test("the second ask, answered, signs the person in at the page they asked for", async () => {
  const { fake, ride, jar } = await rig();
  fake.seedSilent({ signedIn: false, storageAccess: "granted" });
  // The fake answers login_required to every prompt=none ask; the
  // ordinary ask is answered with a code, as the centre answers once
  // the person has signed in on its own screen.
  const { hops } = await ride("/auth/memberspark/sign-in?returnTo=/private");
  const last = hops.at(-1);
  assert.equal(last.origin + last.pathname, PRODUCT + "/private");
  assert.ok(jar.has("app_session"), "signed in");
});

test("a fresh ask (max_age=0) skips prompt=none: it needs MemberSpark's screen", async () => {
  const { send } = await rig();
  const res = await send("/auth/memberspark/sign-in?fresh=1&returnTo=/private");
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.searchParams.get("max_age"), "0");
  assert.equal(loc.searchParams.get("prompt"), null);
});

test("the pop-up start is untouched: the person already chose to see MemberSpark", async () => {
  const { kit } = await rig();
  const res = await kit.startPopupSignIn(new Request(PRODUCT + "/auth/memberspark/popup?returnTo=/private"));
  assert.equal(new URL(res.headers.get("location")).searchParams.get("prompt"), null);
});

test("a refusal other than the no-session answers still refuses, never loops", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/"), { returnTo: "/private" });
  const cookie = start.headers.get("set-cookie").split(";")[0];
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const back = `${REDIRECT}?error=server_error&state=${state}&iss=${encodeURIComponent(fake.issuer)}`;
  await assert.rejects(kit.callback(new Request(back, { headers: { cookie } })), /server_error/);
});

for (const word of ["login_required", "interaction_required", "consent_required", "account_selection_required"]) {
  test(`${word} on the prompt=none page flow restarts with the ordinary authorize`, async () => {
    const { fake, kit } = await rig();
    const start = await kit.signIn(new Request(PRODUCT + "/"), { returnTo: "/private" });
    const cookie = start.headers.get("set-cookie").split(";")[0];
    const state = new URL(start.headers.get("location")).searchParams.get("state");
    const done = await kit.callback(new Request(`${REDIRECT}?error=${word}&state=${state}&iss=${encodeURIComponent(fake.issuer)}`, { headers: { cookie } }));
    assert.equal(done.restarted, true);
    assert.equal(done.identity, undefined);
    assert.equal(done.redirect.status, 302);
    const loc = new URL(done.redirect.headers.get("location"));
    assert.equal(loc.pathname, "/oauth2/authorize");
    assert.equal(loc.searchParams.get("prompt"), null);
    assert.notEqual(loc.searchParams.get("state"), state);
    const lines = done.redirect.headers.getSetCookie();
    assert.ok(lines.some((l) => l.startsWith(cookie.split("=")[0] + "=") && /Max-Age=0/.test(l)), "the first flow is cleared");
  });
}

test("the restarted flow's own login_required refuses: it never loops back to prompt=none", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/"), { returnTo: "/private" });
  const c1 = start.headers.get("set-cookie").split(";")[0];
  const s1 = new URL(start.headers.get("location")).searchParams.get("state");
  const done = await kit.callback(new Request(`${REDIRECT}?error=login_required&state=${s1}&iss=${encodeURIComponent(fake.issuer)}`, { headers: { cookie: c1 } }));
  const c2 = done.redirect.headers.getSetCookie().find((l) => !/Max-Age=0/.test(l)).split(";")[0];
  const s2 = new URL(done.redirect.headers.get("location")).searchParams.get("state");
  await assert.rejects(kit.callback(new Request(`${REDIRECT}?error=login_required&state=${s2}&iss=${encodeURIComponent(fake.issuer)}`, { headers: { cookie: c2 } })), /login_required/);
});

test("signInPage: the product's /sign-in address starts the full-page road at once, keeping returnTo", async () => {
  const { send } = await rig({ signInPage: "/sign-in" });
  const res = await send("/sign-in?returnTo=/private");
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.pathname, "/oauth2/authorize");
  assert.equal(loc.searchParams.get("prompt"), "none");
});

test("signInPage: a signed-in person opening /sign-in ends signed in at their page with no page between", async () => {
  const { ride, jar } = await rig({ signInPage: "/sign-in" });
  const { hops } = await ride("/sign-in?returnTo=/private");
  const last = hops.at(-1);
  assert.equal(last.origin + last.pathname, PRODUCT + "/private");
  assert.ok(jar.has("app_session"));
});

test("signInPage: a bare /sign-in returns to the start page", async () => {
  const { ride } = await rig({ signInPage: "/sign-in" });
  const { hops } = await ride("/sign-in");
  assert.equal(hops.at(-1).toString(), PRODUCT + "/");
});

test("signInPage unset: the product's /sign-in is not the kit's road", async () => {
  const { send } = await rig();
  assert.equal(await send("/sign-in"), null);
});

test("signInPage must be a path of the product's own, not a kit address", async () => {
  for (const bad of ["sign-in", "https://elsewhere.example.test/sign-in", "//elsewhere.example.test/x", "/auth/memberspark/callback", 7]) {
    const { send } = await rig({ signInPage: bad });
    await assert.rejects(send("/"), /signInPage/, String(bad));
  }
});

// The proof's arrival walk found this: a browser that does not carry
// the flow cookie back (a hidden frame, a cookie the browser blocks)
// meets the callback's no-flow answer, which starts the road again.
// With prompt=none first, that restart came back at once with no
// screen and no person in it, forever. A restart is MemberSpark's own
// screen, so it stops there, as it did before #99.
test("a browser that loses the flow cookie stops at MemberSpark's screen: no loop through prompt=none", async () => {
  const { fake, send, jar } = await rig();
  fake.seedSilent({ signedIn: false, storageAccess: "granted" });
  const hops = [];
  let res = await send("/auth/memberspark/sign-in?returnTo=/private");
  for (let i = 0; i < 12 && res && res.status >= 300 && res.status < 400; i++) {
    const to = new URL(res.headers.get("location"), PRODUCT);
    hops.push(to);
    for (const name of [...jar.keys()]) if (name.startsWith("__Host-ms_state")) jar.delete(name);
    if (to.origin === PRODUCT) { res = await send(to.pathname + to.search); continue; }
    if (to.searchParams.get("prompt") !== "none") break; // MemberSpark's screen: the person is there now
    res = await fake.fetch(new Request(to.toString()));
  }
  const asks = authorizes(hops);
  assert.ok(asks.length <= 3, "bounded: " + hops.map(String).join(" "));
  assert.equal(asks.at(-1).searchParams.get("prompt"), null, "the road ends at MemberSpark's own screen");
});

test("with recover on, the callback's one restart is MemberSpark's screen too", async () => {
  const { fake, kit } = await rig();
  const db = d1();
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
  const options = { kit, db, secret: SEAL, roads: { recover: true } };
  const back = new URL(REDIRECT);
  back.search = new URLSearchParams({ error: "login_required", state: "nosuchstate", iss: fake.issuer }).toString();
  const res = await handle(new Request(back), {}, { waitUntil() {} }, {}, options);
  assert.equal(res.status, 303);
  const again = await handle(new Request(new URL(res.headers.get("location"), PRODUCT)), {}, { waitUntil() {} }, {}, options);
  assert.equal(again.status, 302);
  assert.equal(new URL(again.headers.get("location")).searchParams.get("prompt"), null);
});
