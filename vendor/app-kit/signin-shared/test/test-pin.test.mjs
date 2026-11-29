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

test("buildPin records every file in each kit, plus signin-shared, and none of the product code", () => {
  const { root, rec } = pinned();
  try {
    assert.deepEqual(Object.keys(rec.files).sort(), [
      "kit/services/mail.js",
      "kit/signin-memberspark/memberspark.js",
      "kit/signin-memberspark/test/a.test.mjs",
      "kit/signin-shared/test-pin.mjs",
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
  const root = app({ "signin-memberspark/memberspark.js": "x\n", "signin-shared/test-pin.mjs": "y\n" });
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
    assert.equal(Object.keys(rec.files).length, 4);
    assert.equal(run([root]).status, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
