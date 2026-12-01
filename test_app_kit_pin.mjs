// The app-kit pin suite (issue #58): the copy of app-kit in
// vendor/app-kit/ is never edited. app-kit.pin.json records the
// commit it was copied at and every copied file's hash, and
// app-kit's own checker (signin-shared/test-pin.mjs) proves the
// copy against it. This suite runs that checker on the repo as it
// stands, then on a scratch copy it edits, extends and trims, so a
// checker that waved everything through would fail here.
//
// Run: node test_app_kit_pin.mjs
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const { checkPin, readPin } = await import(
  pathToFileURL(join(ROOT, "vendor/app-kit/signin-shared/test-pin.mjs"))
);

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log("PASS " + name);
  } else {
    failed++;
    console.log("FAIL " + name + (extra ? " — " + extra : ""));
  }
}

const rec = readPin(ROOT);
check(
  "the pin names a full app-kit commit and the four kits this site takes",
  /^[0-9a-f]{40}$/.test(rec.commit) &&
    JSON.stringify(rec.kits) === JSON.stringify(["services", "ops", "ui-memberspark", "signin-shared"]),
  JSON.stringify({ commit: rec.commit, kits: rec.kits })
);
// Issue #70: the Ops page and its staff sign-in are gone, so the
// sign-in kit and what only it loaded (membership, agents) are out
// of the copy. signin-shared stays: it is the home of app-kit's pin
// checker this suite runs.
check(
  "no sign-in kit, membership or agents file is pinned or copied",
  !Object.keys(rec.files).some((f) =>
    /^vendor\/app-kit\/(signin-memberspark|membership|agents)\//.test(f)) &&
    !["signin-memberspark", "membership", "agents"].some((k) =>
      existsSync(join(ROOT, "vendor/app-kit", k))),
  Object.keys(rec.files).filter((f) => /signin-memberspark|membership|agents/.test(f)).join(",")
);
// Issue #73: app-kit v1.2.0 (AK-1a, the account icon's admin menu).
// This site draws no account control and has no signed-in person, so
// it has no admin places to pass; it takes the release so its copy is
// the current one. No sign-in means no menu: nothing here may pass a
// place or add a header menu icon.
check(
  "the copy carries the admin-places menu",
    /accountItems/.test(readFileSync(join(ROOT, "vendor/app-kit/ui-shared/html.js"), "utf8")) &&
    "vendor/app-kit/ui-shared/test/admin-places-152.test.mjs" in rec.files,
  rec.commit
);
// Issue #74, kept at v1.5.0 (#76): app-kit v1.3.0 (AK-1a, the admin-place guard). The kit's
// guard answers the app's own 404 to anyone who is not a signed-in
// admin. This site has no signed-in person and no admin place (#70),
// so it has nothing to put behind the guard: every admin address is
// the ordinary 404 already (test_ops_removed.py). It takes the
// release so its copy is the current one.
check(
  "the pin is app-kit v1.5.0 and the copy carries the admin-place guard",
  rec.commit === "60a17a0d88b30020df7d99f596f522c241c67e3b" &&
    "vendor/app-kit/ops/guard.js" in rec.files &&
    /adminPlaceGuard/.test(readFileSync(join(ROOT, "vendor/app-kit/ops/guard.js"), "utf8")),
  rec.commit
);
{
  const gen = readFileSync(join(ROOT, "generate.py"), "utf8");
  check(
    "the header draws no account control, admin menu or sign-out",
    !/accountMenuHtml|accountControlHtml|adminPlaces|wireAccountControls|sign-?out/i.test(gen),
    "generate.py names an account control"
  );
}
// Spec 2 (issue #63): the operator door is app-kit's ops/ kit,
// and the site's own copy of the door's assertion check is gone.
check(
  "the ops/ kit is in the copy, with its door and its acts migration",
  "vendor/app-kit/ops/ops.js" in rec.files &&
    "vendor/app-kit/ops/migrations/0001_ops_acts.sql" in rec.files,
  Object.keys(rec.files).filter((f) => f.includes("/ops/")).join(",")
);
{
  const door = readFileSync(join(ROOT, "functions/operator/door.js"), "utf8");
  check(
    "the operator door answers through app-kit's ops.handle",
    door.includes("vendor/app-kit/ops/ops.js") && /\.handle\(/.test(door)
  );
  check(
    "the site's own assertion check is deleted",
    !existsSync(join(ROOT, "functions/lib/operator-auth.js"))
  );
}
check(
  "every pinned file sits under vendor/app-kit/",
  Object.keys(rec.files).length > 0 &&
    Object.keys(rec.files).every((f) => f.startsWith("vendor/app-kit/"))
);
{
  const r = checkPin(ROOT, rec);
  check("the copy as committed matches its pin", r.ok, JSON.stringify(r));
}

// A scratch app holding only the copy and its record.
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "af-pin-"));
  cpSync(join(ROOT, "vendor"), join(dir, "vendor"), { recursive: true });
  cpSync(join(ROOT, "app-kit.pin.json"), join(dir, "app-kit.pin.json"));
  return dir;
}
{
  const dir = scratch();
  const file = "vendor/app-kit/ops/ops.js";
  appendFileSync(join(dir, file), "\n// an edit\n");
  const r = checkPin(dir);
  check(
    "an edit to a copied file is caught and named",
    !r.ok && r.changed.length === 1 && r.changed[0] === file,
    JSON.stringify(r)
  );
  rmSync(dir, { recursive: true, force: true });
}
{
  const dir = scratch();
  const file = "vendor/app-kit/signin-shared/sessions.js";
  const text = readFileSync(join(dir, file), "utf8");
  writeFileSync(join(dir, file), text.replace("90 * 24 * 60 * 60", "91 * 24 * 60 * 60"));
  const r = checkPin(dir);
  check("a one-number edit is caught", !r.ok && r.changed.includes(file), JSON.stringify(r));
  rmSync(dir, { recursive: true, force: true });
}
{
  const dir = scratch();
  const file = "vendor/app-kit/services/mail.js";
  const text = readFileSync(join(dir, file), "utf8");
  writeFileSync(join(dir, file), text.replace(/\n/g, "\r\n"));
  const r = checkPin(dir);
  check("a line-ending change alone is not an edit", r.ok, JSON.stringify(r));
  rmSync(dir, { recursive: true, force: true });
}
{
  const dir = scratch();
  writeFileSync(join(dir, "vendor/app-kit/services/extra.js"), "export const x = 1;\n");
  unlinkSync(join(dir, "vendor/app-kit/signin-shared/guards.js"));
  const r = checkPin(dir);
  check(
    "an added file and a removed file are both caught",
    !r.ok &&
      r.extra.includes("vendor/app-kit/services/extra.js") &&
      r.missing.includes("vendor/app-kit/signin-shared/guards.js"),
    JSON.stringify(r)
  );
  rmSync(dir, { recursive: true, force: true });
}

console.log(
  "test_app_kit_pin: " + passed + " passed, " + failed + " failed, " +
    (passed + failed) + " checks"
);
process.exit(failed ? 1 : 0);
