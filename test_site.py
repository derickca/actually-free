#!/usr/bin/env python3
"""Regression tests for the Actually Free site.

Covers the failure modes the owner has caught in review:
  1. Taxonomy placements (data/apps.json) — specific apps in expected homes.
  2. Subcategory filter order is alphabetical.
  3. Collapsed subcategory row: zero height, no overlap, gap preserved.
  4. Open subcategory row: stable height across subcategory selection.
  5. Mobile: subcategory row scrolls horizontally when chips overflow.

Usage: python3 test_site.py [--serve-port 8131] [--standards-only] [--web-only]
Runs generate.py first, then serves and drives headless Chrome.
--web-only runs just the Web section's browser checks (section 13).
--standards-only runs just the site-standards file checks (section 4g).
"""
import html as html_lib
import json
import re
import struct
import subprocess
import sys
import time
import urllib.request
from collections import Counter
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).parent
# Resolve the newest installed headless shell rather than pinning a
# build number: the pinned 1243 path went stale when Playwright moved
# to 1248 and the whole browser section of this suite stopped running.
import glob as _glob
_shells = sorted(_glob.glob(str(
    Path.home() / ".cache/ms-playwright/chromium_headless_shell-*"
    / "chrome-headless-shell-linux64/chrome-headless-shell")))
_shells = _shells or sorted(_glob.glob(str(
    Path.home() / "AppData/Local/ms-playwright/chromium_headless_shell-*"
    / "chrome-headless-shell-win64/chrome-headless-shell.exe")))
CHROME = _shells[-1] if _shells else ""

FAILURES = []


def check(name, cond, detail=""):
    status = "PASS" if cond else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail and not cond else ""))
    if not cond:
        FAILURES.append(name)


def chrome_eval(url, js, width=1280, height=800, vtb=15000, ua=None):
    """Load url (the home page when "", else that built file) in headless Chrome, run js after load, return document.title."""
    probe = f"""<script>setTimeout(function(){{try{{{js}}}catch(e){{
        document.title='ERROR:'+e.message;}}}},1800);</script></body>"""
    html = (HERE / (url or "index.html")).read_text(
        encoding="utf-8").replace("</body>", probe)
    tmp = HERE / "_test_probe.html"
    tmp.write_text(html, encoding="utf-8")
    try:
        args = [CHROME, "--no-sandbox", "--no-proxy-server", "--disable-gpu",
                f"--virtual-time-budget={vtb}", "--dump-dom",
                f"--window-size={width},{height}"]
        if ua:
            args.append(f"--user-agent={ua}")
        args.append(f"http://127.0.0.1:{PORT}/_test_probe.html")
        out = subprocess.run(args, capture_output=True, text=True,
                             encoding="utf-8", timeout=90)
        for line in out.stdout.splitlines():
            if "<title>" in line:
                s = line.split("<title>", 1)[1]
                return s.split("</title>", 1)[0]
    finally:
        tmp.unlink(missing_ok=True)
    return "ERROR:no-title"


def _page_head(path):
    return path.read_text(encoding="utf-8").split("</head>", 1)[0]


def _png_size(path):
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return struct.unpack(">II", data[16:24])


def standards_checks():
    """Section 4g: the fleet site standards (agents-policy
    docs/site-standards.md), checked against the generated files.
    A live check after deploy proves the same items on the real site;
    these keep the gaps from reopening in the build."""
    SITE = "https://actually-free.com"
    pages = {"index.html": SITE + "/",
             "suggest.html": SITE + "/suggest",
             "what-is-free.html": SITE + "/what-is-free",
             "about.html": SITE + "/about",
             "help.html": SITE + "/help",
             "terms.html": SITE + "/terms"}
    for f in sorted((HERE / "app").glob("*.html")):
        pages[f"app/{f.name}"] = SITE + "/app/" + f.name[:-5]
    if (HERE / "category").is_dir():
        for f in sorted((HERE / "category").rglob("*.html")):
            rel = f.relative_to(HERE).as_posix()
            pages[rel] = SITE + "/" + rel[:-5]

    # Icons: a real favicon.ico, a true 32px PNG, the declared set.
    ico = HERE / "favicon.ico"
    check("standards: favicon.ico exists", ico.exists())
    if ico.exists():
        check("standards: favicon.ico is an icon file",
              ico.read_bytes()[:4] == b"\x00\x00\x01\x00")
    png32 = HERE / "assets" / "icon-32.png"
    check("standards: icon-32.png exists", png32.exists())
    if png32.exists():
        check("standards: icon-32.png is 32x32",
              _png_size(png32) == (32, 32), str(_png_size(png32)))
    home_head = _page_head(HERE / "index.html")
    for snippet, label in [
            ('sizes="32x32" href="/assets/icon-32.png"', "32"),
            ('sizes="192x192" href="/assets/icon-192.png"', "192"),
            ('sizes="512x512" href="/assets/icon-512.png"', "512")]:
        check(f"standards: head declares the {label}px PNG icon",
              snippet in home_head)
    check("standards: head declares apple-touch-icon",
          'rel="apple-touch-icon"' in home_head)

    # Canonicals, og:url, and one title + description per page.
    bad_canon, bad_ogurl, dupe_t, dupe_d = [], [], [], []
    titles, descs = {}, {}
    for rel, want in list(pages.items()) + [("404.html", None)]:
        head_html = _page_head(HERE / rel)
        if want is not None:
            m = re.search(r'<link rel="canonical" href="([^"]*)"',
                          head_html)
            if not m or m.group(1) != want:
                bad_canon.append(rel)
            m = re.search(r'<meta property="og:url" content="([^"]*)"',
                          head_html)
            if not m or m.group(1) != want:
                bad_ogurl.append(rel)
        t = re.search(r"<title>(.*?)</title>", head_html, re.S)
        d = re.search(r'<meta name="description" content="([^"]*)"',
                      head_html)
        if t:
            if t.group(1) in titles:
                dupe_t.append(rel)
            titles[t.group(1)] = rel
        if d:
            if d.group(1) in descs:
                dupe_d.append(rel)
            descs[d.group(1)] = rel
    check("standards: every page names its own canonical",
          not bad_canon, str(bad_canon[:5]))
    check("standards: og:url names the page's own address",
          not bad_ogurl, str(bad_ogurl[:5]))
    check("standards: no two pages share a title",
          not dupe_t, str(dupe_t[:5]))
    check("standards: no two pages share a description",
          not dupe_d, str(dupe_d[:5]))

    # Sitemap: each page once, at its canonical address, with lastmod.
    sm = (HERE / "sitemap.xml").read_text(encoding="utf-8")
    locs = re.findall(r"<loc>([^<]+)</loc>", sm)
    check("standards: sitemap lists each page once, at its canonical",
          sorted(locs) == sorted(pages.values()),
          f"{len(locs)} entries vs {len(pages)} pages")
    check("standards: sitemap carries no .html addresses",
          not any(u.endswith(".html") for u in locs))
    mods = re.findall(r"<lastmod>([^<]+)</lastmod>", sm)
    check("standards: every sitemap entry carries a lastmod",
          len(mods) == len(locs), f"{len(mods)} vs {len(locs)}")

    # Splash: declared size matches the file; og:locale present.
    size = _png_size(HERE / "assets" / "og-share.png")
    bad_dims, bad_locale = [], []
    sample = ["index.html", "suggest.html", "what-is-free.html",
              "app/" + sorted(p.name for p in
                              (HERE / "app").glob("*.html"))[0]]
    for rel in sample:
        head_html = _page_head(HERE / rel)
        mw = re.search(r'og:image:width" content="(\d+)"', head_html)
        mh = re.search(r'og:image:height" content="(\d+)"', head_html)
        if (not mw or not mh or size is None
                or (int(mw.group(1)), int(mh.group(1))) != size):
            bad_dims.append(rel)
        if 'og:locale" content="en_CA"' not in head_html:
            bad_locale.append(rel)
    check("standards: og:image declarations match the splash file",
          not bad_dims, str(bad_dims))
    check("standards: og:locale names en_CA", not bad_locale,
          str(bad_locale))

    # The 404 page and the Bing verification file exist.
    f404 = HERE / "404.html"
    check("standards: 404.html exists", f404.exists())
    if f404.exists():
        body = f404.read_text(encoding="utf-8")
        check("standards: 404 page says the page is not found",
              "page not found" in body.lower())
        check("standards: 404 page links back to the directory",
              'href="/"' in body)
        check("standards: 404 page carries header and footer",
              "site-header" in body and "site-footer" in body)
    bing = HERE / "BingSiteAuth.xml"
    check("standards: BingSiteAuth.xml exists with a user entry",
          bing.exists() and "<user>" in bing.read_text(encoding="utf-8"))

    # The shared header carries a Help link on every page (#61): the
    # Standards Review's header-help measure looks for an a or button
    # in <header> labelled or pointing at help.
    no_help = []
    for rel in list(pages) + ["404.html"]:
        text = (HERE / rel).read_text(encoding="utf-8")
        m = re.search(r"<header[\s\S]*?</header>", text)
        if not m or not re.search(
                r'<a [^>]*class="header-help"[^>]*aria-label="Help"',
                m.group(0)):
            no_help.append(rel)
    check("standards: every header carries the Help link", not no_help,
          str(no_help[:5]))


# Measured in the page: text contrast of each web tag against its own
# background, anything wider than the screen, and tags spilling out.
_WEB_MEASURE_JS = """
  function rgb(c){ return c.match(/[\\d.]+/g).map(Number); }
  function lum(c){ var v = c.slice(0,3).map(function(x){ x /= 255;
    return x <= 0.03928 ? x/12.92 : Math.pow((x+0.055)/1.055, 2.4); });
    return 0.2126*v[0] + 0.7152*v[1] + 0.0722*v[2]; }
  function over(top, under){ var a = top.length > 3 ? top[3] : 1;
    return [0,1,2].map(function(i){ return top[i]*a + under[i]*(1-a); }); }
  function backdrop(el){ if (!el) return [255,255,255];
    return over(rgb(getComputedStyle(el).backgroundColor), backdrop(el.parentElement)); }
  function contrast(el){ var bg = backdrop(el);
    var a = lum(over(rgb(getComputedStyle(el).color), bg)), b = lum(bg);
    return (Math.max(a,b)+0.05) / (Math.min(a,b)+0.05); }
  function measure(){
    var tags = [].slice.call(document.querySelectorAll('.web-tag'));
    return {
      contrast: Math.min.apply(null, [21].concat(tags.slice(0, 40).map(contrast))),
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      spill: tags.filter(function(t){
        var box = t.closest('.tile, .detail-card').getBoundingClientRect();
        var r = t.getBoundingClientRect();
        return r.right > box.right + 0.5 || r.left < box.left - 0.5 ||
               t.scrollWidth > t.clientWidth + 1; }).length
    };
  }
"""


def web_checks(apps):
    """Section 13: the Web section (issue #103), at phone and desktop
    width, light and dark."""
    web = [a for a in apps if a.get("platform") == "web"]
    check("web: listings exist", bool(web))
    if not web:
        return

    def slugs(keep):
        return sorted(a["slug"] for a in web if keep(a))

    def tagged(model):
        return slugs(lambda a: model in a["models"])

    def ask(page, js, **kw):
        return json.loads(html_lib.unescape(chrome_eval(page, js, **kw)))

    for width, height in ((390, 844), (1280, 800)):
        for theme in ("light", "dark"):
            at = f"{width}px {theme}"
            d = ask("", _WEB_MEASURE_JS + f"""
              document.documentElement.setAttribute('data-theme', '{theme}');
              var segs = [].slice.call(document.querySelectorAll('#platform-seg .seg'));
              var seg = segs.map(function(b){{
                var r = b.getBoundingClientRect();
                return {{p: b.getAttribute('data-platform'), h: r.height,
                         l: r.left, r: r.right}}; }});
              var preselected = document.querySelector('#platform-seg .seg.on')
                .getAttribute('data-platform');
              document.querySelector('#platform-seg [data-platform="web"]').click();
              var tiles = [].slice.call(document.querySelectorAll('#grid .tile'));
              var m = measure();
              m.seg = seg; m.preselected = preselected; m.tiles = tiles.length;
              m.hero = document.getElementById('hero-title').textContent;
              m.tags = {{}};
              tiles.forEach(function(el){{
                m.tags[el.getAttribute('data-slug')] =
                  [].map.call(el.querySelectorAll('.web-tag'),
                              function(x){{ return x.textContent; }});
              }});
              m.pills = [].map.call(document.querySelectorAll('#attr-pills .pill'),
                                    function(x){{ return x.textContent; }});
              document.title = JSON.stringify(m);
            """, width=width, height=height)
            check(f"web {at}: six choices, Web last",
                  [x["p"] for x in d["seg"]] ==
                  ["", "android", "windows", "macos", "ios", "web"], str(d["seg"]))
            check(f"web {at}: every choice on screen and 44px tall",
                  all(x["h"] >= 44 and x["l"] >= 0 and x["r"] <= width
                      for x in d["seg"]), str(d["seg"]))
            check(f"web {at}: Web is not preselected", d["preselected"] != "web")
            check(f"web {at}: headline", d["hero"] == "Actually free web apps.",
                  d["hero"])
            check(f"web {at}: one tile per listing", d["tiles"] == len(web),
                  f"{d['tiles']} vs {len(web)}")
            wrong = [a["slug"] for a in web if d["tags"].get(a["slug"]) !=
                     (["vibe"] if a["vibe"] else []) +
                     [f"needs {n}" for n in a["needs"]] + a["models"][:2]]
            check(f"web {at}: tiles wear vibe, needs and two models at most",
                  not wrong, str(wrong[:5]))
            check(f"web {at}: both new filters offered",
                  {"Vibe-coded", "Needs special hardware"} <= set(d["pills"]),
                  str(d["pills"]))
            check(f"web {at}: tag contrast 4.5:1", d["contrast"] >= 4.5,
                  str(d["contrast"]))
            check(f"web {at}: no sideways scroll, no tag cut off",
                  d["sw"] <= d["cw"] and d["spill"] == 0,
                  str((d["sw"], d["cw"], d["spill"])))

            # App pages: many models, needs hardware, other platforms.
            for app in (max(web, key=lambda a: len(a["models"])),
                        next(a for a in web if a["needs"]),
                        next(a for a in web if a.get("siblings"))):
                d = ask(f"app/{app['slug']}.html", _WEB_MEASURE_JS + f"""
                  document.documentElement.setAttribute('data-theme', '{theme}');
                  var m = measure();
                  var button = document.querySelector('.get-it a.dl-official');
                  m.text = button.textContent;
                  m.href = button.getAttribute('href');
                  document.title = JSON.stringify(m);
                """, width=width, height=height)
                check(f"web {at} {app['slug']}: button opens the app",
                      d["text"] == "Open the app" and
                      d["href"] == app["downloads"]["official"], str(d))
                check(f"web {at} {app['slug']}: fits, readable",
                      d["sw"] <= d["cw"] and d["spill"] == 0 and
                      d["contrast"] >= 4.5, str(d))

    # A tile title never snaps inside a word on a phone. Explicit
    # hyphenation seams (a soft hyphen, a dash) may break.
    broken = ask("", r"""
      document.querySelector('#platform-seg [data-platform=""]').click();
      var out = [];
      [].forEach.call(document.querySelectorAll('#grid .tile h3'), function(h){
        var walk = document.createTreeWalker(h, 4), n, m, word = /[^\s\u00ad\u2014-]+/g;
        while ((n = walk.nextNode())) while ((m = word.exec(n.data))) {
          /* The line of one letter: its last box, since the first letter
             after a seam also reports the hyphen on the line above. */
          function line(i){
            var r = document.createRange();
            r.setStart(n, i); r.setEnd(n, i + 1);
            var boxes = r.getClientRects();
            return Math.round(boxes[boxes.length - 1].top);
          }
          if (line(m.index) === line(m.index + m[0].length - 1)) continue;
          var whole = document.createRange();
          whole.setStart(n, m.index); whole.setEnd(n, m.index + m[0].length);
          var wide = [].reduce.call(whole.getClientRects(),
                                    function(sum, c){ return sum + c.width; }, 0);
          /* A word wider than the whole tile has to break somewhere. */
          var room = h.closest('.tile-top').clientWidth;
          if (wide <= room) out.push(
            m[0] + ' ' + Math.round(wide) + '/' + room + ' in ' + h.textContent);
        }
      });
      document.title = JSON.stringify(out);
    """, width=390, height=844)
    check("tiles: no title breaks mid-word at 390px", not broken,
          f"{len(broken)}: {broken[:8]}")

    # Filters and search, from All.
    queries = ["vibe", "opus 5.6", "fable 5", "graphics card", "webcam",
               "sonnet 5"]
    d = ask("", f"""
      var out = {{}};
      function shown(){{ return [].map.call(document.querySelectorAll('#grid .tile'),
        function(x){{ return x.getAttribute('data-slug'); }}).sort(); }}
      document.querySelector('#platform-seg [data-platform=""]').click();
      ['vibe', 'needs_hardware'].forEach(function(k){{
        var pill = document.querySelector('#attr-pills [data-attr="' + k + '"]');
        pill.click(); out['pill ' + k] = shown(); pill.click();
      }});
      var box = document.getElementById('search'), qs = {json.dumps(queries)};
      (function next(i){{
        if (i === qs.length) {{ document.title = JSON.stringify(out); return; }}
        box.value = qs[i];
        box.dispatchEvent(new Event('input'));
        setTimeout(function(){{ out[qs[i]] = shown(); next(i + 1); }}, 500);
      }})(0);
    """, vtb=30000)
    vibe = slugs(lambda a: a["vibe"])
    hardware = slugs(lambda a: a["needs"])
    check("web: Vibe-coded filter", d["pill vibe"] == vibe,
          str(len(d["pill vibe"])))
    check("web: hardware filter", d["pill needs_hardware"] == hardware,
          str(d["pill needs_hardware"]))
    check("web: search 'vibe' lists the vibe-coded apps",
          set(vibe) <= set(d["vibe"]))
    for q, model in (("opus 5.6", "Opus 5.6"), ("fable 5", "Fable 5"),
                     ("sonnet 5", "Sonnet 5")):
        check(f"web: search '{q}' lists the apps tagged {model}",
              d[q] == tagged(model),
              str(sorted(set(d[q]) ^ set(tagged(model)))[:5]))
    for q, need in (("graphics card", "graphics card"), ("webcam", "webcam")):
        check(f"web: search '{q}' finds what needs it",
              set(slugs(lambda a: need in a["needs"])) <= set(d[q]), str(d[q][:5]))


def serve():
    """Serve the built tree on PORT; returns once it answers."""
    import os
    import threading

    class H(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    os.chdir(HERE)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    # Condition wait, never a fixed sleep: poll until the server
    # answers, bounded, so a slow start cannot race the first check.
    deadline = time.time() + 10
    while True:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/", timeout=2)
            return srv
        except Exception:
            if time.time() >= deadline:
                raise
            time.sleep(0.1)


def main():
    global PORT
    PORT = int(sys.argv[sys.argv.index("--serve-port") + 1]) if "--serve-port" in sys.argv else 8131

    # 1. Regenerate
    r = subprocess.run([sys.executable, "generate.py"], cwd=HERE, capture_output=True, text=True)
    check("generate.py exits 0", r.returncode == 0, r.stderr[-500:] if r.returncode else "")
    r = subprocess.run(["node", "--check", "assets/app.js"], cwd=HERE, capture_output=True)
    check("app.js syntax OK", r.returncode == 0)

    apps = json.loads((HERE / "data/apps.json").read_text(encoding="utf-8"))
    if "--web-only" in sys.argv:
        srv = serve()
        web_checks(apps)
        srv.shutdown()
        print(f"\n{len(FAILURES)} FAILURES: {FAILURES}" if FAILURES
              else "\nWeb checks passed.")
        return 1 if FAILURES else 0
    m = {a["name"]: (a["category"], a["subcategory"]) for a in apps}

    # 2. Taxonomy placements (the owner's rulings)
    expected = {
        "Chess Clock": ("Games", "Puzzle"),
        "Suspension Setup": ("Lifestyle", "Health"),
        "Krita": ("Media", "Photos"),
        "Jellyfin": ("Media", "Home Theater"),
        "Amaze File Manager": ("Productivity", "Files"),
        "Firefox": ("System", "Internet"),
        "Easer": ("System", "Automate"),
        "Maid": ("System", "Automate"),
        "Jidoujisho": ("Lifestyle", "Education"),
        "Storii - audiobookshelf client": ("Media", "Audio"),
        "BetterCounter": ("Lifestyle", "Health"),
        # Taxonomy v2 (2026-10-11)
        "Google Docs": ("Productivity", "Office"),
        "MJ PDF": ("Media", "Read"),
        "EtchDroid ISO to USB Writer": ("System", "Disks"),
        "CPU Info (open-source)": ("System", "Monitor"),
        "SD Maid 2/SE": ("System", "Maintenance"),
        "PlainApp": ("System", "Internet"),
        "Activity Manager": ("Utilities", "Gadgets"),
    }
    for name, want in expected.items():
        check(f"taxonomy: {name}", m.get(name) == want,
              f"got {m.get(name)}, want {want}")

    # 3. Subcategory shape: Media/Graphics gone, Home Theater exists, etc.
    subs = Counter((a["category"], a["subcategory"]) for a in apps)
    check("Media/Graphics merged into Photos", ("Media", "Graphics") not in subs)
    check("Media/Home Theater exists", ("Media", "Home Theater") in subs)
    check("Utilities/Files moved to System", ("Utilities", "Files") not in subs)
    # Taxonomy v2 (2026-10-11): Productivity top-level, Device split three ways
    check("Productivity/Files exists", ("Productivity", "Files") in subs)
    check("System/Files gone", ("System", "Files") not in subs)
    check("Productivity/Office exists", ("Productivity", "Office") in subs)
    check("System/Device split away", ("System", "Device") not in subs)
    check("System/Disks exists", ("System", "Disks") in subs)
    check("System/Monitor exists", ("System", "Monitor") in subs)
    check("System/Maintenance exists", ("System", "Maintenance") in subs)
    for old in [("Lifestyle", "Finance"), ("Lifestyle", "Navigation"),
                ("Lifestyle", "Tasks"), ("Lifestyle", "Productivity")]:
        check(f"v2: {old[0]}/{old[1]} moved out", old not in subs)
    check("no empty subcategories", all(n > 0 for n in subs.values()))

    # 4. Alphabetical subcategory order in the emitted JS derivation.
    #    (renderSubcats sorts; verify via the live page below.)

    # 4b. Personal Use mechanism (Stage 1, 2026-10-11): a synthetic
    # personal_use record must flow through clean_record into the data,
    # the filter defs, and the built assets. Fails without the Stage 1 fix.
    import importlib.util as _ilu
    _spec = _ilu.spec_from_file_location("gen", HERE / "generate.py")
    _gen = _ilu.module_from_spec(_spec)
    _spec.loader.exec_module(_gen)
    _rec = {"name": "Test Personal App", "package": "test.personal.app",
            "status": "include", "category": "Utilities",
            "subcategory": "Gadgets", "personal_use": True,
            "platform": "android"}
    _out = _gen.clean_record(_rec)
    check("personal_use: field set", _out.get("personal_use") is True,
          str(_out.get("personal_use")))
    check("personal_use: search tag", "personal use" in _out.get("tags", []),
          str(_out.get("tags")))
    check("personal_use: filter attr def",
          ("personal_use", "Personal Use") in _gen.FILTER_ATTRS)
    check("personal_use: attr matcher",
          _gen._attr_matches_py(_out, "personal_use") is True)
    _app_js = (HERE / "assets/app.js").read_text()
    check("personal_use: tile badge in app.js",
          'personal-use' in _app_js and 'personalBadge' in _app_js)
    _css = (HERE / "assets/styles.css").read_text()
    check("personal_use: badge CSS", ".personal-use {" in _css)
    _detail_src = (HERE / "generate.py").read_text()
    check("personal_use: detail note wired",
          "personal-use-note" in _detail_src)

    # 4c. Windows download sources (Stage 2, 2026-10-11): a synthetic
    # Windows record must produce the downloads structure and render the
    # official download prominently. Fails without the Stage 2 fix.
    _wrec = {"name": "Test Windows App", "package": "test.windows.app",
             "status": "include", "category": "Utilities",
             "subcategory": "Gadgets", "platform": "windows",
             "official_url": "https://example.com/download",
             "alt_downloads": [{"label": "PortableApps",
                                "url": "https://example.com/portable"}]}
    _wout = _gen.clean_record(_wrec)
    check("windows: downloads structure",
          _wout.get("downloads", {}).get("official") == "https://example.com/download" and
          len(_wout["downloads"]["alternatives"]) == 1,
          str(_wout.get("downloads")))
    _forms = _gen.FeedbackForms()
    _whtml = _gen.build_detail(_wout, _forms)
    check("windows: official download button",
          "Download from the developer" in _whtml and
          "https://example.com/download" in _whtml)
    check("windows: alternative labeled", "PortableApps" in _whtml)
    _arec = {"name": "Test Android App", "package": "test.android.app",
             "status": "include", "category": "Utilities",
             "subcategory": "Gadgets", "platform": "android",
             "stores": {"play": "https://example.com/play"}}
    _ahtml = _gen.build_detail(_gen.clean_record(_arec), _forms)
    check("android: store badges unchanged",
          "store-badge" in _ahtml and "Download from the developer" not in _ahtml)

    # 4e. Windows download completeness (2026-10-12): every Windows
    # listing must have at least one download URL (official primary or
    # alternative). An empty "Get it" section must never ship.
    _win_apps = [a for a in apps if a.get("platform") == "windows"]
    _no_dl = [a["name"] for a in _win_apps
              if not ((a.get("downloads") or {}).get("official")) and
              not ((a.get("downloads") or {}).get("alternatives"))]
    check("windows: every listing has a download",
          not _no_dl, f"{len(_no_dl)} without: {_no_dl[:5]}")
    _no_official = [a["name"] for a in _win_apps
                    if not ((a.get("downloads") or {}).get("official"))]
    # Official URL missing is a warning, not a failure: some listings
    # legitimately use a maintained distributor as primary.
    if _no_official:
        print(f"  [note] {len(_no_official)} Windows apps without official_url "
              f"(using distributor primary): {_no_official[:5]}")
    # 4f. Sibling cross-linking (Stage 3, 2026-10-11): only the newer
    # listing names its sibling; both pages must link each other.
    # Fails without the Stage 3 fix.
    _sib_a = _gen.clean_record({"name": "Test Sib A", "package": "test.sib.a",
                                "status": "include", "category": "Utilities",
                                "subcategory": "Gadgets", "platform": "android"})
    _sib_w = _gen.clean_record({"name": "Test Sib W", "package": "test.sib.w",
                                "status": "include", "category": "Utilities",
                                "subcategory": "Gadgets", "platform": "windows",
                                "sibling": "test.sib.a"})
    _gen.resolve_siblings([_sib_a, _sib_w])
    check("sibling: forward link",
          _sib_w.get("sibling_slug") == _sib_a["slug"] and
          _sib_w.get("sibling_platform") == "android",
          str((_sib_w.get("sibling_slug"), _sib_w.get("sibling_platform"))))
    check("sibling: backlink automatic",
          _sib_a.get("sibling_slug") == _sib_w["slug"] and
          _sib_a.get("sibling_platform") == "windows")
    _sib_html = _gen.build_detail(_sib_w, _forms)
    check("sibling: detail renders link",
          "Also available on" in _sib_html and
          f'/app/{_sib_a["slug"]}.html' in _sib_html and ">Android<" in _sib_html)

    # 4g. Site standards (fleet standard, 2026-10-28).
    standards_checks()
    if "--standards-only" in sys.argv:
        print()
        if FAILURES:
            print(f"{len(FAILURES)} FAILURES: {FAILURES}")
            return 1
        print("All standards checks passed.")
        return 0

    # 4h. Internal linking (issue #52): the spine (home -> category
    # pages -> subcategory pages -> app pages), a doorway per
    # subcategory (its strongest apps first), and clusters (each app
    # page links its same-subcategory neighbours). Measured on the
    # generated files themselves, static links only — the shape a
    # crawler sees before any of the directory's JavaScript runs.
    _link_fns = ("category_path", "subcategory_path", "doorway_order",
                 "resolve_clusters", "build_category_page",
                 "build_subcategory_page")
    _has_linking = all(hasattr(_gen, n) for n in _link_fns)
    check("linking: generator carries the hub builders", _has_linking)
    if _has_linking:
        def _hrefs(rel):
            text = (HERE / rel).read_text(encoding="utf-8")
            out = []
            for h in re.findall(r'href="([^"]*)"', text):
                if not h.startswith("/") or h.startswith("//"):
                    continue
                h = h.split("#")[0].split("?")[0]
                if h.endswith(".html"):
                    h = h[:-5]
                if len(h) > 1 and h.endswith("/"):
                    h = h[:-1]
                out.append(h or "/")
            return out

        def _rel_of(path):
            return "index.html" if path == "/" else path.lstrip("/") + ".html"

        def _article_hrefs(rel):
            # A hub page's own links, scoped to its article: the
            # shared header and footer carry their own app link,
            # which is not part of the hub's listing.
            text = (HERE / rel).read_text(encoding="utf-8")
            m = re.search(r'<article class="detail-card">(.*?)</article>',
                          text, re.S)
            if not m:
                return []
            out = []
            for h in re.findall(r'href="([^"]*)"', m.group(1)):
                if h.startswith("/app/"):
                    out.append(h[:-5] if h.endswith(".html") else h)
                elif h.startswith("/"):
                    out.append(h)
            return out

        _by_slug = {a["slug"]: a for a in apps}
        _groups = {}
        for a in apps:
            _groups.setdefault((a["category"], a["subcategory"]),
                               []).append(a)
        _cats = sorted({c for c, _ in _groups})

        # Hub pages stand for every category and subcategory.
        _missing = []
        for c in _cats:
            if not (HERE / (_gen.category_path(c) + ".html")).exists():
                _missing.append(c)
            for s in sorted(s for (cc, s) in _groups if cc == c):
                if not (HERE / (_gen.subcategory_path(c, s)
                                + ".html")).exists():
                    _missing.append(f"{c}/{s}")
        check("linking: every category and subcategory has a page",
              not _missing, str(_missing[:5]))

        # The home page links every category page in its static HTML.
        _index_hrefs = set(_hrefs("index.html"))
        check("linking: home links every category page",
              all("/" + _gen.category_path(c) in _index_hrefs
                  for c in _cats))

        # Click-depth: BFS over static links from home; every app
        # page within two clicks.
        _pages = {"index.html", "suggest.html", "what-is-free.html", "about.html", "help.html",
                  "terms.html"}
        _pages |= {f"app/{f.name}" for f in (HERE / "app").glob("*.html")}
        if (HERE / "category").is_dir():
            _pages |= {f.relative_to(HERE).as_posix()
                       for f in (HERE / "category").rglob("*.html")}
        _depth = {"/": 0}
        _queue = ["/"]
        while _queue:
            _cur = _queue.pop(0)
            for _nxt in _hrefs(_rel_of(_cur)):
                if _rel_of(_nxt) in _pages and _nxt not in _depth:
                    _depth[_nxt] = _depth[_cur] + 1
                    _queue.append(_nxt)
        _too_deep = [a["slug"] for a in apps
                     if _depth.get(f"/app/{a['slug']}", 99) > 2]
        check("linking: every app page within two clicks of home",
              not _too_deep, str(_too_deep[:5]))

        # Doorways: each subcategory page lists its apps strongest
        # first, all of them; each category page links every app in
        # the category and every one of its subcategory pages.
        _bad_order = []
        for (c, s), group in sorted(_groups.items()):
            _want = [a["slug"] for a in _gen.doorway_order(group)]
            _got = [h[len("/app/"):] for h in
                    _article_hrefs(_gen.subcategory_path(c, s) + ".html")
                    if h.startswith("/app/")]
            if _got != _want:
                _bad_order.append(f"{c}/{s}")
        check("linking: subcategory pages list strongest apps first",
              not _bad_order, str(_bad_order[:5]))
        _bad_cat = []
        for c in _cats:
            _href_list = _article_hrefs(_gen.category_path(c) + ".html")
            _want_apps = {a["slug"] for a in apps if a["category"] == c}
            _got_apps = {h[len("/app/"):] for h in _href_list
                         if h.startswith("/app/")}
            _want_subs = {"/" + _gen.subcategory_path(c, s)
                          for (cc, s) in _groups if cc == c}
            if _got_apps != _want_apps or not _want_subs <= set(_href_list):
                _bad_cat.append(c)
        check("linking: category pages link their whole category",
              not _bad_cat, str(_bad_cat[:5]))

        # Clusters: in a subcategory with company, every app page's
        # cluster section links at least one other app of the
        # subcategory, nothing outside it, and the subcategory's
        # strongest other app.
        _bad_cluster = []
        for (c, s), group in sorted(_groups.items()):
            if len(group) < 2:
                continue
            _ordered = _gen.doorway_order(group)
            for a in group:
                _html = (HERE / f"app/{a['slug']}.html").read_text(
                    encoding="utf-8")
                _m = re.search(r'<div class="cluster">(.*?)</div>',
                               _html, re.S)
                _links = ([] if not _m else
                          [h[len("/app/"):] for h in
                           re.findall(r'href="(/app/[^"]*)"',
                                      _m.group(1))])
                _want_top = next(b["slug"] for b in _ordered
                                 if b["slug"] != a["slug"])
                if (not _links or _want_top not in _links or
                        any((_by_slug[l]["category"],
                             _by_slug[l]["subcategory"]) != (c, s)
                            for l in _links)):
                    _bad_cluster.append(a["slug"])
        check("linking: app pages link their subcategory cluster",
              not _bad_cluster, str(_bad_cluster[:5]))

        # The ordering and cluster rules themselves, on synthetic
        # records: rated before unrated, highest first, name breaks
        # ties; a big subcategory's cluster is capped, never names
        # the app itself, and carries the doorway app from every
        # other page in the subcategory.
        def _mk(name, rating=None):
            rec = _gen.clean_record(
                {"name": name,
                 "package": "test." + name.lower().replace(" ", "."),
                 "status": "include", "category": "Utilities",
                 "subcategory": "Gadgets", "platform": "android"})
            rec["rating"] = rating
            return rec

        _synth = [_mk("Zulu", "3.0"), _mk("Alpha", "4.9"),
                  _mk("Mid", None), _mk("Beta", "4.9")]
        _ord = [a["name"] for a in _gen.doorway_order(_synth)]
        check("linking: doorway order is rated first, highest first",
              _ord == ["Alpha", "Beta", "Zulu", "Mid"], str(_ord))
        _big = [_mk(f"App {i:02d}", str(5.0 - i * 0.1)) for i in range(20)]
        _gen.resolve_clusters(_big)
        _door = _gen.doorway_order(_big)[0]
        check("linking: cluster capped and carries the doorway app",
              all(len(a["cluster"]) <= 12 for a in _big) and
              all(_door["slug"] in {p["slug"] for p in a["cluster"]}
                  for a in _big[1:]),
              str([len(a.get("cluster", [])) for a in _big]))
        check("linking: cluster excludes the app itself",
              all(a["slug"] not in {p["slug"] for p in a["cluster"]}
                  for a in _big))

    # Serve + browser checks
    srv = serve()

    # 5. Collapsed state: zero height, no overlap, gap to attr pills.
    t = chrome_eval("", """
      var col = document.getElementById('sub-collapse');
      var cat = document.getElementById('category-chips');
      var attr = document.getElementById('attr-pills');
      var cb = cat.getBoundingClientRect(), ab = attr.getBoundingClientRect();
      document.title = JSON.stringify({
        h: col.getBoundingClientRect().height,
        op: getComputedStyle(col).opacity,
        gap: ab.top - cb.bottom
      });
    """)
    d = json.loads(t)
    check("collapsed: zero height", d["h"] < 1, t)
    check("collapsed: invisible", float(d["op"]) == 0, t)
    check("collapsed: gap to attr row >= 8px (no overlap)", d["gap"] >= 8, t)

    # 6. Open state: visible, gap to attr row, alphabetical chips.
    # NOTE: transitions are disabled in this probe. Under
    # --virtual-time-budget the CSS animation clock freezes (getAnimations
    # showed the open transitions stuck at running@0), so the row's class
    # gets added but computed height/opacity never leave the closed values.
    # Real browsers animate it fine; here we assert the end state.
    # Polls (bounded) instead of a fixed sleep so slow loads don't flake.
    t = chrome_eval("", """
      var killAnim = document.createElement('style');
      killAnim.textContent = '*{transition:none !important;animation:none !important}';
      document.head.appendChild(killAnim);
      document.querySelector('#category-chips [data-cat="Utilities"]').click();
      var tries = 0;
      var iv = setInterval(function(){
        tries++;
        var col = document.getElementById('sub-collapse');
        var h = col.getBoundingClientRect().height;
        var op = getComputedStyle(col).opacity;
        if ((h > 20 && op === "1") || tries >= 25) {
          clearInterval(iv);
          var sub = document.getElementById('subcategory-chips');
          var attr = document.getElementById('attr-pills');
          var sb = sub.getBoundingClientRect(), ab = attr.getBoundingClientRect();
          var names = [];
          sub.querySelectorAll('.chip').forEach(function(c){ names.push(c.textContent); });
          var sorted = names.slice().sort(function(a,b){
            return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
          document.title = JSON.stringify({
            h: h,
            op: op,
            gap: ab.top - sb.bottom,
            alpha: JSON.stringify(names) === JSON.stringify(sorted),
            names: names.join(','),
            polls: tries
          });
        }
      }, 200);
    """)
    d = json.loads(t)
    check("open: visible with height", d["h"] > 20 and float(d["op"]) == 1, t)
    check("open: gap to attr row >= 8px", d["gap"] >= 8, t)
    check("open: subcategories alphabetical", d["alpha"], d.get("names", t))

    # 7. Stable height across subcategory selection (the 31px->37px jump).
    # Transitions disabled: under --virtual-time-budget the open animation
    # timing is racy (h1 measured 0 / 37.3 / 38.7 across runs); assert the
    # end state like test 6 does.
    t = chrome_eval("", """
      var killAnim = document.createElement('style');
      killAnim.textContent = '*{transition:none !important;animation:none !important}';
      document.head.appendChild(killAnim);
      document.querySelector('#category-chips [data-cat="Utilities"]').click();
      setTimeout(function(){
        var sub = document.getElementById('subcategory-chips');
        var h1 = sub.getBoundingClientRect().height;
        document.querySelector('#subcategory-chips [data-subcat="Time"]').click();
        setTimeout(function(){
          var h2 = sub.getBoundingClientRect().height;
          document.querySelector('#subcategory-chips [data-subcat="Apps"]').click();
          setTimeout(function(){
            var h3 = sub.getBoundingClientRect().height;
            document.title = JSON.stringify({h1:h1, h2:h2, h3:h3});
          }, 700);
        }, 700);
      }, 900);
    """)
    d = json.loads(t)
    stable = abs(d["h1"] - d["h2"]) < 1 and abs(d["h2"] - d["h3"]) < 1
    check("open: height stable across subcategory selection", stable, t)

    # 8. Mobile: subcategory row scrolls horizontally.
    t = chrome_eval("", """
      document.querySelector('#category-chips [data-cat="System"]').click();
      setTimeout(function(){
        var sub = document.getElementById('subcategory-chips');
        document.title = JSON.stringify({
          scrollW: sub.scrollWidth, clientW: sub.clientWidth,
          overflowX: getComputedStyle(sub).overflowX
        });
      }, 900);
    """, width=390, height=844)
    d = json.loads(t)
    check("mobile: subcategory row scrolls (scrollWidth > clientWidth)",
          d["scrollW"] > d["clientW"] + 20, t)

    # 8b. The header is the Standards' 56px band (#61), desktop and
    # phone, both modes; the Standards Review accepts 55 to 57.
    for mode in ("playful", "geek"):
        for w, h in ((1280, 800), (390, 844), (320, 640)):
            t = chrome_eval("", f"""
              document.documentElement.setAttribute('data-mode', '{mode}');
              setTimeout(function(){{
                var hd = document.querySelector('header');
                document.title = JSON.stringify({{
                  h: Math.round(hd.getBoundingClientRect().height),
                  sw: document.documentElement.scrollWidth,
                  help: Math.round(hd.querySelector('.header-help')
                                   .getBoundingClientRect().right)}});
              }}, 300);
            """, width=w, height=h)
            d = json.loads(t)
            check(f"header: 56px tall at {w}px, {mode} mode",
                  55 <= d["h"] <= 57, t)
            check(f"header: no sideways scroll at {w}px, {mode} mode",
                  d["sw"] <= w, t)
            check(f"header: Help stands inside the screen at {w}px, "
                  f"{mode} mode", d["help"] <= w, t)

    # 9. Platform filter: Windows button filters the grid and the hero
    # follows. (Windows launch, 2026-10-12.)
    t = chrome_eval("", f"""
      var winSlugs = {json.dumps([a["slug"] for a in apps if a.get("platform") == "windows"])};
      document.querySelector('.platform-seg [data-platform="windows"]').click();
      setTimeout(function(){{
        var hero = document.getElementById('hero-title').textContent;
        var tiles = document.querySelectorAll('#grid .tile');
        var vis = 0, bad = 0;
        tiles.forEach(function(el){{
          if (el.offsetParent === null) return;
          vis++;
          if (winSlugs.indexOf(el.getAttribute('data-slug')) < 0) bad++;
        }});
        document.title = JSON.stringify({{hero: hero, vis: vis, bad: bad}});
      }}, 1200);
    """)
    d = json.loads(t)
    check("platform: Windows hero copy", d["hero"] == "Actually free Windows apps.", t)
    check("platform: Windows grid non-empty", d["vis"] > 0, t)
    check("platform: Windows grid has only Windows tiles", d["bad"] == 0, t)

    # 10. Filter survives tile -> detail -> back: set filters, reload the
    # page (what back-button navigation does), filters are restored.
    # (Decided 2026-10-12.)
    t = chrome_eval("", """
      if (!sessionStorage.getItem('af-test-phase')) {
        sessionStorage.setItem('af-test-phase', '1');
        document.querySelector('.platform-seg [data-platform="windows"]').click();
        setTimeout(function(){
          document.querySelector('#category-chips [data-cat="Games"]').click();
          setTimeout(function(){ location.reload(); }, 500);
        }, 600);
      } else {
        sessionStorage.removeItem('af-test-phase');
        setTimeout(function(){
          var segOn = document.querySelector('.platform-seg [data-platform="windows"]').classList.contains('on');
          var catOn = document.querySelector('#category-chips [data-cat="Games"]').classList.contains('on');
          var hero = document.getElementById('hero-title').textContent;
          var tiles = document.querySelectorAll('#grid .tile').length;
          document.title = JSON.stringify({segOn: segOn, catOn: catOn, hero: hero, tiles: tiles});
        }, 2500);
      }
    """)
    d = json.loads(t)
    check("filters: platform restored after reload", d["segOn"], t)
    check("filters: category restored after reload", d["catOn"], t)
    check("filters: hero follows restored platform", d["hero"] == "Actually free Windows apps.", t)
    check("filters: grid non-empty after restore", d["tiles"] > 0, t)

    # 11. Arrival auto-detect (decided 2026-10-16): a fresh visit with no
    # saved filters preselects the visitor's own platform, headline
    # included; one tap on All clears it; platforms with no listings and
    # unknown platforms land on All. Each probe clears saved filters and
    # reloads once so the arrival is genuinely fresh.
    UA_ANDROID = ("Mozilla/5.0 (Linux; Android 14; Pixel 8) "
                  "AppleWebKit/537.36 (KHTML, like Gecko) "
                  "Chrome/126.0.0.0 Mobile Safari/537.36")
    UA_WINDOWS = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                  "AppleWebKit/537.36 (KHTML, like Gecko) "
                  "Chrome/126.0.0.0 Safari/537.36")
    UA_LINUX = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
    UA_IPHONE = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                 "AppleWebKit/605.1.15 (KHTML, like Gecko) "
                 "Version/17.0 Mobile/15E148 Safari/604.1")

    def arrival_probe(phase_key, measure_js):
        return f"""
      if (!sessionStorage.getItem('{phase_key}')) {{
        sessionStorage.setItem('{phase_key}', '1');
        sessionStorage.removeItem('af-filters');
        location.reload();
      }} else {{
        sessionStorage.removeItem('{phase_key}');
        setTimeout(function(){{ {measure_js} }}, 1600);
      }}
    """

    # 11a. Android arrival: Android preselected, hero follows, grid is
    # Android-only, and tapping All restores the full grid.
    t = chrome_eval("", arrival_probe("af-test-arrive-android", f"""
          var andSlugs = {json.dumps([a["slug"] for a in apps if a.get("platform") == "android"])};
          var segOn = document.querySelector('.platform-seg [data-platform="android"]').classList.contains('on');
          var hero = document.getElementById('hero-title').textContent;
          var tiles = document.querySelectorAll('#grid .tile');
          var bad = 0;
          tiles.forEach(function(el){{ if (andSlugs.indexOf(el.getAttribute('data-slug')) < 0) bad++; }});
          var visBefore = tiles.length;
          document.querySelector('.platform-seg [data-platform=""]').click();
          setTimeout(function(){{
            var allSegOn = document.querySelector('.platform-seg [data-platform=""]').classList.contains('on');
            var total = document.querySelectorAll('#grid .tile').length;
            document.title = JSON.stringify({{segOn: segOn, hero: hero, visBefore: visBefore,
              bad: bad, allSegOn: allSegOn, totalAfterClear: total}});
          }}, 900);
    """), ua=UA_ANDROID)
    d = json.loads(t)
    check("arrive: Android segment preselected", d["segOn"], t)
    check("arrive: Android hero copy", d["hero"] == "Actually free Android apps.", t)
    check("arrive: Android grid non-empty", d["visBefore"] > 0, t)
    check("arrive: Android grid has only Android tiles", d["bad"] == 0, t)
    check("arrive: one tap on All clears", d["allSegOn"] and d["totalAfterClear"] == len(apps), t)

    # 11b. Windows arrival: Windows preselected, hero follows.
    t = chrome_eval("", arrival_probe("af-test-arrive-windows", """
          var segOn = document.querySelector('.platform-seg [data-platform="windows"]').classList.contains('on');
          var hero = document.getElementById('hero-title').textContent;
          document.title = JSON.stringify({segOn: segOn, hero: hero});
    """), ua=UA_WINDOWS)
    d = json.loads(t)
    check("arrive: Windows segment preselected", d["segOn"], t)
    check("arrive: Windows hero copy", d["hero"] == "Actually free Windows apps.", t)

    # 11c. Unknown platform (Linux desktop): no filter applied.
    t = chrome_eval("", arrival_probe("af-test-arrive-linux", """
          var allOn = document.querySelector('.platform-seg [data-platform=""]').classList.contains('on');
          var hero = document.getElementById('hero-title').textContent;
          var total = document.querySelectorAll('#grid .tile').length;
          document.title = JSON.stringify({allOn: allOn, hero: hero, total: total});
    """), ua=UA_LINUX)
    d = json.loads(t)
    check("arrive: unknown platform lands on All", d["allOn"], t)
    check("arrive: unknown platform hero copy", d["hero"] == "Actually free apps.", t)
    check("arrive: unknown platform sees full grid", d["total"] == len(apps), t)

    # 11d. iPhone arrival: iOS listings exist (since 2026-10-16), so the
    # iOS segment is preselected and the hero follows.
    t = chrome_eval("", arrival_probe("af-test-arrive-iphone", """
          var segOn = document.querySelector('.platform-seg [data-platform="ios"]').classList.contains('on');
          var hero = document.getElementById('hero-title').textContent;
          var total = document.querySelectorAll('#grid .tile').length;
          document.title = JSON.stringify({segOn: segOn, hero: hero, total: total});
    """), ua=UA_IPHONE)
    d = json.loads(t)
    check("arrive: iPhone segment preselected", d["segOn"], t)
    check("arrive: iPhone hero copy", d["hero"] == "Actually free iOS apps.", t)
    check("arrive: iPhone grid non-empty", d["total"] > 0, t)

    # 12. Saved state vs auto-detect (decided 2026-10-16): he visited on
    # his Android phone, saw the Android view, then it reverted to All.
    # Cause: the pre-detection build had already saved a filter state
    # with platform "" into the tab session, and the new build treated
    # that saved default as a deliberate choice, skipping detection.
    # Rule: detection applies unless the visitor has actually chosen a
    # platform (platformChosen). A saved "" with no choice behind it is
    # not a choice. Each probe seeds af-filters, reloads, then measures.
    def seeded_probe(phase_key, saved, measure_js):
        return f"""
      if (!sessionStorage.getItem('{phase_key}')) {{
        sessionStorage.setItem('{phase_key}', '1');
        sessionStorage.setItem('af-filters', {json.dumps(json.dumps(saved))});
        location.reload();
      }} else {{
        sessionStorage.removeItem('{phase_key}');
        setTimeout(function(){{ {measure_js} }}, 1600);
      }}
    """
    SAVED_DEFAULT = {"query": "", "cat": "", "subcat": "", "platform": "",
                     "attrs": {}, "stores": {}, "sort": "name"}

    # 12a. Saved default (no choice ever made) under an Android UA:
    # detection must still apply.
    t = chrome_eval("", seeded_probe("af-test-seed-default", SAVED_DEFAULT, """
          var segOn = document.querySelector('.platform-seg [data-platform="android"]').classList.contains('on');
          var hero = document.getElementById('hero-title').textContent;
          document.title = JSON.stringify({segOn: segOn, hero: hero});
    """), ua=UA_ANDROID)
    d = json.loads(t)
    check("saved: untouched default does not block detection", d["segOn"], t)
    check("saved: hero follows detection over default", d["hero"] == "Actually free Android apps.", t)

    # 12b. Deliberate All (platformChosen) under an Android UA: the
    # visitor's tap wins, detection stays out.
    t = chrome_eval("", seeded_probe("af-test-seed-all",
                    dict(SAVED_DEFAULT, platformChosen=True), """
          var allOn = document.querySelector('.platform-seg [data-platform=""]').classList.contains('on');
          var hero = document.getElementById('hero-title').textContent;
          document.title = JSON.stringify({allOn: allOn, hero: hero});
    """), ua=UA_ANDROID)
    d = json.loads(t)
    check("saved: deliberate All beats detection", d["allOn"], t)
    check("saved: deliberate All hero copy", d["hero"] == "Actually free apps.", t)

    # 12c. Deliberate Windows under an Android UA: explicit choice wins.
    t = chrome_eval("", seeded_probe("af-test-seed-windows",
                    dict(SAVED_DEFAULT, platform="windows", platformChosen=True), """
          var segOn = document.querySelector('.platform-seg [data-platform="windows"]').classList.contains('on');
          var hero = document.getElementById('hero-title').textContent;
          document.title = JSON.stringify({segOn: segOn, hero: hero});
    """), ua=UA_ANDROID)
    d = json.loads(t)
    check("saved: deliberate Windows beats Android detection", d["segOn"], t)
    check("saved: deliberate Windows hero copy", d["hero"] == "Actually free Windows apps.", t)

    web_checks(apps)

    srv.shutdown()
    print()
    if FAILURES:
        print(f"{len(FAILURES)} FAILURES: {FAILURES}")
        return 1
    print("All tests passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
