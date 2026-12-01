#!/usr/bin/env python3
"""The content-only suite (issues #70 and #80).

The owner's ruling (2026-12-01): actually-free is a content-only
site with no operator door and no sign-in of any kind. This suite
proves the removal stands and stays:

  1. The site has no Functions, and _routes.json sends nothing to
     them, so every dynamic address answers the static 404 page.
  2. No sign-in kit, ops kit or services kit is vendored, and the
     app-kit pin record is gone. Only the family header and footer
     looks (ui-memberspark) remain.
  3. generate.py, sw.js, the smoke and the reporter name no
     operator door or run-record road.

Usage:  python3 test_ops_removed.py
Exit 0 = every check passed, 1 = a failure (named on its line).
"""

import importlib.util
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent

passed = 0
failed = 0


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"PASS {name}")
    else:
        failed += 1
        print(f"FAIL {name}" + (f" — {detail}" if detail else ""))


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def main():
    # 1. No Functions.
    fdir = ROOT / "functions"
    left = sorted(p.relative_to(ROOT).as_posix()
                  for p in fdir.rglob("*") if p.is_file()) if fdir.exists() else []
    check("the site has no Functions", not left, ", ".join(left))
    routes_file = ROOT / "_routes.json"
    routes = json.loads(read("_routes.json")) if routes_file.exists() else {"include": []}
    check("_routes.json sends nothing to Functions", not routes.get("include"),
          json.dumps(routes))

    # 2. No sign-in kit, no pin.
    vendored = sorted(p.name for p in (ROOT / "vendor/app-kit").iterdir()) \
        if (ROOT / "vendor/app-kit").exists() else []
    check("only the ui-memberspark look is vendored", vendored == ["ui-memberspark"],
          ", ".join(vendored))
    check("the app-kit pin record is gone", not (ROOT / "app-kit.pin.json").exists())
    for f in ("test_operator_door.mjs", "test_app_kit_pin.mjs"):
        check(f"{f} is gone", not (ROOT / f).exists())
    kit_files = sorted(p.name for p in (ROOT / "vendor/app-kit/ui-memberspark").glob("*.js")) \
        if vendored else []
    check("no sign-in, account or arrival code is kept in the look",
          not [f for f in kit_files if f in ("account.js", "nudge.js", "initials.js")],
          ", ".join(kit_files))

    # 3. No operator door anywhere in the build or the checks.
    gen_text = read("generate.py")
    check("generate.py names no operator door or sign-in kit",
          "/operator/" not in gen_text and "not-found-page" not in gen_text
          and "ui-shared" not in gen_text)
    spec = importlib.util.spec_from_file_location("generate", ROOT / "generate.py")
    gen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gen)
    sw = read("sw.js")
    stamp = re.match(r"// Actually Free service worker — build (\S+)", sw)
    check("sw.js is exactly what build_sw writes",
          stamp is not None and gen.build_sw(stamp.group(1)) == sw)
    check("sw.js names no operator door", "/operator/" not in sw)
    check("styles.css opens with exactly generate.py's own rules",
          read("assets/styles.css").startswith(
              gen.CSS_CONTENT.strip()
              + "\n\n/* ---------- app-kit ui-memberspark (issue #65) ---------- */\n"))
    for f in ("tools/smoke.py", "tools/reporter.py", "tools/build-tests.py"):
        check(f"{f} names no operator door or run-record road",
              not re.search(r"/operator/|operator door|run-record door|RUN_RECORD", read(f)))
    wf = read(".github/workflows/deploy-site.yml")
    check("the deploy workflow names no operator door or run-record key",
          not re.search(r"operator|AF_RUN_RECORD", wf))

    print(f"\ntest_ops_removed: {passed} passed, {failed} failed, {passed + failed} checks")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
