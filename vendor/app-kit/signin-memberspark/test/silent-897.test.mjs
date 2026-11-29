// #897: the kit's half of the storage-access gate, and #902's
// standing rule — a test for a protocol boundary consumes
// what the other side actually emits. The callback cases
// here drive the whole chain (the kit's silent start, the
// fake's authorize answering as the centre answers, the
// kit's callback reading that return); the fake's seeded
// silent answers carry the parameters the centre's answers
// put at the callback, pinned on the centre's side by the
// service test — both shapes the road emits: the no-session
// answer (seeded with a storage-access mark) and the
// session-standing answer (seeded standing, no mark). No
// return in this file is hand-built.
//
// Run: node --test kit/test/silent-897.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  createMemberSparkKit, POPUP_COMPLETE_TYPE, SILENT_REQUIRED_TYPE, SILENT_UNKNOWN_TYPE, ROUTES,
} from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";

const PRODUCT = "https://product.example.test";
const REDIRECT = PRODUCT + "/auth/callback";

async function discovered(fake) {
  const res = await fake.fetch(new Request(fake.issuer + "/.well-known/openid-configuration"));
  return res.json();
}

async function rig() {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: REDIRECT });
  fake.seedAccount({ sub: "person-1", name: "Test Person", email: "person@example.test" });
  const discovery = await discovered(fake);
  const kit = createMemberSparkKit({
    clientId: "testproduct",
    clientSecret: "test-secret",
    redirectUri: REDIRECT,
    issuer: discovery.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  return { fake, kit };
}

function cookieOf(response) {
  return response.headers.get("set-cookie") || "";
}

// Drive the silent chain the way a frame rides it: the kit's
// start, the other side's answer to that authorize address,
// and the kit's callback on the answer's own address.
async function driveSilent(fake, kit) {
  const start = await kit.startSilentCheck(new Request(PRODUCT + "/"), { returnTo: "/deep/page" });
  const cookie = cookieOf(start).split(";")[0];
  const atFake = await fake.fetch(new Request(start.headers.get("location")));
  return { atFake, cookie };
}

test("a withheld negative consumed whole: the unknown word, no identity, no sign-out", async () => {
  const { fake, kit } = await rig();
  fake.seedSilent({ signedIn: false, storageAccess: "withheld" });
  const { atFake, cookie } = await driveSilent(fake, kit);
  assert.equal(atFake.status, 302);
  const answer = new URL(atFake.headers.get("location"));
  // The emitted shape, read as the contract: the refusal
  // this return used to die on (#902) is the iss check, so
  // the chain is only proven if the return carries it.
  assert.equal(answer.searchParams.get("error"), "login_required");
  assert.equal(answer.searchParams.get("iss"), fake.issuer);
  assert.equal(answer.searchParams.get("ms_storage_access"), "withheld");
  const done = await kit.callback(new Request(answer.toString(), { headers: { cookie } }));
  assert.equal(done.silent, true);
  assert.equal(done.signedIn, false);
  assert.equal(done.noAnswer, true);
  assert.equal(done.identity, undefined);
  const html = await done.redirect.text();
  assert.match(html, new RegExp(SILENT_UNKNOWN_TYPE));
  assert.match(html, /window\.parent\.postMessage/);
  assert.doesNotMatch(html, new RegExp(SILENT_REQUIRED_TYPE));
  assert.doesNotMatch(html, /window\.close/);
});

test("a granted negative consumed whole: the required word — signed out where the check could ask", async () => {
  const { fake, kit } = await rig();
  fake.seedSilent({ signedIn: false, storageAccess: "granted" });
  const { atFake, cookie } = await driveSilent(fake, kit);
  const answer = new URL(atFake.headers.get("location"));
  assert.equal(answer.searchParams.get("iss"), fake.issuer);
  assert.equal(answer.searchParams.get("ms_storage_access"), "granted");
  const done = await kit.callback(new Request(answer.toString(), { headers: { cookie } }));
  assert.equal(done.silent, true);
  assert.equal(done.signedIn, false);
  assert.equal(done.noAnswer, undefined);
  const html = await done.redirect.text();
  assert.match(html, new RegExp(SILENT_REQUIRED_TYPE));
  assert.doesNotMatch(html, new RegExp(SILENT_UNKNOWN_TYPE));
});

test("a negative with no mark: the required word stands (the session-standing shape)", async () => {
  // The session-standing shape: a session stands and its
  // proof is stale, so the centre answers with its own
  // straight redirect — login_required, the state, iss,
  // and no storage-access mark. The fake stages that
  // answer (seedSilent { standing: true }), so this case
  // drives the chain like the others and no return is
  // hand-built (#902's standing rule). The mark's absence
  // must not soften the verdict: the cookie demonstrably
  // reached the gate on that road.
  const { fake, kit } = await rig();
  fake.seedSilent({ standing: true });
  const { atFake, cookie } = await driveSilent(fake, kit);
  assert.equal(atFake.status, 302);
  const answer = new URL(atFake.headers.get("location"));
  assert.equal(answer.searchParams.get("error"), "login_required");
  assert.equal(answer.searchParams.get("iss"), fake.issuer);
  assert.equal(answer.searchParams.get("ms_storage_access"), null);
  const done = await kit.callback(new Request(answer.toString(), { headers: { cookie } }));
  assert.equal(done.silent, true);
  assert.equal(done.signedIn, false);
  assert.equal(done.noAnswer, undefined);
  const html = await done.redirect.text();
  assert.match(html, new RegExp(SILENT_REQUIRED_TYPE));
  assert.doesNotMatch(html, new RegExp(SILENT_UNKNOWN_TYPE));
});

// The page-side checker: the three routings of checkSignedIn.
function pageRig(kit) {
  const heard = { fn: null };
  const timers = new Set();
  const frames = [];
  const page = kit.silentForBrowser({
    frame: (address) => {
      const f = { address, removed: false };
      frames.push(f);
      return () => { f.removed = true; };
    },
    addMessageListener: (fn) => { heard.fn = fn; return () => { heard.fn = null; }; },
    every: (ms, fn) => { const t = { fn }; timers.add(t); return () => { timers.delete(t); }; },
  });
  return { page, heard, frames };
}

function wired(calls) {
  return {
    returnTo: "/deep/page",
    onSignedIn: (rt) => calls.push("in:" + rt),
    onSignedOut: () => calls.push("out"),
    onNoAnswer: () => calls.push("none"),
  };
}

test("the checker routes the three words: complete in, required out, unknown no-answer", async () => {
  const { kit } = await rig();
  {
    const { page, heard } = pageRig(kit);
    const calls = [];
    page.checkSignedIn(wired(calls));
    heard.fn({ origin: PRODUCT, data: { type: POPUP_COMPLETE_TYPE, returnTo: "/deep/page" } });
    assert.deepEqual(calls, ["in:/deep/page"]);
  }
  {
    const { page, heard } = pageRig(kit);
    const calls = [];
    page.checkSignedIn(wired(calls));
    heard.fn({ origin: PRODUCT, data: { type: SILENT_REQUIRED_TYPE } });
    assert.deepEqual(calls, ["out"]);
  }
  {
    const { page, heard, frames } = pageRig(kit);
    const calls = [];
    page.checkSignedIn(wired(calls));
    heard.fn({ origin: PRODUCT, data: { type: SILENT_UNKNOWN_TYPE } });
    assert.deepEqual(calls, ["none"]);
    assert.equal(frames[0].removed, true);
    assert.equal(heard.fn, null);
  }
});

test("the silent route still serves the start address at this pin", async () => {
  const { kit } = await rig();
  const res = await kit.route(new Request(PRODUCT + ROUTES.silent + "?returnTo=/deep/page"));
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.searchParams.get("prompt"), "none");
});
