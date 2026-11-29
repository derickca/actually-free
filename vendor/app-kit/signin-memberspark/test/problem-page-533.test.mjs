// #533: the shared problem page apologised for faults that are
// not ours. It answered every callback failure with "Something
// went wrong on our side, not yours. We're looking into the
// problem for you." — the wording #418 removed — including the
// failures whose own reason says the answer never was a valid
// return: iss-mismatch (the answer did not come from
// MemberSpark), state-mismatch (the answer belongs to no
// standing journey), token-invalid (the answer could not be
// checked as MemberSpark's). For those, no fault of ours
// happened and nobody is looking into anything. A product's
// catch already holds the reason — GrabASpot carries it in its
// x-sign-in-reason header (#709), derived from the kit's own
// refusal messages — so the page now takes the reason and says
// the true thing per reason. The apology stays, word for word,
// for the failures that genuinely are the centre's or the
// product's (a code exchange the door refused or could not
// answer), for an unknown reason, and when no reason is handed
// in at all — the standing page every adopter already serves.
// Run: node --test kit/test/problem-page-533.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { signInProblemPage } from "../memberspark.js";

const PRODUCT = "https://product.example.test";
const APOLOGY = "Something went wrong on our side, not yours. We're looking into the problem for you.";
const STANDING_PAGE =
  "<!doctype html><title>We couldn't sign you in</title>" +
  "<h1>We couldn't sign you in</h1>" +
  "<p>" + APOLOGY + "</p>" +
  '<p><a href="https://product.example.test/">TestProduct</a></p>';

const page = (reason) =>
  signInProblemPage({ productName: "TestProduct", homeUrl: PRODUCT + "/", reason });

// The ruled pattern, whatever the words: the page's shape does
// not change with the reason — the same title, exactly one
// action carrying the product's name alone to its home, no
// "Try again", no reference.
function assertRuledShape(pageHtml) {
  assert.match(pageHtml, /<title>We couldn't sign you in<\/title>/);
  assert.match(pageHtml, /<h1>We couldn't sign you in<\/h1>/);
  assert.equal((pageHtml.match(/<a /g) || []).length, 1, "the page carries exactly one action");
  assert.match(pageHtml, /<a href="https:\/\/product\.example\.test\/">TestProduct<\/a>/);
  assert.doesNotMatch(pageHtml, /Try again|Reference:/);
}

function assertNotOurs(pageHtml, statement) {
  assertRuledShape(pageHtml);
  assert.match(pageHtml, new RegExp(statement.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(pageHtml, /Something went wrong on our side/,
    "no apology where the fault is not ours");
  assert.doesNotMatch(pageHtml, /looking into/,
    "no promise to look into a problem that is not ours");
}

test("iss-mismatch: the answer did not come from MemberSpark — no apology, no promise", () => {
  assertNotOurs(page("iss-mismatch"),
    "The answer that came back did not come from MemberSpark, so it could not sign you in. Nothing has gone wrong on our side.");
});

test("state-mismatch: the answer belongs to no standing journey — no apology, no promise", () => {
  assertNotOurs(page("state-mismatch"),
    "The answer that came back does not belong to a sign-in journey standing on this browser, so it could not sign you in. Nothing has gone wrong on our side.");
});

test("token-invalid: the answer could not be checked as MemberSpark's — no apology, no promise", () => {
  assertNotOurs(page("token-invalid"),
    "The answer that came back could not be checked as MemberSpark's, so it could not sign you in. Nothing has gone wrong on our side.");
});

test("flow-missing: the expired journey, stated plainly — no apology, no promise", () => {
  assertNotOurs(page("flow-missing"),
    "No sign-in journey stands on this browser, so this answer could not sign you in. A journey stands only a short while. Head to the product and sign in from there.");
});

test("exchange-503: the centre could not answer the exchange — the apology stands", () => {
  const pageHtml = page("exchange-503");
  assertRuledShape(pageHtml);
  assert.match(pageHtml, /Something went wrong on our side, not yours\./);
  assert.match(pageHtml, /We're looking into the problem for you\./);
  assert.equal(pageHtml, STANDING_PAGE, "a genuine failure keeps the standing page, word for word");
});

test("exchange-401: the door refused the product's own exchange — the apology stands", () => {
  const pageHtml = page("exchange-401");
  assertRuledShape(pageHtml);
  assert.match(pageHtml, /Something went wrong on our side, not yours\./);
  assert.match(pageHtml, /We're looking into the problem for you\./);
  assert.equal(pageHtml, STANDING_PAGE);
});

test("an unknown reason keeps the standing page, word for word", () => {
  assert.equal(page("some-future-reason"), STANDING_PAGE);
});

test("no reason handed in keeps the standing page, word for word", () => {
  assert.equal(
    signInProblemPage({ productName: "TestProduct", homeUrl: PRODUCT + "/" }),
    STANDING_PAGE);
});
