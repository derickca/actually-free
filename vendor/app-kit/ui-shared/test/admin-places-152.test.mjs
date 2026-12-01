// app-kit #152 (owner ruling 2026-11-30, agents-policy DECISIONS.md "the account icon opens a menu
// only for people with admin places"; AK-1a): the app passes the signed-in person's admin places;
// none is the plain account link, some is a menu of Account first, then each place, no sign-out.
import test from "node:test";
import assert from "node:assert/strict";
import { accountItems } from "../index.js";

const places = [{ name: "Ops", href: "/ops" }, { name: "Admin <more>", href: "/admin" }];

test("accountItems: Account first, then each place by name in the order given; empty list is Account alone", () => {
  assert.deepEqual(accountItems({ adminPlaces: places }), [{ href: "/account", label: "Account" }, { href: "/ops", label: "Ops" }, { href: "/admin", label: "Admin <more>" }]);
  assert.deepEqual(accountItems({ adminPlaces: [], accountHref: "/me", accountLabel: "Mon compte" }), [{ href: "/me", label: "Account" }], "#163: the row is always Account");
  assert.deepEqual(accountItems({}), [{ href: "/account", label: "Account" }]);
});

test("accountItems: a malformed place or any sign-out is refused", () => {
  assert.throws(() => accountItems({ adminPlaces: [{ name: "", href: "/x" }] }), /name/);
  assert.throws(() => accountItems({ adminPlaces: [{ name: "Ops" }] }), /href/);
  assert.throws(() => accountItems({ adminPlaces: "ops" }), /list/);
  assert.throws(() => accountItems({ adminPlaces: [{ name: "Sign out", href: "/x" }] }), /Sign out/);
  assert.throws(() => accountItems({ adminPlaces: [{ name: "Leave", href: "/logout" }] }), /Sign out/);
});
