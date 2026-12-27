#!/usr/bin/env python3
"""The content-only suite (issues #70 and #80).

The owner's ruling (2026-12-01): actually-free is a content-only
site with no operator door and no sign-in of any kind. This suite
proves the removal stands and stays:

  1. The site has no Functions, and _routes.json sends nothing to
     them, so every dynamic address answers the static 404 page.
  2. No sign-in kit, ops kit or services kit is vendored, and the
     app-kit pin record is gone. The header and footer are the
     site's own (CM-LOOK-17 to 28, issue #111), so no look is
     vendored either.
  3. generate.py, sw.js, the smoke and the reporter name no
     operator door or run-record road.

Exception (issue #95, the owner's word, 2026-12-18): the app-kit
agent reporter stands. It is the one Function the site carries
(functions/_middleware.js), the one kit vendored beside the look
(agent-report), and the pin record names that kit alone. It
counts agent requests at MemberSpark's counter after the
response is built; it is not a sign-in, not an operator door and
not a service of the site's own, and it holds no data. Every
other line of the ruling stands exactly as written, and this
suite now proves the exception is exactly that wide and no
wider.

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
    # 1. No Functions but the agent reporter middleware (#95).
    fdir = ROOT / "functions"
    left = sorted(p.relative_to(ROOT).as_posix()
                  for p in fdir.rglob("*") if p.is_file()) if fdir.exists() else []
    check("the only Function is the agent reporter middleware (issue #95)",
          left == ["functions/_middleware.js"], ", ".join(left))
    routes_file = ROOT / "_routes.json"
    routes = json.loads(read("_routes.json")) if routes_file.exists() else {"include": []}
    check("_routes.json sends nothing to Functions", not routes.get("include"),
          json.dumps(routes))

    # 2. No sign-in kit; the pin names the agent reporter alone.
    vendored = sorted(p.name for p in (ROOT / "vendor/app-kit").iterdir()) \
        if (ROOT / "vendor/app-kit").exists() else []
    check("only the agent reporter is vendored (CM-LOOK-18, issue #111)",
          vendored == ["agent-report"],
          ", ".join(vendored))
    report_files = sorted(
        p.relative_to(ROOT / "vendor/app-kit").as_posix()
        for p in (ROOT / "vendor/app-kit/agent-report").rglob("*") if p.is_file()) \
        if (ROOT / "vendor/app-kit/agent-report").exists() else []
    check("the agent reporter kit is exactly its three files",
          report_files == ["agent-report/README.md",
                           "agent-report/agent-report.js",
                           "agent-report/test/agent-report.test.mjs"],
          ", ".join(report_files))
    pin_file = ROOT / "app-kit.pin.json"
    pin = json.loads(read("app-kit.pin.json")) if pin_file.exists() else {}
    check("the app-kit pin names the agent reporter alone (issue #95)",
          pin.get("kits") == ["agent-report"], json.dumps(pin.get("kits")))
    for f in ("test_operator_door.mjs", "test_app_kit_pin.mjs"):
        check(f"{f} is gone", not (ROOT / f).exists())
    # Carried over from the retired look kit suite (issue #80).
    css = read("assets/styles.css")
    check("the stylesheet carries no account, initials or ops styles",
          not re.search(r"ak-account|ms-initials|\.ops-", css)
          and not (ROOT / "assets/fonts").exists())
    signed = []
    for p in ("index.html", "suggest.html", "what-is-free.html", "about.html",
              "help.html", "terms.html", "404.html"):
        page = read(p)
        header = re.search(r"<header[\s\S]*?</header>", page)
        words = re.sub(r"<[^>]*>", " ", header.group(0) if header else "")
        if (re.search(r"sign[ -]?in|log[ -]?in|logged in", words, re.I)
                or "data-ak-account" in page):
            signed.append(p)
    check("no page carries a sign-in word in its header or an account control",
          not signed, ", ".join(signed))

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
    check("styles.css is exactly generate.py's own rules",
          read("assets/styles.css") == gen.CSS_CONTENT.strip() + "\n")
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
