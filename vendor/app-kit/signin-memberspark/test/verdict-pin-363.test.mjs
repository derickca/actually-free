// #363: a standards verdict must name the kit commit it was proven
// against — and fail when the two diverge.
//
// Bridge Entry 149's principle: a verdict is a claim about a
// version; stated without the version, it is a claim about a day.
// A service that carries a CONFORMS verdict for a kit-carried shape
// records the verdict in its pin record (its PINNED.json) beside
// the kit commit the verdict was proven against, in a field named
// held_at_kit_commit. The service's own suite ties its copied files
// to its record; this check is the centre's half, the one a review
// runs before it repeats a service's verdict:
//
//   - a verdict that names no kit commit fails;
//   - a verdict whose named commit is not the record's pin fails —
//     the pin moved and the verdict was not re-proven, so the
//     verdict does not cover the kit the service now runs;
//   - where the record carries file hashes, each must be the hash
//     of that file at the named commit in this repo's history, so
//     a record cannot claim files its commit does not carry.
//
// A review runs it against a service's own record by naming the
// record's path:
//
//   PINNED_RECORD=/path/to/PINNED.json node --test kit/test/verdict-pin-363.test.mjs
//
// The record-internal checks (the verdict's commit against the
// pin) run anywhere. The hash checks read this repo's git history
// and skip where that history does not stand — in a product's own
// copy of the kit, for instance, where the service's own suite is
// the check that runs.
// Run: node --test kit/test/verdict-pin-363.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), "../..");

function historyStands(commit) {
  try {
    execFileSync("git", ["cat-file", "-e", `${commit}^{commit}`],
      { cwd: REPO_ROOT, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function kitHashAt(commit, relPath) {
  try {
    const bytes = execFileSync("git", ["show", `${commit}:kit/${relPath}`],
      { cwd: REPO_ROOT, maxBuffer: 16 << 20 });
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    return null;
  }
}

// The check itself. kitHashAt is handed in so the record-internal
// half can be exercised without a git history standing behind it.
export function verdictPinProblems(record, hashAt) {
  const problems = [];
  const conformance = record?.conformance;
  if (conformance && conformance.verdict) {
    const held = conformance.held_at_kit_commit;
    if (!held) {
      problems.push(
        "the record carries a verdict but names no kit commit it was " +
        "proven against (conformance.held_at_kit_commit is missing)");
    } else if (record.commit && held !== record.commit) {
      problems.push(
        `the pin stands at ${record.commit} but the verdict was proven ` +
        `against ${held} — the verdict does not cover the pinned kit ` +
        "until it is re-proven");
    }
  }
  if (hashAt && record?.sha256) {
    for (const [relPath, expected] of Object.entries(record.sha256)) {
      const actual = hashAt(record.commit, relPath);
      if (actual === null) {
        problems.push(
          `the pinned commit ${record.commit} is not in this repo's ` +
          `history, or carries no kit/${relPath}`);
      } else if (actual !== expected) {
        problems.push(
          `kit/${relPath} at the pinned commit hashes to ${actual}, ` +
          `not the record's ${expected} — the record and the pin disagree`);
      }
    }
  }
  return problems;
}

const PIN_21C8050 = "21c805049838ebf87718610b8653dae16db83014";
const KIT_HEAD_540056D = "540056d7ceba9024ddc5f230011d6c9aaa0df1dd";

// The standing example's shape: FundingSpark's worker/kit/PINNED.json
// as it stands tonight — pin and verdict's commit the same, the
// hashes the kit files' own at that commit.
const ALIGNED = {
  commit: PIN_21C8050,
  conformance: {
    standard: "The phone sign-in standard (Part 11 Part A / Spec 7)",
    verdict: "CONFORMS",
    held_at_kit_commit: PIN_21C8050,
  },
  sha256: {
    "README.md": "38fb3facf54b49e078e650b4ef0b6ee34df62e52a02c86860e7080c32a912d4a",
    "fake.js": "e9594497b83ea10cf5d703c705d11245bac5538b9433ebfc35d5033f16f79782",
    "memberspark.js": "5c6ec5e6ffdf6cf36591c03986fa7c9253015cd8602a35f9fba0519207ee88e1",
  },
};

test("an aligned record — pin and verdict at the same commit — passes", (t) => {
  const hashAt = historyStands(PIN_21C8050) ? kitHashAt : null;
  if (!hashAt) t.diagnostic("git history not standing; hash checks skipped");
  assert.deepEqual(verdictPinProblems(ALIGNED, hashAt), []);
});

test("a verdict whose pin moved past it fails", () => {
  const moved = { ...ALIGNED, commit: KIT_HEAD_540056D };
  const problems = verdictPinProblems(moved, null);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /does not cover the pinned kit/);
});

test("a verdict naming no kit commit fails", () => {
  const unnamed = structuredClone(ALIGNED);
  delete unnamed.conformance.held_at_kit_commit;
  const problems = verdictPinProblems(unnamed, null);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /names no kit commit/);
});

test("a record whose hashes disagree with its named commit fails", (t) => {
  if (!historyStands(PIN_21C8050)) {
    t.skip("git history not standing in this checkout");
    return;
  }
  const tampered = structuredClone(ALIGNED);
  tampered.sha256["memberspark.js"] = "0".repeat(64);
  const problems = verdictPinProblems(tampered, kitHashAt);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /the record and the pin disagree/);
});

test("a pin record carrying no verdict is not this check's business", () => {
  const bare = { commit: PIN_21C8050 };
  assert.deepEqual(verdictPinProblems(bare, null), []);
});

test("a record named by PINNED_RECORD carries a verdict true at its pin", (t) => {
  const named = process.env.PINNED_RECORD;
  if (!named) {
    t.skip("no PINNED_RECORD named; the built-in records above stand");
    return;
  }
  const record = JSON.parse(fs.readFileSync(named, "utf8"));
  const hashAt = record.commit && historyStands(record.commit)
    ? kitHashAt : null;
  assert.deepEqual(verdictPinProblems(record, hashAt), [],
    `${named}'s verdict must name the kit commit it was proven against, ` +
    "and that commit must be the record's pin");
});
