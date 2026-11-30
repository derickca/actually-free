// Refusal pages (spec 01 "Refusal pages"): every refusal carries a reason
// code, never text; one chooser maps a code to a page and the product
// supplies only the words.
import test from "node:test";
import assert from "node:assert/strict";
import { REFUSAL_CODES, refusalPages } from "../refusals.js";

const WORDS = Object.fromEntries(REFUSAL_CODES.map((c) => [c, { title: `Title ${c}`, body: `Body ${c}` }]));

test("the codes are exactly the spec's nine", () => {
  assert.deepEqual(REFUSAL_CODES, ["cancelled", "failed", "no_flow", "expired", "suspended", "not_allowed", "needs_fresh_sign_in", "shared_device_refused", "unavailable"]);
  assert.ok(Object.isFrozen(REFUSAL_CODES));
});

test("the chooser refuses words that miss a code, so a product cannot leave a code wordless", () => {
  const { expired, ...short } = WORDS;
  assert.throws(() => refusalPages(short), /expired/);
  assert.throws(() => refusalPages({ ...WORDS, nonsense: { title: "x", body: "y" } }), /unknown/);
  assert.throws(() => refusalPages({ ...WORDS, failed: { title: "only a title" } }), /failed/);
});

test("each code gets its page, in the product's words, with the code carried as data", async () => {
  const page = refusalPages(WORDS);
  for (const code of REFUSAL_CODES) {
    const r = page(code);
    assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(r.headers.get("x-refusal-code"), code);
    const html = await r.text();
    assert.match(html, new RegExp(`data-reason="${code}"`));
    assert.match(html, new RegExp(`Title ${code}`));
    assert.match(html, new RegExp(`Body ${code}`));
  }
});

test("the status follows the code", () => {
  const page = refusalPages(WORDS);
  assert.equal(page("not_allowed").status, 403);
  assert.equal(page("suspended").status, 403);
  assert.equal(page("unavailable").status, 503);
  assert.equal(page("needs_fresh_sign_in").status, 401);
  assert.equal(page("cancelled").status, 400);
});

test("a code outside the list is a programming error, not a page", () => {
  const page = refusalPages(WORDS);
  assert.throws(() => page("Sign-in failed: token expired"), /refusal code/);
});

test("the product's words are escaped", async () => {
  const page = refusalPages({ ...WORDS, failed: { title: "<b>", body: "a & \"b\"" } });
  const html = await page("failed").text();
  assert.match(html, /&lt;b&gt;/);
  assert.match(html, /a &amp; &quot;b&quot;/);
  assert.doesNotMatch(html, /<b>/);
});

test("a refusal page carries no script at all", async () => {
  const html = await refusalPages(WORDS)("expired").text();
  assert.doesNotMatch(html, /<script|\son\w+=/i);
});

// #68: a product shows the kit's words in its own look.
test("a page shell renders the refusal in the product's look; the code and status stay the kit's", async () => {
  const seen = [];
  const shell = (title, main, info) => { seen.push({ title, info }); return `<!doctype html><html><body class="product"><header>Product</header>${main}</body></html>`; };
  const res = refusalPages(WORDS, { shell })("suspended");
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("x-refusal-code"), "suspended");
  const html = await res.text();
  assert.match(html, /<body class="product"><header>Product<\/header><main data-reason="suspended"><h1>Title suspended<\/h1>/);
  assert.deepEqual(seen, [{ title: "Title suspended", info: { kind: "refusal", status: 403, code: "suspended" } }]);
  assert.throws(() => refusalPages(WORDS, { shell: "not a function" }), /shell/);
});
