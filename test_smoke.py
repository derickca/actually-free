#!/usr/bin/env python3
"""The deploy smoke's own suite (issues #68 and #70).

Drives tools/smoke.py against fixtures: a fake fetch standing
in for the live site's pages, and a local HTTP stub standing in
for the operator door. The live site is never touched.

Cases:
  1. A working site: every check passes, the operator door's
     among them — an empty POST answers the door's JSON
     credential refusal (401), so its credential stands placed.
  2. A dark door (issue #67): the door answers the ordinary 404
     page, its face while no credential stands, so the door
     check fails and the run's failures name it.
  3. Any other answer (a 200 page, a 401 that is not JSON)
     fails the check.
  4. The real knock sends an empty JSON object as a JSON POST
     and reads the answer's status and type: against a local
     stub, a 401 JSON answer and a 404 page each come back as
     they are.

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


REFUSAL = (401, "application/json; charset=utf-8")
DOOR = "operator door: answers its credential refusal"


def run_with(knock):
    smoke.get = fake_get
    smoke.knock = knock
    return smoke.run_checks("https://actually-free.com")


def by_name(checks, name):
    return next((c for c in checks if c["name"] == name), None)


def main():
    seen = []

    def good_knock(url):
        seen.append(url)
        return REFUSAL

    checks = run_with(good_knock)
    door = by_name(checks, DOOR)
    check("case 1: the door check stands", door is not None,
          json.dumps(checks))
    check("case 1: a working site passes every check",
          all(c["ok"] for c in checks) and not smoke.failures,
          json.dumps(checks))
    check("case 1: the check knocks at the operator door itself",
          seen == ["https://actually-free.com/operator/door"], str(seen))
    check("case 1: no sign-in check is left",
          not [c for c in checks if "sign-in" in c["name"]], json.dumps(checks))

    checks = run_with(lambda url: (404, "text/html; charset=utf-8"))
    door = by_name(checks, DOOR)
    check("case 2: a dark door fails the door check",
          door is not None and door["ok"] is False, json.dumps(checks))
    check("case 2: the failure is named and carries the status",
          DOOR in smoke.failures and "404" in (door or {}).get("detail", ""),
          json.dumps(door))

    checks = run_with(lambda url: (200, "text/html; charset=utf-8"))
    check("case 3: a 200 page fails",
          (by_name(checks, DOOR) or {}).get("ok") is False, json.dumps(checks))
    checks = run_with(lambda url: (401, "text/html; charset=utf-8"))
    check("case 3: a 401 that is not JSON fails",
          (by_name(checks, DOOR) or {}).get("ok") is False, json.dumps(checks))

    # Case 4: the real knock against a local stub.
    posts = []

    class Stub(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            posts.append((self.path, self.headers.get("Content-Type"),
                          self.rfile.read(length)))
            if self.path == "/door":
                body, status, kind = b'{"error":"no credential"}', 401, "application/json"
            else:
                body, status, kind = b"<html>404</html>", 404, "text/html; charset=utf-8"
            self.send_response(status)
            self.send_header("Content-Type", kind)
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
        status, kind = fresh.knock(
            f"http://127.0.0.1:{server.server_port}/door")
        check("case 4: knock returns the door's 401 and its JSON type",
              status == 401 and kind == "application/json", f"{status} {kind}")
        check("case 4: knock sends an empty JSON object as a JSON POST",
              bool(posts) and posts[0][1] == "application/json"
              and posts[0][2] == b"{}", str(posts))
        status, kind = fresh.knock(
            f"http://127.0.0.1:{server.server_port}/dark")
        check("case 4: knock returns a 404 page as it is",
              status == 404 and str(kind).startswith("text/html"),
              f"{status} {kind}")
    finally:
        server.shutdown()

    print(f"\ntest_smoke: {passed} passed, {failed} failed, {passed + failed} checks")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
