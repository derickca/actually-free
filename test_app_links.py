#!/usr/bin/env python3
"""Issue #120: every link from a listing to an app opens in a new tab.

Run: python3 test_app_links.py
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = re.compile(r'<a\b[^>]*href="https?://(?!(?:www\.)?actually-free\.com)[^>]*>')

seen, bad, inside = 0, [], []
for page in sorted((HERE / "app").glob("*.html")):
    text = page.read_text(encoding="utf-8")
    main = re.search(r"<main\b.*?</main>", text, re.S)
    for tag in OUT.findall(main[0] if main else ""):
        seen += 1
        if 'target="_blank"' not in tag or "noopener" not in tag:
            bad.append((page.name, tag[:120]))
    if re.search(r'<a\b[^>]*href="/[^>]*target="_blank"', text):
        inside.append(page.name)
ok = seen > 1000 and not bad and not inside
print("ok  " if ok else "FAIL", f"{seen} links to apps; {len(bad)} stay in the "
      f"same tab: {bad[:3]}; pages whose own links leave the tab: {inside[:3]}")
sys.exit(0 if ok else 1)
