// app-kit #97: the centre's prompt=none answer navigates the hidden frame
// to the app's callback by script, a cross-site hop on which Chromium
// withholds the kit's SameSite=Lax flow cookie (proof/arrival.walk.mjs).
// A callback that arrives in a frame with no flow must answer its parent
// the failed word at once - never send the hidden frame into the full
// sign-in, where the page hears nothing until its bound. Invented people only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createMemberSparkKit, POPUP_FAILED_TYPE } from "../memberspark.js";
import { fakeMemberSpark } from "../fake.js";
import { handle, APP_ROUTES } from "../handle.js";
import { d1 } from "../../signin-shared/test/d1-stand-in.mjs";

const PRODUCT = "https://product.example.test";
const SEAL = crypto.randomUUID() + crypto.randomUUID();
const MIGRATIONS = new URL("../../signin-shared/migrations/", import.meta.url);

async function rig(roads) {
  const fake = await fakeMemberSpark();
  fake.seedClient({ clientId: "testproduct", clientSecret: "test-secret", redirectUri: PRODUCT + "/auth/memberspark/callback" });
  const kit = createMemberSparkKit({
    clientId: "testproduct", clientSecret: "test-secret", redirectUri: PRODUCT + "/auth/memberspark/callback", issuer: fake.issuer,
    fetch: (url, opts) => fake.fetch(new Request(url, opts)),
  });
  const db = d1();
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
  const options = { kit, db, secret: SEAL, ...(roads ? { roads } : {}) };
  const lost = LOST + "&iss=" + encodeURIComponent(fake.issuer);
  return (p, headers = {}) => handle(new Request(PRODUCT + (p === LOST ? lost : p), { headers }), {}, { waitUntil() {} }, { account: async () => null }, options);
}

const LOST = APP_ROUTES.callback + "?error=login_required&state=lost-flow&ms_storage_access=granted";

for (const roads of [undefined, { recover: true }]) {
  test(`a framed callback with no flow answers its parent the failed word, never the sign-in (roads ${JSON.stringify(roads ?? {})})`, async () => {
    const send = await rig(roads);
    const res = await send(LOST, { "sec-fetch-dest": "iframe" });
    assert.equal(res.status, 200, `answered ${res.status} ${res.headers.get("location") ?? ""}`);
    assert.equal(res.headers.get("location"), null);
    const body = await res.text();
    assert.ok(body.includes(POPUP_FAILED_TYPE), "the failed word");
    assert.ok(body.includes('data-to="parent"') || body.includes("parent"), "told to the frame's parent");
  });
}

test("a full-page callback with no flow still restarts the sign-in", async () => {
  const send = await rig();
  const res = await send(LOST, { "sec-fetch-dest": "document" });
  assert.equal(res.status, 303);
  assert.match(res.headers.get("location"), /\/auth\/memberspark\/sign-in/);
});
