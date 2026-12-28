"""Issue #66: the family footer's About and Help land on their own pages.

Checks the generated files only: /about carries the "Who made this"
block naming Certifiable Media and the "More from Certifiable Media"
family list (the owner's placement ruling, 2026-12-14, issue #84:
/about stood under the MemberSpark family standard, MS-LOOK-1, -2,
until that ruling), /help stands on its own, and the footer, the
header Help link and the sitemap point at them. Run: python3 test_about_help.py
"""
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
passed = failed = 0


def check(name, ok, detail=""):
    global passed, failed
    if ok:
        passed += 1
    else:
        failed += 1
        print(f"FAIL {name} {detail}")


def read(rel):
    p = HERE / rel
    return p.read_text(encoding="utf-8") if p.exists() else ""


about, help_ = read("about.html"), read("help.html")
check("about.html exists", bool(about))
check("help.html exists", bool(help_))

check("about: Who made this, in the ruling's words",
      "<h2>Who made this</h2>" in about
      and "Actually Free is made by Certifiable Media on Vancouver Island, Canada." in about
      and "Crafted by makers, for makers." in about)
check("about: the red flag svg follows Canada.",
      re.search(r'Canada\.\s*<svg[^>]*viewBox="0 0 36 24"[^>]*>', about) is not None
      and "#d80621" in about)
check("about: More from Certifiable Media, three-heading groups with links",
      "More from Certifiable Media" in about
      and all(h in about for h in ("The Studio", "Games", "Apps"))
      and all(n in about for n in ("Certifiable Media", "Bitcoin Runner",
                                   "Island Explorers", "AI Predictions",
                                   "Meme Desk", "Actually Free",
                                   "One Inch Scale", "Writers’ Atlas",
                                   "Clipart Mania!")))
check("about: the one-line descriptions are the family's",
      "A directory of genuinely free apps: no ads, no in-app purchases, no subscriptions, ever." in about
      and "386 classic meme templates, captions included. Free, no sign-up." in about)
check("help: has a Help heading and points at Suggest",
      "<h1>Help</h1>" in help_ and 'href="/suggest"' in help_)

for page in ("index.html", "suggest.html", "what-is-free.html", "about.html",
             "help.html", "404.html"):
    html = read(page)
    footer = (re.search(r'<footer class="site-footer[\s\S]*?</footer>', html) or [""])[0]
    # CM-LOOK-22: Help is in the header, so the footer does not repeat it.
    check(f"{page}: footer About -> /about, no Help",
          '<a href="/about">About</a>' in footer
          and 'href="/help"' not in footer)
    check(f"{page}: header Help -> /help",
          re.search(r'class="header-help"[^>]*', html) is not None
          and 'class="header-help" href="/help"' in html)

sm = read("sitemap.xml")
check("sitemap lists /about and /help",
      "/about</loc>" in sm and "/help</loc>" in sm)
check("sw precaches /about and /help",
      '"/about"' in read("sw.js") and '"/help"' in read("sw.js"))
# Issue #123: the page covers web apps and their tags, not only installs.
free_page = read("what-is-free.html")
for label in ("Web apps:", "Vibe:", "Needs:"):
    check(f"what-is-free explains {label}", f"<strong>{label}</strong>" in free_page)
check("what-is-free keeps the Free Enough line",
      "their free tier is the complete product" in free_page)
check("what-is-free states the bar for web apps",
      "beats what we already list in some important way" in free_page)
for old in ("a few hundred apps", "before you install", "caution when installing"):
    check(f"what-is-free no longer says '{old}'", old not in free_page)

check("what-is-free no longer carries the Help section",
      'id="help"' not in read("what-is-free.html"))

print(f"\n{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
