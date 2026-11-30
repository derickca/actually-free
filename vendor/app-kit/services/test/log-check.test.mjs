// services/log-check.mjs: the deploy-time check of logging.json, the audit
// queue producer and the daily planted cron line (app-kit #151).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkDeploy } from "../log-check.mjs";

const SCRIPT = fileURLToPath(new URL("../log-check.mjs", import.meta.url));
const LOGGING = JSON.stringify({ signatures: ["order.failed"], actions: { "sign-in": "personal" } });
const TOML = `name = "app"
[triggers]
crons = ["17 9 * * *"]

[[queues.producers]]
binding = "AUDIT"
queue = "audit-example-app"
`;
const JSONC = `{
  // the app
  "name": "app",
  "triggers": { "crons": ["17 9 * * *"] },
  "queues": { "producers": [{ "binding": "AUDIT", "queue": "audit-example-app" }] }
}`;
const ok = (over = {}) => checkDeploy({ product: "example-app", logging: LOGGING, wrangler: TOML, format: "toml", ...over });

test("a good logging.json, queue producer and daily cron pass, in toml and jsonc", () => {
  assert.deepEqual(ok(), []);
  assert.deepEqual(ok({ wrangler: JSONC, format: "jsonc" }), []);
});

test("logging.json: not JSON, a bad audience, a bad signature list", () => {
  assert.match(ok({ logging: "{nope" })[0], /logging\.json/);
  assert.match(ok({ logging: JSON.stringify({ signatures: [], actions: { x: "everyone" } }) })[0], /actions/);
  assert.match(ok({ logging: JSON.stringify({ signatures: [1], actions: {} }) })[0], /signatures/);
  assert.match(ok({ logging: JSON.stringify({ signatures: ["a", "a"], actions: {} }) })[0], /twice/);
});

test("the queue producer must be audit-<product>", () => {
  assert.match(ok({ wrangler: TOML.replace("audit-example-app", "audit-other") })[0], /audit-example-app/);
  assert.match(ok({ wrangler: TOML.replace("[[queues.producers]]", "[[queues.consumers]]") })[0], /audit-example-app/);
  assert.match(ok({ wrangler: JSONC.replace("audit-example-app", "audit-other"), format: "jsonc" })[0], /audit-example-app/);
});

test("a daily cron line is required: none, hourly, or weekly do not count", () => {
  for (const cron of ["", '"*/5 * * * *"', '"0 * * * *"', '"0 9 * * 1"', '"0 9 1 * *"']) {
    const out = ok({ wrangler: TOML.replace('"17 9 * * *"', cron) });
    assert.equal(out.length, 1, cron);
    assert.match(out[0], /daily cron/, cron);
  }
});

test("with source files named, one must call log.planted()", () => {
  assert.deepEqual(ok({ sources: [{ name: "worker.js", text: "async scheduled(){ await svc.log.planted(); }" }] }), []);
  assert.match(ok({ sources: [{ name: "worker.js", text: "export default {}" }] })[0], /planted/);
});

test("the command exits 0 clean, 1 with every problem listed, 2 on a bad command line", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "logcheck-"));
  writeFileSync(path.join(dir, "logging.json"), LOGGING);
  writeFileSync(path.join(dir, "wrangler.toml"), TOML);
  const run = (...extra) => spawnSync(process.execPath, [SCRIPT, "--product", "example-app", "--logging", path.join(dir, "logging.json"), "--wrangler", path.join(dir, "wrangler.toml"), ...extra], { encoding: "utf8" });
  assert.equal(run().status, 0);
  writeFileSync(path.join(dir, "wrangler.toml"), "name = 'app'\n");
  const bad = run();
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /audit-example-app/);
  assert.match(bad.stderr, /daily cron/);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});
