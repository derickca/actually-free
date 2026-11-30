// signin-shared/test-pin.mjs (spec "The pin record"): LF-normalised
// sha256, fails on a changed, extra or missing file, and ignores the pin
// record itself. Each test builds a throwaway app in a temp folder.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { hashFile, buildPin, checkPin, PIN_FILE } from "../test-pin.mjs";

const SCRIPT = fileURLToPath(new URL("../test-pin.mjs", import.meta.url));

function app(files) {
  const root = mkdtempSync(path.join(tmpdir(), "app-kit-pin-"));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), body);
  }
  return root;
}

const KITFILES = {
  "kit/signin-memberspark/memberspark.js": "export const a = 1;\n",
  "kit/signin-memberspark/test/a.test.mjs": "// t\n",
  "kit/signin-shared/test-pin.mjs": "// pin\n",
  "kit/agents/agents.js": "// agents\n",
  "kit/membership/membership.js": "// membership\n",
  "kit/ui-memberspark/initials.js": "// initials\n",
  "kit/ui-shared/account-control.js": "// shared\n",
  "kit/services/mail.js": "// mail\n",
  "src/app.js": "// the product code, never pinned\n",
};

function pinned(files = KITFILES) {
  const root = app(files);
  const rec = buildPin(root, { commit: "a".repeat(40), pinned_on: "2026-11-29", kits: ["signin-memberspark", "services"] });
  writeFileSync(path.join(root, PIN_FILE), JSON.stringify(rec, null, 2) + "\n");
  return { root, rec };
}

function run(args) {
  try {
    return { status: 0, out: execFileSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", stdio: "pipe" }) };
  } catch (e) {
    return { status: e.status, out: String(e.stdout) + String(e.stderr) };
  }
}

test("hashFile normalises CRLF to LF before hashing", () => {
  const root = app({ "lf.txt": "a\nb\n", "crlf.txt": "a\r\nb\r\n" });
  try {
    const want = createHash("sha256").update("a\nb\n").digest("hex");
    assert.equal(hashFile(path.join(root, "lf.txt")), want);
    assert.equal(hashFile(path.join(root, "crlf.txt")), want);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("buildPin records every file in each kit, plus signin-shared, membership, agents, ui-memberspark and ui-shared, and none of the product code", () => {
  const { root, rec } = pinned();
  try {
    assert.deepEqual(Object.keys(rec.files).sort(), [
      "kit/agents/agents.js",
      "kit/membership/membership.js",
      "kit/services/mail.js",
      "kit/signin-memberspark/memberspark.js",
      "kit/signin-memberspark/test/a.test.mjs",
      "kit/signin-shared/test-pin.mjs",
      "kit/ui-memberspark/initials.js",
      "kit/ui-shared/account-control.js",
    ]);
    assert.deepEqual(rec.kits, ["signin-memberspark", "services"]);
    assert.equal(rec.commit, "a".repeat(40));
    assert.equal(rec.pinned_on, "2026-11-29");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an untouched copy passes", () => {
  const { root } = pinned();
  try { assert.deepEqual(checkPin(root), { ok: true, changed: [], extra: [], missing: [] }); }
  finally { rmSync(root, { recursive: true, force: true }); }
});

test("a copy that only changed line endings still passes", () => {
  const { root } = pinned();
  try {
    writeFileSync(path.join(root, "kit/services/mail.js"), "// mail\r\n");
    assert.equal(checkPin(root).ok, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a changed file fails", () => {
  const { root } = pinned();
  try {
    writeFileSync(path.join(root, "kit/signin-memberspark/memberspark.js"), "export const a = 2;\n");
    const r = checkPin(root);
    assert.equal(r.ok, false);
    assert.deepEqual(r.changed, ["kit/signin-memberspark/memberspark.js"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an extra file inside a kit fails", () => {
  const { root } = pinned();
  try {
    writeFileSync(path.join(root, "kit/signin-shared/local-patch.js"), "// no\n");
    const r = checkPin(root);
    assert.equal(r.ok, false);
    assert.deepEqual(r.extra, ["kit/signin-shared/local-patch.js"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a missing file fails", () => {
  const { root } = pinned();
  try {
    rmSync(path.join(root, "kit/signin-memberspark/test/a.test.mjs"));
    const r = checkPin(root);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missing, ["kit/signin-memberspark/test/a.test.mjs"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// signin-memberspark loads agents/agents.js (Spec 2, "agents/"), so a
// copy of it carries agents/ beside it, as every signin-* kit carries
// signin-shared.
test("signin-memberspark is pinned with agents/, and a copy without it fails as missing", () => {
  const { root, rec } = pinned();
  try {
    assert.ok(rec.files["kit/agents/agents.js"], "agents/ is recorded");
    const bare = { ...rec, files: Object.fromEntries(Object.entries(rec.files).filter(([f]) => !f.startsWith("kit/agents/"))) };
    rmSync(path.join(root, "kit/agents"), { recursive: true, force: true });
    const r = checkPin(root, bare);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missing, ["agents/"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a kit named in kits with no copied files fails as missing", () => {
  const { root } = pinned();
  try {
    const rec = JSON.parse(readFileSync(path.join(root, PIN_FILE), "utf8"));
    rec.kits.push("signin-local");
    writeFileSync(path.join(root, PIN_FILE), JSON.stringify(rec));
    const r = checkPin(root);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missing, ["signin-local/"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the pin record is excluded even when one sits inside a kit folder", () => {
  const root = app({ "signin-memberspark/memberspark.js": "x\n", "signin-shared/test-pin.mjs": "y\n", "membership/membership.js": "z\n", "agents/agents.js": "z\n", "ui-memberspark/initials.js": "i\n", "ui-shared/account-control.js": "c\n" });
  try {
    writeFileSync(path.join(root, "signin-memberspark", PIN_FILE), "{}");
    const rec = buildPin(root, { commit: "b".repeat(40), pinned_on: "2026-11-29", kits: ["signin-memberspark"] });
    writeFileSync(path.join(root, PIN_FILE), JSON.stringify(rec));
    assert.equal(rec.files["signin-memberspark/" + PIN_FILE], undefined);
    assert.equal(checkPin(root).ok, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the command line exits 0 on a clean copy, 1 naming the file on a changed one", () => {
  const { root } = pinned();
  try {
    const clean = run([root]);
    assert.equal(clean.status, 0);
    assert.match(clean.out, /pin ok/);
    writeFileSync(path.join(root, "kit/services/mail.js"), "// edited\n");
    const dirty = run([root]);
    assert.equal(dirty.status, 1);
    assert.match(dirty.out, /changed: kit\/services\/mail\.js/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a missing pin record exits 2, not a pass", () => {
  const root = app({ "src/app.js": "x\n" });
  try { assert.equal(run([root]).status, 2); }
  finally { rmSync(root, { recursive: true, force: true }); }
});

test("--write writes a record that then checks clean", () => {
  const root = app(KITFILES);
  try {
    const w = run(["--write", "--commit", "c".repeat(40), "--kits", "signin-memberspark,services", root]);
    assert.equal(w.status, 0, w.out);
    const rec = JSON.parse(readFileSync(path.join(root, PIN_FILE), "utf8"));
    assert.equal(rec.commit, "c".repeat(40));
    assert.match(rec.pinned_on, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(Object.keys(rec.files).length, 8);
    assert.equal(run([root]).status, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// app-kit #21 (Spec 2): signin-memberspark imports membership/, so a pin
// of signin-memberspark carries membership/ the way it carries
// signin-shared, and a copy without it fails as missing.
test("a pin of signin-memberspark carries membership/ too, and fails without it", () => {
  const root = app({ "signin-memberspark/memberspark.js": "x\n", "signin-shared/test-pin.mjs": "y\n", "membership/membership.js": "z\n", "agents/agents.js": "a\n", "ui-memberspark/initials.js": "i\n", "ui-shared/account-control.js": "c\n" });
  try {
    const rec = buildPin(root, { commit: "c".repeat(40), pinned_on: "2026-11-29", kits: ["signin-memberspark"] });
    assert.equal(typeof rec.files["membership/membership.js"], "string");
    writeFileSync(path.join(root, PIN_FILE), JSON.stringify(rec));
    assert.equal(checkPin(root).ok, true);
    rmSync(path.join(root, "membership"), { recursive: true, force: true });
    const r = checkPin(root);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missing, ["membership/membership.js"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a pin of signin-local alone does not ask for membership/", () => {
  const root = app({ "signin-local/local.js": "x\n", "signin-shared/test-pin.mjs": "y\n" });
  try {
    const rec = buildPin(root, { commit: "d".repeat(40), pinned_on: "2026-11-29", kits: ["signin-local"] });
    writeFileSync(path.join(root, PIN_FILE), JSON.stringify(rec));
    assert.equal(checkPin(root).ok, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("buildPin records ui-shared with any ui-* kit (app-kit #81)", () => {
  const root = app({ "kit/ui-local/control.js": "// local\n", "kit/ui-shared/account-control.js": "// shared\n", "kit/signin-shared/test-pin.mjs": "// pin\n" });
  try {
    const rec = buildPin(root, { commit: "b".repeat(40), pinned_on: "2026-11-29", kits: ["ui-local"] });
    assert.deepEqual(Object.keys(rec.files).sort(), ["kit/signin-shared/test-pin.mjs", "kit/ui-local/control.js", "kit/ui-shared/account-control.js"]);
    assert.deepEqual(rec.kits, ["ui-local"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("buildPin records ui-memberspark and ui-shared with signin-memberspark, which draws its initials from them (app-kit #83)", () => {
  const root = app({
    "kit/signin-memberspark/memberspark.js": "x\n", "kit/signin-shared/s.js": "s\n", "kit/membership/m.js": "m\n", "kit/agents/a.js": "a\n",
    "kit/ui-memberspark/initials.js": "i\n", "kit/ui-shared/account-control.js": "c\n",
  });
  try {
    const rec = buildPin(root, { commit: "c".repeat(40), pinned_on: "2026-11-29", kits: ["signin-memberspark"] });
    assert.ok("kit/ui-memberspark/initials.js" in rec.files);
    assert.ok("kit/ui-shared/account-control.js" in rec.files);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// app-kit #102, #105: an app's own folder named like a kit (a Pages
// route functions/api/ops, an operations book ops/, Claude Code's
// .claude/agents, assets/images/services) is not a kit copy. The kit
// folders are the ones that sit together under one kit root.
test("buildPin passes over an app's own folders named like a kit and pins the kit root's (app-kit #102, #105)", () => {
  const root = app({
    ...Object.fromEntries(Object.entries(KITFILES).map(([k, v]) => [k.replace(/^kit\//, "vendor/app-kit/"), v])),
    "vendor/app-kit/ops/ops.js": "// ops\n",
    "functions/api/ops/[[path]].js": "// the app's /api/ops route\n",
    "ops/runbook.md": "# the app's operations book\n",
    ".claude/agents/helper.md": "# a Claude Code subagent\n",
    "assets/images/services/hero.png": "png\n",
  });
  try {
    const rec = buildPin(root, { commit: "e".repeat(40), pinned_on: "2026-11-29", kits: ["signin-memberspark", "services", "ops"] });
    const files = Object.keys(rec.files);
    assert.ok(files.includes("vendor/app-kit/ops/ops.js"));
    assert.ok(files.includes("vendor/app-kit/agents/agents.js"));
    assert.ok(files.every((f) => f.startsWith("vendor/app-kit/")), files.join(", "));
    writeFileSync(path.join(root, PIN_FILE), JSON.stringify(rec));
    assert.equal(checkPin(root).ok, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a one-kit pin that cannot tell the kit's folder from the app's asks for the kit root, and takes it (app-kit #102)", () => {
  const root = app({ "vendor/app-kit/services/mail.js": "// mail\n", "vendor/app-kit/signin-shared/test-pin.mjs": "// pin\n", "assets/images/services/hero.png": "png\n" });
  try {
    assert.throws(() => buildPin(root, { commit: "e".repeat(40), pinned_on: "2026-11-29", kits: ["services"] }), /more than one services\/ folder.*--kit-root/);
    const rec = buildPin(root, { commit: "e".repeat(40), pinned_on: "2026-11-29", kits: ["services"], kitRoot: "vendor/app-kit" });
    assert.deepEqual(Object.keys(rec.files), ["vendor/app-kit/services/mail.js", "vendor/app-kit/signin-shared/test-pin.mjs"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--write run from the app's copy takes that copy as the kit root (app-kit #102, #105)", () => {
  const root = app({
    "vendor/app-kit/signin-shared/test-pin.mjs": readFileSync(SCRIPT, "utf8"),
    "vendor/app-kit/services/mail.js": "// mail\n",
    "vendor/app-kit/ops/ops.js": "// ops\n",
    "ops/runbook.md": "# the app's operations book\n",
    "assets/images/services/hero.png": "png\n",
  });
  try {
    const copy = path.join(root, "vendor/app-kit/signin-shared/test-pin.mjs");
    const w = execFileSync(process.execPath, [copy, "--write", "--commit", "f".repeat(40), "--kits", "ops", root], { encoding: "utf8" });
    assert.match(w, /wrote/);
    const rec = JSON.parse(readFileSync(path.join(root, PIN_FILE), "utf8"));
    assert.deepEqual(Object.keys(rec.files), ["vendor/app-kit/ops/ops.js", "vendor/app-kit/signin-shared/test-pin.mjs"]);
    const s = execFileSync(process.execPath, [copy, "--write", "--commit", "f".repeat(40), "--kits", "services", root], { encoding: "utf8" });
    assert.match(s, /wrote/);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(path.join(root, PIN_FILE), "utf8")).files), ["vendor/app-kit/services/mail.js", "vendor/app-kit/signin-shared/test-pin.mjs"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a services-only pin records the checker itself, signin-shared/test-pin.mjs, so an edit to it fails (app-kit #55, #61)", () => {
  const root = app({ "kit/services/mail.js": "// mail\n", "kit/signin-shared/test-pin.mjs": "// pin\n", "src/app.js": "// product\n" });
  try {
    const rec = buildPin(root, { commit: "a".repeat(40), pinned_on: "2026-11-29", kits: ["services"] });
    assert.deepEqual(Object.keys(rec.files).sort(), ["kit/services/mail.js", "kit/signin-shared/test-pin.mjs"]);
    assert.equal(checkPin(root, rec).ok, true);
    writeFileSync(path.join(root, "kit/signin-shared/test-pin.mjs"), "// edited\n");
    assert.deepEqual(checkPin(root, rec).changed, ["kit/signin-shared/test-pin.mjs"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a services-only record without the checker fails as missing; a copy without it cannot be pinned (app-kit #55, #61)", () => {
  const root = app({ "kit/services/mail.js": "// mail\n", "kit/signin-shared/test-pin.mjs": "// pin\n" });
  try {
    const rec = buildPin(root, { commit: "a".repeat(40), pinned_on: "2026-11-29", kits: ["services"] });
    delete rec.files["kit/signin-shared/test-pin.mjs"];
    const r = checkPin(root, rec);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missing, ["signin-shared/test-pin.mjs"]);
    rmSync(path.join(root, "kit/signin-shared"), { recursive: true });
    assert.throws(() => buildPin(root, { commit: "a".repeat(40), pinned_on: "2026-11-29", kits: ["services"] }), /signin-shared\/test-pin\.mjs/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("--write run from a services-only app's copy of the checker records it (app-kit #55, #61)", () => {
  const root = app({ "vendor/app-kit/services/mail.js": "// mail\n", "vendor/app-kit/signin-shared/test-pin.mjs": readFileSync(SCRIPT, "utf8") });
  try {
    const copy = path.join(root, "vendor/app-kit/signin-shared/test-pin.mjs");
    execFileSync(process.execPath, [copy, "--write", "--commit", "b".repeat(40), "--kits", "services", root], { encoding: "utf8", stdio: "pipe" });
    const rec = JSON.parse(readFileSync(path.join(root, PIN_FILE), "utf8"));
    assert.deepEqual(Object.keys(rec.files).sort(), ["vendor/app-kit/services/mail.js", "vendor/app-kit/signin-shared/test-pin.mjs"]);
    execFileSync(process.execPath, [copy, root], { encoding: "utf8", stdio: "pipe" });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the shop's shape writes its pin at the app root: an assets/images/services folder beside functions/vendor/app-kit (app-kit #59)", () => {
  const root = app({
    "functions/vendor/app-kit/signin-memberspark/memberspark.js": "x\n",
    "functions/vendor/app-kit/signin-shared/test-pin.mjs": readFileSync(SCRIPT, "utf8"),
    "functions/vendor/app-kit/membership/membership.js": "m\n",
    "functions/vendor/app-kit/agents/agents.js": "a\n",
    "functions/vendor/app-kit/ui-memberspark/initials.js": "i\n",
    "functions/vendor/app-kit/ui-shared/account-control.js": "c\n",
    "functions/vendor/app-kit/services/mail.js": "// mail\n",
    "assets/images/services/link.svg": "<svg/>\n",
  });
  try {
    const rec = buildPin(root, { commit: "c".repeat(40), pinned_on: "2026-11-29", kits: ["signin-memberspark", "services"] });
    assert.ok(Object.keys(rec.files).every((f) => f.startsWith("functions/vendor/app-kit/")));
    assert.ok("functions/vendor/app-kit/services/mail.js" in rec.files);
    writeFileSync(path.join(root, PIN_FILE), JSON.stringify(rec));
    assert.equal(checkPin(root).ok, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("FundingSpark's shape: --write from vendor/app-kit's copy passes over the app's own docs/agents (app-kit #59)", () => {
  const root = app({
    "vendor/app-kit/signin-memberspark/memberspark.js": "x\n",
    "vendor/app-kit/signin-shared/test-pin.mjs": readFileSync(SCRIPT, "utf8"),
    "vendor/app-kit/membership/membership.js": "m\n",
    "vendor/app-kit/agents/agents.js": "a\n",
    "vendor/app-kit/ui-memberspark/initials.js": "i\n",
    "vendor/app-kit/ui-shared/account-control.js": "c\n",
    "docs/agents/brief.md": "# the app's own\n",
  });
  try {
    const copy = path.join(root, "vendor/app-kit/signin-shared/test-pin.mjs");
    execFileSync(process.execPath, [copy, "--write", "--commit", "d".repeat(40), "--kits", "signin-memberspark", root], { encoding: "utf8", stdio: "pipe" });
    const rec = JSON.parse(readFileSync(path.join(root, PIN_FILE), "utf8"));
    assert.ok("vendor/app-kit/agents/agents.js" in rec.files);
    assert.equal(Object.keys(rec.files).some((f) => f.startsWith("docs/")), false);
    execFileSync(process.execPath, [copy, root], { encoding: "utf8", stdio: "pipe" });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("agents/ pins alone, with the checker and no sign-in kit (app-kit #137)", () => {
  const root = app({ "kit/agents/agents.js": "a\n", "kit/agents/test/centre.mjs": "c\n", "kit/signin-shared/test-pin.mjs": "// pin\n" });
  try {
    const rec = buildPin(root, { commit: "a".repeat(40), pinned_on: "2026-11-29", kits: ["agents"] });
    assert.deepEqual(Object.keys(rec.files).sort(), ["kit/agents/agents.js", "kit/agents/test/centre.mjs", "kit/signin-shared/test-pin.mjs"]);
    assert.equal(checkPin(root, rec).ok, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
