// app-kit pin check (spec 01 "The pin record").
//
// An app copies app-kit's kit folders at one commit and records them in
// app-kit.pin.json at its root:
//
//   { "commit": "<sha>", "pinned_on": "<date>", "kits": ["signin-memberspark", "services"],
//     "files": { "<copied path>": "<sha256>" } }
//
// Paths are relative to the app root, with forward slashes. Each hash is
// the sha256 of the file after CRLF is turned into LF, so a checkout that
// changed only line endings still matches. signin-shared is pinned with
// any signin-* kit, since both sign-in kits are built on it; ui-shared
// with any other ui-* kit, for the same reason (app-kit #81); and agents
// and membership/ with signin-memberspark, which loads them.
//
//   node signin-shared/test-pin.mjs [appRoot]
//     exit 0: every copied file matches; 1: a file is changed, extra or
//     missing; 2: the check could not run (no record, bad record).
//   node signin-shared/test-pin.mjs --write --commit <sha> --kits a,b [appRoot]
//     writes the record for the copy as it stands.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PIN_FILE = "app-kit.pin.json";
const SKIP_DIRS = new Set(["node_modules", ".git"]);

export function hashFile(abs) {
  const bytes = readFileSync(abs);
  const lf = [];
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a) continue;
    lf.push(bytes[i]);
  }
  return createHash("sha256").update(Buffer.from(lf)).digest("hex");
}

function posix(p) {
  return p.split(path.sep).join("/");
}

function pinnedKits(kits) {
  const all = [...kits];
  if (kits.some((k) => k.startsWith("signin-")) && !all.includes("signin-shared")) all.push("signin-shared");
  // signin-memberspark imports membership/ (app-kit Spec 2).
  if (kits.includes("signin-memberspark") && !all.includes("membership")) all.push("membership");
  if (kits.includes("signin-memberspark") && !all.includes("agents")) all.push("agents");
  // signin-memberspark re-exports the initials from ui-memberspark/ (app-kit #83).
  if (kits.includes("signin-memberspark") && !all.includes("ui-memberspark")) all.push("ui-memberspark");
  if (all.some((k) => k.startsWith("ui-")) && !all.includes("ui-shared")) all.push("ui-shared");
  return all;
}

function filesUnder(root, relDir) {
  const out = [];
  (function walk(rel) {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) walk(r);
      else if (e.name !== PIN_FILE) out.push(r);
    }
  })(relDir);
  return out;
}

// Every folder in the app named `name`, outside node_modules and .git.
function findKitDirs(root, name) {
  const found = [];
  (function walk(rel) {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue;
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.name === name) found.push(r);
      else walk(r);
    }
  })("");
  return found;
}

// The kit folder a recorded path belongs to: the path up to its `name` segment.
function kitDirOf(file, name) {
  const parts = file.split("/");
  const i = parts.indexOf(name);
  return i < 0 || i === parts.length - 1 ? null : parts.slice(0, i + 1).join("/");
}

export function buildPin(root, { commit, pinned_on, kits }) {
  const files = {};
  for (const name of pinnedKits(kits)) {
    const dirs = findKitDirs(root, name);
    if (dirs.length === 0) throw new Error(`no ${name}/ folder under ${root}`);
    if (dirs.length > 1) throw new Error(`more than one ${name}/ folder: ${dirs.join(", ")}`);
    for (const f of filesUnder(root, dirs[0]).sort()) files[f] = hashFile(path.join(root, f));
  }
  return { commit, pinned_on, kits: [...kits], files };
}

export function readPin(root) {
  const rec = JSON.parse(readFileSync(path.join(root, PIN_FILE), "utf8"));
  if (!Array.isArray(rec.kits) || rec.kits.length === 0) throw new Error(`${PIN_FILE}: kits must be a non-empty list`);
  if (!rec.files || typeof rec.files !== "object") throw new Error(`${PIN_FILE}: files must be an object`);
  return rec;
}

export function checkPin(root, rec = readPin(root)) {
  const recorded = Object.keys(rec.files);
  const changed = [];
  const missing = [];
  const extra = [];
  const dirs = new Set();
  for (const name of pinnedKits(rec.kits)) {
    const mine = new Set(recorded.map((f) => kitDirOf(f, name)).filter(Boolean));
    if (mine.size === 0) missing.push(name + "/");
    for (const d of mine) dirs.add(d);
  }
  for (const f of recorded) {
    const abs = path.join(root, f);
    if (!existsSync(abs)) missing.push(f);
    else if (hashFile(abs) !== rec.files[f]) changed.push(f);
  }
  for (const d of dirs) {
    if (!existsSync(path.join(root, d))) continue;
    for (const f of filesUnder(root, d)) if (!(f in rec.files)) extra.push(f);
  }
  changed.sort();
  missing.sort();
  extra.sort();
  return { ok: changed.length + missing.length + extra.length === 0, changed, extra, missing };
}

function main(argv) {
  const args = [...argv];
  const take = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    const [, v] = args.splice(i, 2);
    return v;
  };
  const write = args.includes("--write");
  if (write) args.splice(args.indexOf("--write"), 1);
  const commit = take("--commit");
  const kits = take("--kits");
  const root = path.resolve(args[0] ?? process.cwd());

  if (write) {
    if (!/^[0-9a-f]{40}$/.test(commit ?? "") || !kits) {
      console.error("--write needs --commit <40-hex sha> and --kits a,b");
      return 2;
    }
    const rec = buildPin(root, { commit, pinned_on: new Date().toISOString().slice(0, 10), kits: kits.split(",") });
    writeFileSync(path.join(root, PIN_FILE), JSON.stringify(rec, null, 2) + "\n");
    console.log(`wrote ${PIN_FILE}: ${Object.keys(rec.files).length} files at ${commit}`);
    return 0;
  }

  let result;
  try {
    result = checkPin(root);
  } catch (e) {
    console.error(`pin check could not run: ${e.message}`);
    return 2;
  }
  if (result.ok) {
    console.log(`pin ok: ${PIN_FILE} matches the copy`);
    return 0;
  }
  for (const f of result.changed) console.log(`changed: ${f}`);
  for (const f of result.extra) console.log(`extra: ${f}`);
  for (const f of result.missing) console.log(`missing: ${f}`);
  console.log("pin FAILED: the app-kit copy is never edited; re-copy it at a pinned commit");
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
