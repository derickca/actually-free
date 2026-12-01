#!/usr/bin/env python3
"""The deploy smoke's own suite (issues #68, #70 and #80).

Drives tools/smoke.py against a fake fetch standing in for the
live site's pages. The live site is never touched.

Cases:
  1. A working site: every check passes, and no operator door
     or sign-in check stands (the site is content-only, #80).
  2. Only content paths are fetched.
  3. A site answering 404 for its pages fails its checks.

Usage:  python3 test_smoke.py
Exit 0 = every case passed, 1 = a failure (named on its line).
"""

import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("smoke", ROOT / "tools" / "smoke.py")
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)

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


APPS = [{"slug": "foo", "name": "Foo App"}]


def fake_get(url):
    if url.endswith("/data/apps.json"):
        return 200, json.dumps(APPS)
    if url.endswith("/app/foo"):
        return 200, "<html><h1>Foo App</h1></html>"
    if url.endswith("/"):
        return 200, '<html><div id="grid"></div></html>'
    return 404, "nope"


def run_with(get):
    smoke.get = get
    smoke.failures.clear()
    return smoke.run_checks("https://actually-free.com")


def main():
    checks = run_with(fake_get)
    check("case 1: a working site passes every check",
          bool(checks) and all(c["ok"] for c in checks) and not smoke.failures,
          json.dumps(checks))
    check("case 1: no operator door or sign-in check stands",
          not [c for c in checks if "door" in c["name"] or "sign-in" in c["name"]],
          json.dumps(checks))

    seen = []

    def spying_get(url):
        seen.append(url)
        return fake_get(url)

    run_with(spying_get)
    check("case 2: no operator address is fetched",
          bool(seen) and not [u for u in seen if "/operator" in u], str(seen))

    checks = run_with(lambda url: (404, "nope"))
    check("case 3: a site answering 404 fails its checks",
          any(not c["ok"] for c in checks) and bool(smoke.failures),
          json.dumps(checks))

    print(f"\ntest_smoke: {passed} passed, {failed} failed, {passed + failed} checks")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
