// services: every call init hands an app is listed in the README with its
// fields (spec 01, "Each call is listed with its fields in the kit README"),
// and the folder stands alone, importing nothing outside itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { init } from "../index.js";

const DIR = new URL("../", import.meta.url);
const README = readFileSync(new URL("README.md", DIR), "utf8");

test("the README lists every call with its fields", () => {
  const svc = init({
    product: "example-app",
    mail: { key: "k", from: "a@example.test", senderName: "A", mailingAddress: "B", feedbackUrl: "https://example.test/f" },
    feedback: { key: "k" }, stats: { key: "k" },
    search: { key: "k", host: "example.test", db: { prepare() {} }, problem() {} },
    log: { logging: { signatures: [], actions: {} }, queue: { send() {} } },
  });
  const calls = [];
  for (const [block, value] of Object.entries(svc)) {
    if (typeof value === "object") for (const name of Object.keys(value)) calls.push(`${block}.${name}`);
  }
  assert.ok(calls.length >= 10);
  for (const call of calls) assert.match(README, new RegExp("^### `" + call.replace(".", "\\.") + "\\(", "m"), call);
});

test("services imports nothing outside its own folder", () => {
  for (const name of readdirSync(DIR).filter((n) => n.endsWith(".js"))) {
    const src = readFileSync(new URL(name, DIR), "utf8");
    for (const [, from] of src.matchAll(/from\s+"([^"]+)"/g)) assert.match(from, /^\.\/[^/]+\.js$/, `${name} imports ${from}`);
  }
});
