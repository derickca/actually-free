#!/usr/bin/env python3
"""Header and footer: the Certifiable Media standard (issue #111).

agents-policy standards/product/certifiable-media/look.html,
CM-LOOK-18 to 28, plus the Terms page (EV-HELP-1, 2, 14, 15).

Checked from the built HTML, on every page: CM-LOOK-18, 19, 20,
22, 23, 26 (colours and order), 27 (icon and title, no tagline),
28 (order of the groups).
Checked in a browser, on one page of every kind: CM-LOOK-21, 24,
25, 26 (size and shape), 27 (size, font, colour), and the 44 px,
contrast, one-line-name and theme-button bars.

Geek mode keeps its own look and is exempt (EX-34): it is checked
for overlap, sideways scroll, contrast, the hidden bar and the switch.

Run generate.py first. Usage: python3 test_header_footer.py
"""
import hashlib
import html as html_lib
import json
import re
import socket
import sys
from pathlib import Path

import test_site

HERE = Path(__file__).resolve().parent
FLAG_SHA = "ad0a5a8d19cda7267c6f43455f0b4219bdebbbc4ffa7e6235b011aa4c16a16b4"
COLOURS = ["#a4bc45", "#00eeb9", "#07b9a7", "#372f8f", "#eb208c",
           "#f9552c", "#fa8c2e"]
TAGLINE = "Find the free apps they"

passed = 0
failed = []


def check(name, ok, detail=""):
    global passed
    if ok:
        passed += 1
    else:
        failed.append(name)
        print(f"FAIL {name}" + (f" — {str(detail)[:300]}" if detail else ""))


def read(rel):
    p = HERE / rel
    return p.read_text(encoding="utf-8") if p.exists() else ""


def all_pages():
    pages = ["index.html", "suggest.html", "what-is-free.html",
             "about.html", "help.html", "terms.html", "404.html"]
    for d in ("app", "category"):
        pages += sorted(f.relative_to(HERE).as_posix()
                        for f in (HERE / d).rglob("*.html"))
    return pages


def one(pattern, text):
    m = re.search(pattern, text, re.S)
    return m.group(0) if m else ""


def static_checks():
    pages = all_pages()
    bad = {}
    headers, footers = set(), set()

    def want(rule, rel, ok):
        if not ok:
            bad.setdefault(rule, []).append(rel)

    links = [("/about", "About"), ("/terms", "Terms"),
             ("/suggest", "Feedback"), ("/what-is-free", "What Is Free?")]
    for rel in pages:
        page = read(rel)
        header = one(r"<header\b.*?</header>", page)
        footer = one(r"<footer\b.*?</footer>", page)
        headers.add(header)
        footers.add(footer)
        want("CM-LOOK-18 one header and one footer", rel,
             page.count("<header") == 1 and page.count("<footer") == 1
             and header and footer)
        for rule, part in (("CM-LOOK-19 bar in the header", header),
                           ("CM-LOOK-20 bar in the footer", footer)):
            want(rule, rel, part.count('class="cm-bar') == 1)
            want("CM-LOOK-26 seven colours in order", rel,
                 re.findall(r"background:(#[0-9a-f]{6})", part) == COLOURS)
        row = one(r'<p class="foot-links">.*?</p>', footer)
        want("CM-LOOK-22 footer links", rel,
             re.findall(r'<a href="([^"]*)">([^<]*)</a>', row) == links)
        lines = one(r'<div class="foot-lines">.*?</div>', footer)
        text = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", p)).strip()
                for p in re.findall(r"<p[^>]*>(.*?)</p>", lines, re.S)]
        want("CM-LOOK-23 closing lines and flag", rel,
             len(text) == 3
             and re.fullmatch(r"Actually Free © \d{4}", text[0])
             and text[1:] == ["Made by Certifiable Media",
                              "Certifiably creative."]
             and '<img src="/assets/flag-ca.svg" alt="Canada"' in lines
             and "\U0001F1E8" not in page)
        want("CM-LOOK-23 order: links, bar, closing lines", rel,
             0 <= footer.find("foot-links") < footer.find("cm-bar")
             < footer.find("foot-lines"))
        want("CM-LOOK-27 icon and text title, no tagline", rel,
             'id="mascot"' in header
             and '<span class="brand-title">Actually Free</span>' in header
             and TAGLINE not in header)
        order = [header.find(s) for s in (
            'class="brand"', 'class="head-right"',
            'data-mode="playful"', 'id="theme-btn"', 'class="header-help"',
            'class="cm-bar')]
        want("CM-LOOK-28 navigation left, controls right", rel,
             -1 not in order and order == sorted(order))
    for rule in ("CM-LOOK-18 one header and one footer",
                 "CM-LOOK-19 bar in the header",
                 "CM-LOOK-20 bar in the footer",
                 "CM-LOOK-22 footer links", "CM-LOOK-23 closing lines and flag",
                 "CM-LOOK-23 order: links, bar, closing lines",
                 "CM-LOOK-26 seven colours in order",
                 "CM-LOOK-27 icon and text title, no tagline",
                 "CM-LOOK-28 navigation left, controls right"):
        check(rule, rule not in bad,
              f"{len(bad.get(rule, []))} of {len(pages)}: {bad.get(rule, [])[:4]}")
    check("CM-LOOK-18 the same header on every page", len(headers) == 1,
          f"{len(headers)} variants")
    check("CM-LOOK-18 the same footer on every page", len(footers) == 1,
          f"{len(footers)} variants")

    long_text = ("hand-curated directory of Android, Windows, Mac, iPhone "
                 "and web apps")
    check("the long description is on About",
          long_text in one(r"<main.*?</main>", read("about.html")))
    check("the long description is in no other page's footer",
          not [p for p in pages if p != "about.html"
               and "hand-curated" in one(r"<footer\b.*?</footer>", read(p))])

    gone = [p for p in pages if re.search(r"QR Cards|derickca-qr-cards", read(p))]
    check("QR Cards is on no page (#112)", not gone, gone[:4])
    for rel in ("data/apps.json", "sitemap.xml", "sw.js", "assets/styles.css",
                "assets/app.js", "generate.py", "README.md",
                "tools/taxonomy_check.py"):
        check(f"QR Cards is not in {rel} (#112)",
              not re.search(r"QR.?Cards|qr-cards|qr-appicon|QR_GLYPH", read(rel), re.I))
    check("the old QR Cards address is redirected to Lit.Fish (#112)",
          all(x in read(".github/scripts/www_redirect.py") for x in (
              '"/app/derickca-qr-cards"', '"/app/derickca-qr-cards.html"',
              "https://lit.fish/", "RULES = [RULE, QR_RULE]")))
    check("the removal is declared for the deploy's tripwire (#112)",
          "\n/app/derickca-qr-cards " in read("retired-pages.txt"))

    flag = HERE / "assets" / "flag-ca.svg"
    check("CM-LOOK-23 the flag is the design system's file, unchanged",
          flag.exists()
          and hashlib.sha256(flag.read_bytes()).hexdigest() == FLAG_SHA)
    check("the tagline stays on the home page under the heading",
          re.search(r'</h1>\s*<p class="tagline">.*?' + TAGLINE,
                    read("index.html"), re.S) is not None)

    terms = read("terms.html")
    check("EV-HELP-1 /terms is titled Terms of Use",
          "<title>Terms of Use</title>" in terms
          and "<h1>Terms of Use</h1>" in terms)
    crumbs = one(r'<nav class="crumbs".*?</nav>', terms)
    check("EV-HELP-2 breadcrumb Help › Terms of Use above the heading",
          '<a href="/help">Help</a>' in crumbs and "›" in crumbs
          and "Terms of Use" in crumbs
          and terms.find('class="crumbs"') < terms.find("<h1>"))
    check("EV-HELP-14 opening line",
          "These are the Terms of Use for Actually Free." in terms)
    check("EV-HELP-15 last updated date",
          re.search(r"Last updated \w+ \d{1,2}, \d{4}", terms) is not None)
    check("EV-HELP-1 a named Privacy section holding the counting line",
          re.search(r"<h2[^>]*>Privacy</h2>.*We count clicks, not people\.",
                    terms, re.S) is not None)
    # The owner's standing rule: what it means for the reader, no mechanics.
    said = re.findall(r"<p>(.*?)</p>", one(r"<h2>Privacy</h2>.*?</main>", terms))
    check("Privacy says only what a visit and a message mean for the reader",
          said == [
              "We count clicks, not people. We set no cookies, ask for no "
              "account and do not learn your name.",
              "When you open a page, we count the visit, the site you came "
              "from and roughly where in the world you are. When you send a "
              "suggestion or a report, we receive what you typed and the page "
              "it is about.",
              "Your browser remembers your theme, your Playful or Geek choice "
              "and your filters on your own device."], said)
    check("Help links to the Terms of Use",
          '<a href="/terms">Terms of Use</a>' in read("help.html"))
    check("sitemap lists /terms",
          "/terms</loc>" in read("sitemap.xml"))
    check("service worker precaches /terms and the flag",
          '"/terms"' in read("sw.js")
          and '"/assets/flag-ca.svg"' in read("sw.js"))


MEASURE = r"""
var q = function(s){ return document.querySelector(s); };
var box = function(e){ return e.getBoundingClientRect(); };
var cs = function(e){ return getComputedStyle(e); };
function rgb(c){ return c.match(/[\d.]+/g).map(Number); }
function lum(c){ var v = rgb(c).slice(0,3).map(function(x){ x /= 255;
  return x <= 0.03928 ? x/12.92 : Math.pow((x+0.055)/1.055, 2.4); });
  return 0.2126*v[0] + 0.7152*v[1] + 0.0722*v[2]; }
function ground(e){ for (; e; e = e.parentElement) { var c = cs(e).backgroundColor,
  v = rgb(c); if (v.length < 4 || v[3] > 0) return c; } return 'rgb(255,255,255)'; }
function ratio(e){ var a = lum(cs(e).color), b = lum(ground(e));
  return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05); }
var out = {};
['playful','geek'].forEach(function(mode){ ['light','dark'].forEach(function(theme){
  var root = document.documentElement;
  var st = document.getElementById('kill') || document.head.appendChild(
    Object.assign(document.createElement('style'), {id:'kill',
      textContent:'*{transition:none !important;animation:none !important}'}));
  root.setAttribute('data-mode', mode); root.setAttribute('data-theme', theme);
  var main = q('main'), mb = box(main), ms = cs(main);
  var left = mb.left + parseFloat(ms.paddingLeft);
  var right = mb.right - parseFloat(ms.paddingRight);
  var shown = function(e){ return e && box(e).width > 0; };
  var bad = [];
  var near = function(label, a, b){ if (Math.abs(a-b) > 0.6) bad.push(label+' '+a.toFixed(1)+' != '+b); };
  var geek = mode === 'geek';
  var every = [].slice.call(document.querySelectorAll('.cm-bar'));
  if (every.length !== 2) bad.push('bars '+every.length);
  if (geek && every.some(shown)) bad.push('geek mode shows the bar');
  var bars = geek ? [] : every;
  bars.forEach(function(bar, i){
    near('21 bar'+i+' left', box(bar).left, left); near('21 bar'+i+' right', box(bar).right, right);
    near('26 bar'+i+' height', box(bar).height, 5);
    if (parseFloat(cs(bar).borderTopLeftRadius) < 2.5) bad.push('26 bar ends not round');
    var w = [].map.call(bar.children, function(s){ return box(s).width; });
    if (w.length !== 7 || Math.max.apply(0,w)-Math.min.apply(0,w) > 0.6) bad.push('26 segments '+w);
  });
  var header = q('.site-header'), footer = q('.site-footer');
  if (!geek) near('19 bar at header bottom', box(bars[0]).bottom, box(header).bottom);
  near('56px header', box(header).height, 56);
  near('21 icon left', box(q('#mascot')).left, left);
  near('21 help right', box(q('.header-help span')).right, right);
  near('21 footer links left', box(q('.foot-links a')).left, left);
  near('21 closing lines left', box(q('.foot-brand')).left, left);
  var links = q('.foot-links'), lines = q('.foot-lines');
  if (shown(q('.foot-geek')) !== (mode === 'geek')) bad.push('geek extras shown wrongly');
  if (!geek) {
  var blocks = [links, q('.foot-bar'), lines];
  near('24 above links', box(links).top - box(footer).top - parseFloat(cs(footer).borderTopWidth), 20);
  for (var i = 1; i < blocks.length; i++)
    near('24 between blocks '+i, box(blocks[i]).top - box(blocks[i-1]).bottom, 12);
  near('24 below closing lines', box(footer).bottom - box(lines).bottom, 28);
  var p = [].slice.call(lines.querySelectorAll('p'));
  p.forEach(function(e, i){
    near('24 line size', parseFloat(cs(e).fontSize), 13.5);
    if (cs(e).color !== cs(lines).color) bad.push('24 line '+i+' not muted');
    if (i) near('24 between lines', box(e).top - box(p[i-1]).bottom, 2);
    if (['left','start'].indexOf(cs(e).textAlign) < 0) bad.push('24 not left aligned');
  });
  var probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = 'var(--muted)';
  if (cs(lines).color !== cs(probe).color) bad.push('24 closing colour is not muted');
  probe.remove();
  if (parseInt(cs(p[0]).fontWeight) < 700) bad.push('23 name not bold');
  if (cs(p[2]).fontStyle !== 'italic') bad.push('23 tag not italic');
  }
  var title = q('.brand-title'), help = q('.header-help');
  if (box(title).height > parseFloat(cs(title).fontSize) * 1.6) bad.push('name wraps');
  if (!geek) {
    if (parseFloat(cs(title).fontSize) <= parseFloat(cs(q('.foot-links a')).fontSize)) bad.push('27 title not larger');
    if (cs(title).fontFamily !== cs(help).fontFamily) bad.push('27 fonts differ');
    if (cs(title).color !== cs(help).color) bad.push('27 colours differ');
  }
  var controls = [].slice.call(header.querySelectorAll('a,button')).filter(shown);
  controls.forEach(function(e){ var r = box(e);
    if (r.height < 43.9 || r.width < 43.9) bad.push('header control under 44: '+e.className+' '+e.textContent.trim()+' '+r.width+'x'+r.height);
    if (r.right > right + 0.6 || r.left < left - 0.6) bad.push('header control outside margins '+e.className); });
  for (var j = 1; j < controls.length; j++)
    if (box(controls[j]).left < box(controls[j-1]).right - 0.6) bad.push('header controls overlap '+j);
  [].forEach.call(footer.querySelectorAll('a,button'), function(e){
    if (shown(e) && box(e).height < 43.9) bad.push('footer control under 44: '+e.textContent); });
  [].forEach.call(document.querySelectorAll('.brand-title,.switcher button,.header-help,.foot-links a,.foot-lines p,.foot-lines a'), function(e){
    if (shown(e) && ratio(e) < 4.5) bad.push('contrast '+ratio(e).toFixed(2)+' '+e.textContent.trim()); });
  // Issue #121: a page's text starts on the margin the header stands on.
  [].forEach.call(main.querySelectorAll(':scope > *, .hero > *, .detail-card > *'), function(e){
    if (shown(e)) near('6 text starts on the margin '+e.tagName+'.'+e.className, box(e).left, left); });
  if (main.matches('.detail')) [].forEach.call(main.querySelectorAll('h1,h2,h3,p,li,a,button,span'), function(e){
    var own = [].some.call(e.childNodes, function(n){ return n.nodeType === 3 && n.data.trim(); });
    if (own && shown(e) && !e.closest('.icon-wrap,[hidden]') && ratio(e) < 4.5)
      bad.push('contrast '+ratio(e).toFixed(2)+' '+e.tagName+'.'+e.className+' '+e.textContent.trim().slice(0,30)); });
  if (root.scrollWidth > root.clientWidth) bad.push('sideways scroll '+root.scrollWidth);
  if (bad.length) out[mode+' '+theme] = bad.slice(0, 6);
}); });
document.title = JSON.stringify({bad: out, left: q('main').getBoundingClientRect().left
  + parseFloat(getComputedStyle(q('main')).paddingLeft),
  bar: window.innerWidth - document.documentElement.clientWidth,
  gutter: getComputedStyle(document.documentElement).scrollbarGutter});
"""

THEME = r"""
var b = document.getElementById('theme-btn'), seen = [];
var note = function(){ seen.push([document.documentElement.getAttribute('data-theme'),
  b.getAttribute('aria-label'), localStorage.getItem('af-theme')]); };
localStorage.clear(); note(); b.click(); note(); b.click(); note(); b.click(); note();
var shownMode = function(){ return [].filter.call(document.querySelectorAll('button[data-mode]'), function(x){
  return x.getBoundingClientRect().width > 0; }); };
var mode = shownMode();
mode[mode.length-1].click();
document.title = JSON.stringify({seen: seen, buttons: mode.length,
  mode: document.documentElement.getAttribute('data-mode')});
"""


# Geek, reload, still Geek; back to Playful, reload, still Playful.
RELOAD = r"""
var tap = function(m){ document.querySelector('button[data-mode="'+m+'"]').click(); };
var mode = function(){ return document.documentElement.getAttribute('data-mode'); };
var phase = sessionStorage.getItem('af-phase') || '0';
if (phase === '0') { localStorage.clear(); tap('geek'); document.getElementById('theme-btn').click();
  sessionStorage.setItem('af-phase','1'); location.reload(); }
else if (phase === '1') { sessionStorage.setItem('af-first', mode()+' '+
  document.documentElement.getAttribute('data-theme'));
  tap('playful'); sessionStorage.setItem('af-phase','2'); location.reload(); }
else { sessionStorage.removeItem('af-phase');
  document.title = JSON.stringify({geek: sessionStorage.getItem('af-first'), back: mode()}); }
"""


def ask(page, js, width, height=800):
    raw = test_site.chrome_eval(page, js, width=width, height=height)
    try:
        return json.loads(html_lib.unescape(raw))
    except ValueError:
        return {"bad": {"probe": raw}}


def browser_checks():
    check("a headless browser stands", bool(test_site.CHROME))
    if not test_site.CHROME or not (HERE / "terms.html").exists():
        check("browser checks could run", False, "no browser or no terms.html")
    if not test_site.CHROME:
        return
    pages = all_pages()
    kinds = ["index.html",
             next(p for p in pages if p.startswith("app/")),
             next(p for p in pages if p.count("/") == 1
                  and p.startswith("category/")),
             next(p for p in pages if p.count("/") == 2),
             "suggest.html", "what-is-free.html", "about.html", "help.html",
             "terms.html", "404.html"]
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        test_site.PORT = s.getsockname()[1]
    srv = test_site.serve()
    try:
        stands = {}
        for page in kinds:
            if not (HERE / page).exists():
                continue
            for width in (320, 390, 1280):
                d = ask(page, MEASURE, width)
                check(f"browser {page} at {width}px", d["bad"] == {}, d["bad"])
                stands.setdefault(width, {})[page] = d.get("left")
        for width, seen in stands.items():
            check(f"#121 every page's column stands in one place at {width}px",
                  len(set(seen.values())) == 1, seen)
        # CM-LOOK-25: a page that fits the window and the same page
        # scrolling put the column in the same place.
        for page in ("404.html", "help.html"):
            short = ask(page, MEASURE, 1280, 3000)
            long = ask(page, MEASURE, 1280, 300)
            check(f"CM-LOOK-25 {page}: gutter reserved",
                  short.get("gutter") == "stable", short)
            check(f"CM-LOOK-25 {page}: column does not move",
                  short.get("left") == long.get("left"),
                  (short.get("left"), long.get("left")))
        for width, buttons in ((360, 1), (1280, 2)):
            d = ask("index.html", THEME, width)
            seen = d.get("seen", [])
            check(f"theme button cycles system, light, dark at {width}px",
                  [s[0] for s in seen] == ["default", "light", "dark", "default"]
                  and [s[2] for s in seen][1:] == ["light", "dark", "default"], d)
            check(f"theme button names the state and the next at {width}px",
                  [s[1] for s in seen][:3] == [
                      "Theme: system. Switch to light.",
                      "Theme: light. Switch to dark.",
                      "Theme: dark. Switch to system."], d)
            check(f"mode control switches to Geek at {width}px",
                  d.get("mode") == "geek" and d.get("buttons") == buttons, d)
        for width in (360, 1280):
            d = ask("about.html", RELOAD, width)
            check(f"mode and theme survive a reload, both ways, at {width}px",
                  d.get("geek") == "geek light" and d.get("back") == "playful", d)
    finally:
        srv.shutdown()


def main():
    static_checks()
    browser_checks()
    print(f"\ntest_header_footer: {passed} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
