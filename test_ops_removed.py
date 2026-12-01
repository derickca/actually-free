#!/usr/bin/env python3
"""The Ops page's removal suite (issue #70).

The owner's ruling (agents-policy DECISIONS, "no Ops page on
content-only sites", option A): actually-free keeps no /ops page
and no staff sign-in. Its one Functions surface is the machine
operator door under /operator/. This suite proves the removal
stands and stays:

  1. No Function serves /ops, /ops/*, /ops-signout or
     /auth/memberspark/*, so those addresses answer the site's
     ordinary 404 page from the static tree.
  2. _routes.json sends only /operator/* to Functions.
  3. No Function reads the sign-in's settings
     (MEMBERSPARK_CLIENT_ID, MEMBERSPARK_CLIENT_SECRET,
     TEST_ACCOUNT_SUBS) or loads a sign-in kit.
  4. The vendored sign-in kits are gone, and the pin record no
     longer names them; signin-shared stays only as the home of
     app-kit's pin checker.
  5. generate.py builds no Ops page or build record, and the
     generated files it owns (sw.js, styles.css and the 404
     module's header) match what it now writes.
  6. The operator door's two Functions still load.

Usage:  python3 test_ops_removed.py
Exit 0 = every check passed, 1 = a failure (named on its line).
"""

import ast
import importlib.util
import json
import re
import subprocess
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


def function_files():
    return sorted(p.relative_to(ROOT).as_posix()
                  for p in (ROOT / "functions").rglob("*.js"))


def main():
    files = function_files()

    # 1. No Function for the removed roads.
    removed = [
        "functions/ops.js",
        "functions/ops-signout.js",
        "functions/ops",
        "functions/auth",
        "functions/lib/ops-door.js",
        "functions/lib/ops-session.js",
        "functions/lib/ops-log.js",
        "functions/lib/ops-page.js",
        "functions/lib/build-record.js",
    ]
    standing = [p for p in removed if (ROOT / p).exists()]
    check("no Function or module stands for the Ops page or the sign-in",
          not standing, ", ".join(standing))
    check("every Function left serves the operator door",
          all(f.startswith("functions/operator/") or f.startswith("functions/lib/")
              for f in files), ", ".join(files))

    # 1b. Issue #74: no admin place of any name stands, so none needs the
    # kit's admin guard; every such address is the ordinary 404.
    tree = [q.relative_to(ROOT).as_posix() for q in ROOT.rglob("*")
            if q.is_file() and ".git" not in q.relative_to(ROOT).parts
            and q.relative_to(ROOT).parts[0] not in ("vendor", "node_modules", "tests", "tools")]
    admin_like = [q for q in tree
                  if re.match(r"(ops|admin|outreach|operator-console|account)(/|.html$|.js$)", q)]
    check("no ops, admin, outreach or account page or road stands in the tree",
          not admin_like, ", ".join(admin_like))
    check("no Function names the kit's admin guard (there is no admin place to guard)",
          not [f for f in files if "adminPlaceGuard" in (ROOT / f).read_text(encoding="utf-8")])

    # 2. _routes.json.
    routes = json.loads((ROOT / "_routes.json").read_text(encoding="utf-8"))
    check("_routes.json sends only /operator/* to Functions",
          routes.get("include") == ["/operator/*"] and routes.get("exclude") == [],
          json.dumps(routes))

    # 3. No reader of the sign-in's settings, no sign-in kit loaded.
    readers = []
    for f in files:
        text = (ROOT / f).read_text(encoding="utf-8")
        if re.search(r"MEMBERSPARK_CLIENT|CLIENT_SECRET|TEST_ACCOUNT_SUBS"
                     r"|signin-memberspark|signin-shared|ops-session|ops-door",
                     text):
            readers.append(f)
    check("no Function reads the sign-in's settings or loads a sign-in kit",
          not readers, ", ".join(readers))

    # 4. The vendored kits and the pin record.
    gone = ["signin-memberspark", "membership", "agents"]
    left = [k for k in gone if (ROOT / "vendor/app-kit" / k).exists()]
    check("the sign-in kit and what only it loaded are gone from vendor/",
          not left, ", ".join(left))
    pin = json.loads((ROOT / "app-kit.pin.json").read_text(encoding="utf-8"))
    check("the pin names services, ops, ui-memberspark and the checker's signin-shared",
          pin.get("kits") == ["services", "ops", "ui-memberspark", "signin-shared"],
          json.dumps(pin.get("kits")))
    check("no pinned file sits in a removed kit",
          not [f for f in pin.get("files", {})
               if any(f.startswith(f"vendor/app-kit/{k}/") for k in gone)])

    # 5. generate.py and the files it owns.
    gen_text = (ROOT / "generate.py").read_text(encoding="utf-8")
    check("generate.py builds no Ops page and no build record",
          "build_ops_page" not in gen_text
          and "functions/lib/ops-page.js" not in gen_text
          and "functions/lib/build-record.js" not in gen_text)
    spec = importlib.util.spec_from_file_location("generate", ROOT / "generate.py")
    gen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gen)
    sw = (ROOT / "sw.js").read_text(encoding="utf-8")
    stamp = re.match(r"// Actually Free service worker — build (\S+)", sw)
    check("sw.js is exactly what build_sw writes",
          stamp is not None and gen.build_sw(stamp.group(1)) == sw)
    check("sw.js fences the operator door and names no removed road",
          'u.pathname.startsWith("/operator/")' in sw
          and "/ops" not in sw and "/auth/memberspark" not in sw)
    css = (ROOT / "assets/styles.css").read_text(encoding="utf-8")
    check("styles.css opens with exactly generate.py's own rules",
          css.startswith(gen.CSS_CONTENT.strip()
                         + "\n\n/* ---------- app-kit ui-memberspark (issue #65) ---------- */\n"))
    check("styles.css carries no Ops rules", ".ops-" not in css)
    nf = (ROOT / "functions/lib/not-found-page.js").read_text(encoding="utf-8")
    written = None
    for node in ast.walk(ast.parse(gen_text)):
        if (isinstance(node, ast.Call)
                and getattr(node.func, "id", "") == "js_string_module"
                and node.args and isinstance(node.args[0], ast.Constant)
                and node.args[0].value == "NOT_FOUND_HTML"):
            written = ast.literal_eval(node.args[2])
    check("the 404 module's header is the one generate.py writes",
          written is not None
          and nf.startswith(written + "export const NOT_FOUND_HTML = ")
          and "functions/ops.js" not in nf,
          repr(written))

    # 6. The operator door's Functions load.
    for f in ("functions/operator/door.js", "functions/operator/run-record.js"):
        r = subprocess.run(
            ["node", "--input-type=module", "-e",
             f"const m = await import({json.dumps((ROOT / f).as_uri())});"
             " if (typeof m.onRequest !== 'function' && typeof m.onRequestPost !== 'function')"
             " { process.exit(2); }"],
            capture_output=True, text=True)
        check(f"{f} loads and exports its handler", r.returncode == 0,
              (r.stderr or r.stdout)[-400:])

    print(f"\ntest_ops_removed: {passed} passed, {failed} failed, {passed + failed} checks")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
