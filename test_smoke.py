#!/usr/bin/env python3
"""The deploy smoke's own suite (issue #68).

Drives tools/smoke.py against fixtures: a fake fetch standing
in for the live site's pages, and a local HTTP stub standing in
for the Ops sign-in start. The live site is never touched.

Cases:
  1. A working site: every check passes, the Ops sign-in check
     among them — the start answers a redirect to MemberSpark
     carrying this product's client id.
  2. A dark door (issue #67): the sign-in start answers the
     ordinary 404, so the sign-in check fails and the run's
     failures name it.
  3. A redirect that is not MemberSpark's sign-in (no client id
     for this product) fails the check.
  4. The real peek reads the redirect itself and never follows
     it: against a local stub that answers 302, it returns the
     302 and its Location, not the page the Location names.

Usage:  python3 test_smoke.py
Exit 0 = every case passed, 1 = a failure (named on its line).
"""

import http.server
import importlib.util
import json
import sys
import threading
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


GOOD_START = ("https://memberspark.ca/authorize?client_id=actually-free"
              "&redirect_uri=https%3A%2F%2Factually-free.com%2Fauth%2Fmemberspark%2Fcallback")
SIGN_IN = "ops sign-in: starts at MemberSpark"


def run_with(peek):
    smoke.get = fake_get
    smoke.peek = peek
    return smoke.run_checks("https://actually-free.com")


def by_name(checks, name):
    return next((c for c in checks if c["name"] == name), None)


def main():
    seen = []

    def good_peek(url):
        seen.append(url)
        return 302, GOOD_START

    checks = run_with(good_peek)
    sign_in = by_name(checks, SIGN_IN)
    check("case 1: the sign-in check stands", sign_in is not None,
          json.dumps(checks))
    check("case 1: a working site passes every check",
          all(c["ok"] for c in checks) and not smoke.failures,
          json.dumps(checks))
    check("case 1: the check reads the sign-in start itself",
          seen == ["https://actually-free.com/auth/memberspark/sign-in"],
          str(seen))

    checks = run_with(lambda url: (404, None))
    sign_in = by_name(checks, SIGN_IN)
    check("case 2: a dark door fails the sign-in check",
          sign_in is not None and sign_in["ok"] is False,
          json.dumps(checks))
    check("case 2: the failure is named and carries the status",
          SIGN_IN in smoke.failures and "404" in (sign_in or {}).get("detail", ""),
          json.dumps(sign_in))

    checks = run_with(lambda url: (302, "https://actually-free.com/"))
    sign_in = by_name(checks, SIGN_IN)
    check("case 3: a redirect that is not MemberSpark's fails",
          sign_in is not None and sign_in["ok"] is False,
          json.dumps(sign_in))

    checks = run_with(lambda url: (303, GOOD_START))
    check("case 3: a 303 to MemberSpark passes",
          (by_name(checks, SIGN_IN) or {}).get("ok") is True, json.dumps(checks))

    # Case 4: the real peek against a local stub.
    class Stub(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/start":
                self.send_response(302)
                self.send_header("Location", "/landed")
                self.end_headers()
            else:
                body = b"landed"
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Stub)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        fresh = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(fresh)
        status, location = fresh.peek(
            f"http://127.0.0.1:{server.server_port}/start")
        check("case 4: peek returns the redirect, not where it leads",
              status == 302 and location == "/landed",
              f"{status} {location}")
        status, location = fresh.peek(
            f"http://127.0.0.1:{server.server_port}/landed")
        check("case 4: peek returns a plain answer's status",
              status == 200 and location is None, f"{status} {location}")
    finally:
        server.shutdown()

    print(f"\ntest_smoke: {passed} passed, {failed} failed, {passed + failed} checks")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
