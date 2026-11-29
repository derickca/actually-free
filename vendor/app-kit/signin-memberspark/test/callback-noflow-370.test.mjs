// #370: what does a product's callback answer when no valid flow
// stands? A refreshed completed callback, a bookmarked one, an
// expired flow — a real person reaches this address with no
// journey standing on their browser. Measured on production, two
// products answered two ways (GrabASpot 303 to its sign-in start;
// FundingSpark a bare 400) and no rule covered the moment.
//
// The rule the centre supplies: the person is returned to the
// product's sign-in start — a redirect, never a bare error status,
// never a silent drop. The refusal itself stands: callback()
// still throws on these arrivals (flow-cookies-295-256 pins that
// a forged state and a missing flow are refused, and no session
// is made on any of them). The kit marks its no-flow refusals,
// and route() — the dispatcher a product serves — answers a
// marked refusal with the 303 to the sign-in start. Every other
// throw (a wrong issuer, a refusal with a flow standing) still
// propagates, so the product's problem-page handling stands.
// Run: node --test kit/test/callback-noflow-370.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createMemberSparkKit, ROUTES } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/memberspark/callback";

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT,
    issuer: fake.issuer, apiBase: fake.issuer + "/api/v1",
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}

function setCookies(res) {
  return typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
}

// A tiny browser cookie jar, the flow-cookies idiom: applies
// Set-Cookie headers the way a browser does.
function jar() {
  const store = new Map();
  return {
    apply(response) {
      for (const line of setCookies(response)) {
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
  };
}

// A callback address naming the given facts, the way a stale or
// bookmarked one stands in a person's history.
function staleCallback(fake, params) {
  const back = new URL(REDIRECT);
  back.search = new URLSearchParams({ iss: fake.issuer, ...params }).toString();
  return back.toString();
}

async function startViaRoute(kit, address) {
  const res = await kit.route(new Request(address));
  assert.equal(res.status, 302);
  const raw = setCookies(res).find((c) => c.includes("ms_state"));
  assert.ok(raw, "the start sets a flow cookie");
  const pair = raw.split(";")[0];
  const value = pair.slice(pair.indexOf("=") + 1);
  return { res, cookie: pair, flow: JSON.parse(Buffer.from(value, "base64url").toString("utf8")) };
}

test("no flow cookie at all: route answers 303 to the sign-in start, onIdentity never runs", async () => {
  const { fake, kit } = await rig();
  const calls = [];
  const res = await kit.route(
    new Request(staleCallback(fake, { state: "a-state-from-a-finished-journey", code: "a-spent-code" })),
    { onIdentity: async (identity) => { calls.push(identity); } });
  assert.deepEqual(calls, [], "no identity stands to hand the hook");
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), ROUTES.signIn);
});

test("a refreshed completed callback: the journey completed, the replay is answered with the sign-in start", async () => {
  const { fake, kit } = await rig();
  const cookies = jar();
  const start = await kit.route(new Request(PRODUCT + "/auth/memberspark/sign-in?returnTo=/account"));
  cookies.apply(start);
  const atFake = await fake.fetch(new Request(start.headers.get("location") + "&fake_sub=person-1"));
  const back = atFake.headers.get("location");
  const seen = [];
  const done = await kit.route(new Request(back, { headers: { cookie: cookies.header() } }),
    { onIdentity: async (identity) => { seen.push(identity.sub); } });
  assert.deepEqual(seen, ["person-1"]);
  assert.equal(done.status, 302);
  assert.equal(done.headers.get("location"), "/account");
  cookies.apply(done); // completion clears the flow cookie
  // The person refreshes the completed callback address.
  const replay = await kit.route(new Request(back, { headers: { cookie: cookies.header() } }),
    { onIdentity: async (identity) => { seen.push(identity.sub); } });
  assert.deepEqual(seen, ["person-1"], "the replay makes no second session");
  assert.equal(replay.status, 303);
  assert.equal(replay.headers.get("location"), ROUTES.signIn);
});

test("another journey's flow stands, this answer's state is none of them: 303 to the sign-in start", async () => {
  const { fake, kit } = await rig();
  const { cookie } = await startViaRoute(kit, PRODUCT + "/auth/memberspark/sign-in?returnTo=/boards");
  const res = await kit.route(new Request(
    staleCallback(fake, { state: "a-state-from-another-tab", code: "a-code" }),
    { headers: { cookie } }));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), ROUTES.signIn);
});

test("a flow standing under the legacy bare name, the answer's state not its: 303 to the sign-in start", async () => {
  const { fake, kit } = await rig();
  const start = await kit.signIn(new Request(PRODUCT + "/private"));
  const line = start.headers.get("set-cookie") || "";
  const value = line.split(";")[0].split("=").slice(1).join("=");
  const legacy = "__Host-ms_state=" + value;
  const res = await kit.route(new Request(
    staleCallback(fake, { state: "not-the-standing-flows-state", code: "a-code" }),
    { headers: { cookie: legacy } }));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), ROUTES.signIn);
});

test("callback() itself still refuses: the refusal stands, only route()'s answer changes", async () => {
  const { fake, kit } = await rig();
  await assert.rejects(
    kit.callback(new Request(staleCallback(fake, { state: "a-state", code: "a-code" }))),
    /no sign-in flow stands on this browser/);
});

test("genuine failures still throw through route(): the problem page is the product's to render", async () => {
  const { fake, kit } = await rig();
  // A wrong-issuer answer is not a no-flow moment.
  const wrongIss = new URL(REDIRECT);
  wrongIss.search = new URLSearchParams({ iss: "https://elsewhere.example.test", state: "s", code: "c" }).toString();
  await assert.rejects(kit.route(new Request(wrongIss.toString())), /iss is not MemberSpark's/);
  // A refusal with a flow standing is a failure, not a no-flow.
  const { cookie, flow } = await startViaRoute(kit, PRODUCT + "/auth/memberspark/sign-in?returnTo=/boards");
  await assert.rejects(
    kit.route(new Request(
      staleCallback(fake, { state: flow.state, error: "server_error" }),
      { headers: { cookie } })),
    /sign-in was refused: server_error/);
});

test("the redirect route() answers starts a fresh journey at the sign-in start", async () => {
  const { fake, kit } = await rig();
  const res = await kit.route(new Request(staleCallback(fake, { state: "gone", code: "gone" })));
  assert.equal(res.status, 303);
  const start = await kit.route(new Request(PRODUCT + res.headers.get("location") + "?returnTo=/boards"));
  assert.equal(start.status, 302);
  assert.match(start.headers.get("location"), /authorize/);
});
