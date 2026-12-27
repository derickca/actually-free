#!/usr/bin/env python3
"""Issue #116: a returning visitor never gets a new page with old styles.

Browsers keep styles.css and the scripts for hours. Each page asks for
them by an address that carries a hash of their content, so a changed
file has a new address, and the service worker saves fresh copies.
Run: python3 test_asset_versions.py
"""
import hashlib
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
failed = 0


def check(name, bad):
    global failed
    print(("ok   " if not bad else "FAIL ") + name + (f" {bad[:3]}" if bad else ""))
    failed += bool(bad)


pages = [p for p in HERE.rglob("*.html")
         if not {"node_modules", "vendor", ".claude", "docs", "tests"}
         & set(p.relative_to(HERE).parts)]
texts = {str(p.relative_to(HERE)): p.read_text(encoding="utf-8") for p in pages}
site = {k: t for k, t in texts.items() if "/assets/styles.css" in t}
check("there are pages to read", [] if len(site) > 100 else [len(site)])
sw = (HERE / "sw.js").read_text(encoding="utf-8")
for rel in ("assets/styles.css", "assets/app.js", "assets/config.js"):
    data = (HERE / rel).read_bytes().replace(b"\r\n", b"\n")
    want = f'/{rel}?v={hashlib.sha256(data).hexdigest()[:10]}"'
    asks = re.compile(r'(?:href|src)="(/' + re.escape(rel) + r'[^"]*")')
    check(f"every page asks for {rel} by its content",
          [k for k, t in site.items() if asks.findall(t) != [want]])
    check(f"the service worker saves the same {rel}",
          [] if want in sw else [want])
check("the service worker saves fresh copies, not the browser's old ones",
      [] if 'cache: "reload"' in sw else ["addAll uses the browser cache"])
check("footer links stay apart without styles",
      [k for k, t in site.items() if re.search(
          r"</a><a", re.search(r'<p class="foot-links">.*?</p>', t, re.S).group(0))])
print("failed:", failed)
sys.exit(1 if failed else 0)
