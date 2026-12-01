// app-kit #87: MemberSpark's own header places its Account control by
// its own classes (ms-icon-btn, the row's shortcut class, the unknown
// state of MemberSpark #1043), so the kit's controls take the app's
// classes after their own, escaped, and the kit's stay first.
import test from "node:test";
import assert from "node:assert/strict";
import { accountSignedOutHtml, accountSignedInHtml } from "../index.js";

test("signed out: the app's classes follow the kit's own", () => {
  assert.match(accountSignedOutHtml({ className: "ms-icon-btn ms-header__shortcut ms-account--unknown" }),
    /^<a class="ms-account ms-icon-btn ms-header__shortcut ms-account--unknown" href="\/account" aria-label="Sign in" data-ak-ui data-ak-account-signin data-ms-account-out>/);
  assert.match(accountSignedOutHtml({ className: 'x" onclick="y' }), /^<a class="ms-account x&quot; onclick=&quot;y" /);
  assert.match(accountSignedOutHtml(), /^<a class="ms-account" href=/, "no class added when none is given");
});

test("signed in: the app's classes follow the kit's own", () => {
  assert.match(accountSignedInHtml({ letters: "TP", combo: "Contour", className: "ms-icon-btn ms-header__shortcut--row2", prefix: "hdr1" }),
    /^<a class="ms-account ms-account--in ms-icon-btn ms-header__shortcut--row2" href="\/account" aria-label="TP, Account" data-ak-ui data-ms-account-in><svg /);
  assert.match(accountSignedInHtml({ letters: "TP", combo: "Contour", className: "<b>" }), /^<a class="ms-account ms-account--in &lt;b&gt;" /);
  assert.match(accountSignedInHtml({ letters: "TP", combo: "Contour" }), /^<a class="ms-account ms-account--in" href=/);
});
