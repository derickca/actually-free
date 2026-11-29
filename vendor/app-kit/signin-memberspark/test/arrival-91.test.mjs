// app-kit #91, #93: the page-side arrival check ships with handle(), served
// from the app's own origin at APP_ROUTES.arrivalScript, so no app serves
// an old hand-copied checker beside a newer server. It asks FedCM first
// (the browser's own road, which reads the centre's cookie jar), and frames
// the silent start only where FedCM is absent, off, or learned nothing.
// The browser half is walked in Chromium by proof/arrival.walk.mjs; here
// the served script, the FedCM ask's shape and the order of the roads are
// judged with powers handed in. Invented people only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createMemberSparkKit, POPUP_COMPLETE_TYPE, POPUP_FAILED_TYPE, SILENT_REQUIRED_TYPE, SILENT_UNKNOWN_TYPE } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";
import { handle, APP_ROUTES } from "../handle.js";
import { ARRIVAL_SCRIPT, arrivalCheck, WORD_TYPES } from "../arrival.js";
import { d1 } from "../../signin-shared/test/d1-stand-in.mjs";

const PRODUCT = "https://product.example.test";
const SEAL = crypto.randomUUID() + crypto.randomUUID();
const MIGRATIONS = new URL("../../signin-shared/migrations/", import.meta.url);

async function rig({ roads } = {}) {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: PRODUCT + "/auth/memberspark/callback" });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: PRODUCT + "/auth/memberspark/callback", issuer: fake.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const db = d1();
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
  const options = { kit, db, secret: SEAL, ...(roads ? { roads } : {}) };
  const send = (p, init) => handle(new Request(PRODUCT + p, init), {}, { waitUntil() {} }, { account: async () => null }, options);
  return { fake, send };
}

test("handle() serves the arrival check from the app's own origin, as a module that imports nothing", async () => {
  const r = await rig();
  const res = await r.send(APP_ROUTES.arrivalScript);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /^text\/javascript/);
  const body = await res.text();
  assert.equal(body, ARRIVAL_SCRIPT);
  assert.doesNotMatch(body, /^\s*import\b|\bimport\s*\(/m, "a page loads it alone");
  const served = await import("data:text/javascript," + encodeURIComponent(body));
  assert.equal(typeof served.checkArrival, "function");
});

test("the arrival check's words are the kit's own", () => {
  assert.deepEqual(WORD_TYPES, { complete: POPUP_COMPLETE_TYPE, failed: POPUP_FAILED_TYPE, required: SILENT_REQUIRED_TYPE, unknown: SILENT_UNKNOWN_TYPE });
});

test("the FedCM ask names the centre's config and the product, so the page holds no setting", async () => {
  const r = await rig({ roads: { fedcm: true } });
  const ask = await (await r.send(APP_ROUTES.fedcm)).json();
  assert.equal(typeof ask.nonce, "string");
  assert.equal(ask.configURL, r.fake.issuer + "/fedcm/config.json");
  assert.equal(ask.clientId, "testproduct");
});

// Powers for the check: a FedCM road answering as given, and a frame road
// that records whether it was asked and answers with the word given.
function powers({ fedcm = "token", serverSays = true, fedcmRoad = true, frameWord = SILENT_REQUIRED_TYPE, later } = {}) {
  const log = [];
  let hear = null;
  return {
    log,
    origin: PRODUCT,
    async fetch(url, init = {}) {
      const method = init.method || "GET";
      log.push(`${method} ${url}`);
      if (url !== APP_ROUTES.fedcm) return new Response("", { status: 404 });
      if (!fedcmRoad) return new Response("", { status: 404 });
      if (method === "GET") return Response.json({ nonce: "n-1", configURL: "https://centre.test/fedcm/config.json", clientId: "testproduct" });
      assert.deepEqual(JSON.parse(init.body), { token: "t-1" });
      return Response.json({ signedIn: serverSays });
    },
    getCredential: fedcm === "absent" ? null : async (ask) => {
      log.push("credentials.get " + JSON.stringify(ask));
      if (fedcm === "refused") throw new Error("NetworkError");
      if (fedcm === "hangs") { if (ask.signal) ask.signal.addEventListener("abort", () => log.push("credentials.get aborted")); return new Promise(() => {}); }
      return { token: "t-1" };
    },
    frame(address) {
      log.push("frame " + address);
      queueMicrotask(() => hear({ origin: PRODUCT, data: { type: frameWord, returnTo: "/albums" } }));
      return () => {};
    },
    addMessageListener(fn) { hear = fn; return () => { hear = null; }; },
    every() { return () => {}; },
    ...(later ? { later } : {}),
  };
}

function check(p, returnTo = "/albums") {
  return new Promise((done) => {
    arrivalCheck(p).check({
      returnTo,
      onSignedIn: (back) => done(["signed-in", back]),
      onSignedOut: () => done(["signed-out"]),
      onNoAnswer: () => done(["no-answer"]),
    });
  });
}

test("FedCM first: a token the app's server signs in with is the signed-in answer, and no frame is made", async () => {
  const p = powers();
  assert.deepEqual(await check(p), ["signed-in", "/albums"]);
  assert.ok(!p.log.some((l) => l.startsWith("frame")), p.log.join("\n"));
  const ask = JSON.parse(p.log.find((l) => l.startsWith("credentials.get ")).slice("credentials.get ".length));
  assert.equal(ask.mediation, "silent", "a background check never shows the browser's sheet");
  assert.deepEqual(ask.identity.providers, [{ configURL: "https://centre.test/fedcm/config.json", clientId: "testproduct", params: { nonce: "n-1" } }]);
});

test("the frame second: FedCM absent, off, refused, or a token the server will not sign in with", async () => {
  for (const shape of [{ fedcm: "absent" }, { fedcmRoad: false }, { fedcm: "refused" }, { serverSays: false }]) {
    const p = powers(shape);
    assert.deepEqual(await check(p), ["signed-out"], JSON.stringify(shape));
    assert.ok(p.log.some((l) => l.startsWith("frame " + PRODUCT + APP_ROUTES.silent)), JSON.stringify(shape) + "\n" + p.log.join("\n"));
  }
  const p = powers({ fedcm: "refused", frameWord: POPUP_COMPLETE_TYPE });
  assert.deepEqual(await check(p), ["signed-in", "/albums"], "the frame's signed-in word still signs in");
});

test("a FedCM ask the browser never settles is bounded: the frame is asked, and the ask is withdrawn", async () => {
  const waits = [];
  const p = powers({ fedcm: "hangs", later: (ms) => { waits.push(ms); return new Promise((done) => setTimeout(done, 5)); } });
  assert.deepEqual(await check(p), ["signed-out"]);
  assert.ok(p.log.some((l) => l.startsWith("frame " + PRODUCT + APP_ROUTES.silent)), p.log.join(String.fromCharCode(10)));
  assert.ok(p.log.includes("credentials.get aborted"), p.log.join(String.fromCharCode(10)));
  assert.ok(waits.length === 1 && waits[0] > 0 && waits[0] <= 30000, `bounded at ${waits}`);
});
