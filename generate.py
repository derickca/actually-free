#!/usr/bin/env python3
"""Actually Free — static site generator.

Reads ~/workspace/certifiable-apps/apps-seed.json, keeps the verified
listings (status=include + status=per-badge + status=free-enough), adds QR Cards, and emits a
fully static site deployable as-is to Cloudflare Pages.

Regenerate everything with:  python3 generate.py
"""
import datetime
import html
import json
import os
import re
import shutil
import subprocess
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
SEED = os.path.expanduser("~/workspace/certifiable-apps/apps-seed.json")
# slug -> the seed file the record came from, filled by load_corpus().
# build_sitemap() turns each file's last commit date into that page's
# <lastmod>: the date the page's source data last changed.
SEED_ORIGINS = {}
SITE_URL = "https://actually-free.com"
TAGLINE = "Find the free apps they don't want you to see."
# The front-page bar, in the owner's words (2026-10-11): six promises, no Oxford comma.
PROMISES = ["No ads", "No purchases", "No subscriptions", "No trials", "No nagging", "No surprise bundles"]

# Platform glyphs: tiny inline SVGs identifying Android vs Windows listings.
# Silhouettes in currentColor so they adapt to playful/geek modes and themes.
PLATFORM_SVG = {
    "android":
        '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">'
        '<path fill="currentColor" d="M17.6 9.5l1.8-3.1c.1-.2 0-.5-.2-.6'
        '-.2-.1-.5 0-.6.2l-1.9 3.2c-1-.5-2.1-.7-3.2-.7s-2.2.2-3.2.7L8.4 5.9'
        'c-.1-.2-.4-.3-.6-.2-.2.1-.3.4-.2.6l1.8 3.1C6.6 11.3 5 13.9 5 16.9h14'
        'c0-3-1.6-5.6-4.4-7.4z"/></svg>',
    "windows":
        '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">'
        '<path fill="currentColor" d="M3 5.6l7.3-1v7H3zM11.5 4.4L21 3v8.6h-9.5z'
        'M3 12.4h7.3v7L3 18.5zM11.5 12.4H21V21l-9.5-1.3z"/></svg>',
    "macos":
        '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">'
        '<path fill="currentColor" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04'
        '-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09'
        ' 1.013 1.454 2.208 3.09 3.792 3.03 1.52-.065 2.09-.987 3.935-.987'
        ' 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948'
        ' 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857'
        '-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376'
        '-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427'
        ' 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338'
        '-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>',
    "ios":
        '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">'
        '<rect x="6.5" y="1.8" width="11" height="20.4" rx="2.6" fill="none" '
        'stroke="currentColor" stroke-width="1.9"/>'
        '<path d="M10.4 18.9h3.2" stroke="currentColor" stroke-width="1.9" '
        'stroke-linecap="round"/></svg>',
    "web":
        '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">'
        '<circle cx="12" cy="12" r="9.6" fill="none" stroke="currentColor" '
        'stroke-width="1.9"/><path d="M2.4 12h19.2M12 2.4c2.7 2.7 4 5.9 4 9.6'
        's-1.3 6.9-4 9.6c-2.7-2.7-4-5.9-4-9.6s1.3-6.9 4-9.6z" fill="none" '
        'stroke="currentColor" stroke-width="1.6"/></svg>',
}
PLATFORM_NAMES = {"android": "Android", "windows": "Windows",
                  "macos": "Mac", "ios": "iOS", "web": "Web"}
# Injected into app.js (tiles render client-side). json.dumps quoting keeps
# the SVG attribute quotes intact.
PLATFORM_SVGS_JS = ("var PLATFORM_SVGS = {\n" + ",\n".join(
    '  "%s": %s' % (k, json.dumps(v)) for k, v in PLATFORM_SVG.items()) + "\n};")
PLATFORM_NAMES_JS = ("var PLATFORM_NAMES = {\n" + ",\n".join(
    '  "%s": %s' % (k, json.dumps(v)) for k, v in PLATFORM_NAMES.items()) + "\n};")
VIBE_NOTE = "Vibe-coded: built with AI. Anything might happen."
PER_BADGE_NOTE = ("The Play Store version of this app carries ads or in-app "
                  "purchases, so we only list the clean build.")
# "Free Enough" — apps with paid upgrades whose free tier is the complete
# product. The blurb is the category promise; each app also carries its own
# free_enough_reason explaining exactly why.
FREE_ENOUGH_BLURB = ("This app has paid upgrades \u2014 but its free tier is the complete "
                     "product. Most people who use it never feel the need to pay.")

# The QR Cards glyph: same logo in the site header app-icon, the directory
# tile, and the detail page heading.
QR_GLYPH_SVG = (
    '<svg viewBox="0 0 32 32" aria-hidden="true">'
    '<rect x="4" y="4" width="10" height="10" rx="2" fill="#0f766e"/>'
    '<rect x="18" y="4" width="10" height="10" rx="2" fill="#0f766e"/>'
    '<rect x="4" y="18" width="10" height="10" rx="2" fill="#0f766e"/>'
    '<rect x="7" y="7" width="4" height="4" rx="1" fill="#ffffff"/>'
    '<rect x="21" y="7" width="4" height="4" rx="1" fill="#ffffff"/>'
    '<rect x="7" y="21" width="4" height="4" rx="1" fill="#ffffff"/>'
    '<rect x="18" y="18" width="3" height="3" fill="#0f766e"/>'
    '<rect x="23" y="18" width="3" height="3" fill="#0f766e"/>'
    '<rect x="18" y="23" width="3" height="3" fill="#0f766e"/>'
    '<rect x="25" y="25" width="3" height="3" fill="#0f766e"/>'
    "</svg>"
)

QR_CARDS = {
    "name": "QR Cards",
    "package": "derickca/qr-cards",
    "category": "Utilities",
    "subcategory": "QR tools",
    "stores": {"play": None, "fdroid": False,
               "github": "https://github.com/derickca/qr-cards"},
    "verification": {"play_labels_clean": None, "play_rating": None,
                     "fdroid_antifeatures": [], "method": "curated"},
    "notes": "",
    "status": "include",
    "made_by_us": True,
    "icon_svg": QR_GLYPH_SVG,
    "description": ("A free offline Android app that keeps QR codes for the "
                    "people, places, and things you actually need: vCards, "
                    "guest Wi-Fi, saved addresses. Searchable library with "
                    "color labels, present mode (full-screen QR at max "
                    "brightness), a dynamic editor for 9 card types, per-card "
                    "launcher shortcuts, and PNG/SVG export. No ads, no "
                    "accounts, fully offline."),
    "attrs": {"open_source": True, "offline": True, "no_account": True},
}

# Hand-written one-liners where the research notes don't yield a clean
# description. Kept plain and factual.
DESC_OVERRIDES = {
    "Open Camera": "Open-source camera app with manual controls.",
    "Audio Recorder": "Straightforward audio recorder.",
    "VLC": "The classic free media player \u2014 plays just about everything.",
    "Nova Video Player": "Video player with network streaming support.",
    "Next Player": "A clean, simple video player.",
    "Auxio": "Local music player with a clean interface.",
    "Vinyl Music Player": "Local music player.",
    "Vanilla Music": "Simple local music player.",
    "Phonograph Plus": "Material-design local music player (a Phonograph fork).",
    "AntennaPod": "Full-featured podcast player.",
    "Voice Audiobook Player": "Audiobook player with bookmarks and a sleep timer.",
    "NewPipe": "Lightweight YouTube app \u2014 no account, no ads.",
    "dotGallery (ReFra)": "Simple photo gallery.",
    "Feeder": "RSS feed reader.",
    "ReadYou": "RSS reader with a modern interface.",
    "KOReader": "Document reader for e-books and PDFs.",
    "ReadEra": "E-book and document reader.",
    "LxReader (CoolReader NG)": "E-book reader (a CoolReader NG fork).",
    "Pocket Paint": "Draw and edit images.",
    "Fossify Voice Recorder": "Voice recorder \u2014 offline, local storage.",
    "Fossify SMS Messenger": "Text messaging, minus the noise.",
    "Fossify Phone": "Dialer and phone app.",
    "Fossify Contacts": "Contacts manager.",
    "Koler": "Simple phone dialer.",
    "FairEmail": "Privacy-focused email client. The F-Droid build is fully unlocked.",
    "Aegis Authenticator": "Two-factor authenticator (TOTP/HOTP).",
    "KeePassDX": "Password manager (KeePass-compatible).",
    "FlorisBoard": "Privacy-focused keyboard.",
    "OpenBoard": "Open-source keyboard based on AOSP.",
    "Lawnchair": "Customizable Pixel-style launcher.",
    "Firefox": "The independent web browser.",
    "AdAway": "System-wide ad blocker (root or local VPN).",
    "NetGuard": "Firewall that blocks internet access per app. The F-Droid build is fully unlocked.",
    "Shelter": "Isolates apps using Android's work profile.",
    "Syncthing-Fork": "Decentralized file sync between your devices.",
    "Nextcloud": "File sync client (connects to a Nextcloud server).",
    "Termux": "Terminal emulator and Linux environment.",
    "Pedometer (PFA)": "Counts your steps in the background. Customize daily goals.",
    "Flashlight Tiramisu": "Flashlight with smoothly adjustable brightness.",
    "TrackerControl": "Monitors and blocks per-app trackers.",
    "Amaze File Manager": "An open-source file manager following the Material Design guidelines.",
    "2048 Open Fun Game": "The 2048 sliding tile puzzle, clean and open source.",
    "Andor's Trail": "A classic-style offline RPG: quests, dungeons, no paywalls.",
    "Anuto TD": "Tower defense with deep mechanics and custom maps.",
    "Block Puzzle Stone Wars": "Block puzzle: fit the pieces, clear the board.",
    "Chogan": "Chogan: a modern abstract board game.",
    "CrossWords": "Crossword / Scrabble-style word game, solo or online.",
    "Dungeon Crawl Stone Soup": "Dungeon Crawl Stone Soup: the deep, unforgiving roguelike classic.",
    "Endless Sky": "A space trading and combat epic across the galaxy.",
    "Freebloks": "Blokus-style tile placement against the AI.",
    "Freedoom": "A complete free Doom-engine game: demons, shotguns, no ads.",
    "HyperRogue": "A roguelike on impossible non-Euclidean geometry.",
    "LibreSudoku": "Sudoku with puzzle packs and clean design.",
    "Lichess": "Free online chess: play, solve puzzles, no account needed to play.",
    "Luanti": "Luanti: open-source voxel sandbox (Minecraft-like), endless mods.",
    "Mindustry": "Factory-building tower defense: mine, automate, defend.",
    "Minesweeper": "Minesweeper done right, no ads, no nonsense.",
    "Open Patience": "A collection of solitaire card games.",
    "OpenTTD": "Transport Tycoon: build a transport empire from 1950 onward.",
    "Pixel Wheels": "Top-down arcade racer, quick races.",
    "Shattered Pixel Dungeon": "A polished turn-based roguelike: descend, loot, die, try again.",
    "Simon Tatham's Puzzles": "Over 40 of Simon Tatham's logic puzzles in one app.",
    "SuperTuxKart": "Kart racing with Tux and friends, single and multiplayer.",
    "The Battle for Wesnoth": "The classic turn-based fantasy strategy, full campaigns.",
    "Unciv": "An open-source remake of Civilization V for your phone.",
}


def esc(s):
    return html.escape(str(s or ""), quote=True)


def slugify(package):
    return re.sub(r"[^a-z0-9]+", "-", package.lower()).strip("-")


# Slug computed from the package, never hardcoded: header/footer links to the
# QR Cards detail page use this so a package rename can't leave them 404ing.
QR_CARDS_SLUG = slugify(QR_CARDS["package"])


def tidy(s, cap=190):
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > cap:
        cut = s.rfind(". ", 0, cap)
        s = s[:cut + 1] if cut > 60 else s[:cap - 1] + "\u2026"
    return s


def extract_description(rec):
    """Pull a plain one-line description out of the research notes."""
    name = rec["name"]
    if name in DESC_OVERRIDES:
        return DESC_OVERRIDES[name]
    notes = (rec.get("notes") or "").replace("\n", " ")
    m = re.search(r"F-Droid summary:\s*(.+?)(?:\s*License:|$)", notes)
    if m and len(m.group(1).strip()) > 12:
        return tidy(m.group(1))
    s = re.sub(r"^(VERDICT:[^\n]*?[\u2014\u2013\-]\s*|DISQUALIFIED on Play:[^\n]*?[\u2014\u2013\-]\s*"
               r"|FLAG:[^\n]*?[\u2014\u2013\-]\s*)", "", notes).strip()
    for sent in re.split(r"(?<=[.!?])\s+", s):
        low = sent.lower()
        if any(k in low for k in ["verdict", "disqualified", "labels clean",
                                  "labels verified", "anti-features",
                                  "f-droid clean", "play listing", "play build"]):
            continue
        # Verification markers ("PASS 2026-10-05.") are not descriptions.
        if re.match(r"pass\s+\d{4}-\d{2}-\d{2}", low):
            continue
        if len(sent) > 15:
            return tidy(sent)
    # Last resort: never let a verification marker become the public copy.
    fallback = tidy(s[:200])
    if re.match(r"(?i)pass\s+\d{4}-\d{2}-\d{2}", fallback):
        return ""
    return fallback


def derive_attrs(rec):
    """Conservative transparency attributes — only from explicit evidence."""
    notes = (rec.get("notes") or "").lower()
    stores = rec.get("stores") or {}
    attrs = {}
    if stores.get("fdroid"):
        attrs["open_source"] = True  # F-Droid main repo builds from source
    if re.search(r"offline|fully offline", notes):
        attrs["offline"] = True
    if re.search(r"no accounts?", notes):
        attrs["no_account"] = True
    # "Needs Account" tag (2026-10-11): only when the notes say so explicitly,
    # never alongside "no account".
    if not attrs.get("no_account") and re.search(
            r"requires? an? account|account required|sign-?in required|"
            r"must sign in|login required|registration required", notes):
        attrs["needs_account"] = True
    return attrs


# Filter labels are single words with no textual overlap: "Comms & System"
# shortens to "Comms", and the one-off "Utilities / Comms & System" record
# (Material Files, a file manager) folds into "Utilities".
CATEGORY_FIXUPS = {
    "Comms & System": "Comms",
    "Utilities / Comms & System": "Utilities",
}

# (category, subcategory) -> (new category, new subcategory).
# The max-10 taxonomy proposal, decided with the owner in the taxonomy-map
# session 2026-10-06 (~/workspace/taxonomy-map/build_map.py). Games 12->7,
# Media 15->8, Utilities 31->12. Applied at build time so the seed keeps
# the raw values, same pattern as CATEGORY_FIXUPS.
SUB_REMAP = {
    # Games: 12 -> 7
    ("Games", "Word"): ("Games", "Puzzle"),
    ("Games", "Shooter"): ("Games", "Arcade"),
    ("Games", "Roguelike"): ("Games", "RPG"),
    ("Games", "Sandbox"): ("Games", "Arcade"),          # the owner's call
    ("Games", "Streaming"): ("Games", "Players"),      # decided 2026-10-06
    ("Games", "Emulator"): ("Games", "Players"),       # decided 2026-10-06
    # Media: 15 -> 8
    ("Media", "Audio recorder"): ("Media", "Audio"),
    ("Media", "Books"): ("Media", "Read"),
    ("Media", "Comics"): ("Media", "Read"),
    ("Media", "RSS reader"): ("Media", "Read"),
    ("Media", "Camera"): ("Media", "Photos"),
    ("Media", "Image editor"): ("Media", "Photos"),    # the owner's call
    ("Media", "Video player"): ("Media", "Video"),     # the owner's call
    ("Media", "Video editor"): ("Media", "Video"),     # the owner's call
    ("Media", "Downloads"): ("Media", "Video"),        # the owner's call
    # Utilities: 31 -> 12
    ("Utilities", "File manager"): ("Utilities", "Files"),
    ("Utilities", "File Sync"): ("Utilities", "Files"),
    ("Utilities", "Documents"): ("Utilities", "Files"),
    ("Utilities", "Torrents"): ("Utilities", "Files"),
    ("Utilities", "Scanner"): ("Utilities", "Files"),
    ("Utilities", "Calendar"): ("Utilities", "Time"),
    ("Utilities", "Web"): ("Utilities", "Internet"),
    ("Utilities", "URL tools"): ("Utilities", "Internet"),
    ("Utilities", "Network"): ("Utilities", "Internet"),
    ("Utilities", "Remote desktop"): ("Utilities", "Internet"),
    ("Utilities", "Dictionary"): ("Utilities", "Language"),
    ("Utilities", "Translation"): ("Utilities", "Language"),
    ("Utilities", "Speech"): ("Utilities", "Language"),
    ("Utilities", "Customization"): ("Utilities", "Look"),
    ("Utilities", "App store"): ("Utilities", "Apps"),
    ("Utilities", "App manager"): ("Utilities", "Apps"),
    ("Utilities", "Calculator"): ("Utilities", "Gadgets"),
    ("Utilities", "Measure"): ("Utilities", "Gadgets"),
    ("Utilities", "Flashlight"): ("Utilities", "Gadgets"),
    ("Utilities", "Automation"): ("Utilities", "Automate"),
    ("Utilities", "AI Assistant"): ("Utilities", "Automate"),
    ("Utilities", "Password manager"): ("System", "Security"),  # decided 2026-10-06
    ("Utilities", "Backup"): ("System", "Security"),            # decided 2026-10-06
    ("Utilities", "Safety"): ("System", "Security"),            # decided 2026-10-06
    ("Utilities", "Email"): ("Communications", "Messaging"),
    ("Utilities", "QR tools"): ("Utilities", "Gadgets"),        # decided 2026-10-06
    ("Utilities", "Visual search"): ("Utilities", "Internet"),  # decided 2026-10-06
    ("Utilities", "Data collection"): ("Utilities", "Internet"),# decided 2026-10-06
    # Lifestyle stragglers (decided 2026-10-06)
    ("Lifestyle", "Pedometer"): ("Lifestyle", "Health"),
    # Media: Graphics folds into Photos; Media center + TV tracker become Home Theater (decided 2026-10-06)
    ("Media", "Graphics"): ("Media", "Photos"),
    ("Media", "Media center"): ("Media", "Home Theater"),
    ("Media", "TV tracker"): ("Media", "Home Theater"),
    # Utilities -> System: Files, Internet, Automate move up a level (decided 2026-10-06)
    ("Utilities", "Files"): ("System", "Files"),
    ("Utilities", "Internet"): ("System", "Internet"),
    ("Utilities", "Automate"): ("System", "Automate"),
    # Taxonomy v2 (decided 2026-10-11, Windows expansion): new top-level
    # Productivity. Old Lifestyle/Productivity becomes Productivity/Office
    # (avoids confusion with the top-level name); System/Files moves under
    # Productivity. Chains resolve iteratively, so Utilities/Files still
    # lands in Productivity/Files via System/Files.
    ("Lifestyle", "Finance"): ("Productivity", "Finance"),
    ("Lifestyle", "Navigation"): ("Productivity", "Navigation"),
    ("Lifestyle", "Tasks"): ("Productivity", "Tasks"),
    ("Lifestyle", "Productivity"): ("Productivity", "Office"),
    ("System", "Files"): ("Productivity", "Files"),
}

# Individual misfiled apps, found by reading descriptions (taxonomy-map
# session 2026-10-06). Applied BEFORE SUB_REMAP so the subcategory merges
# don't sweep them into the wrong new home.
APP_REMAP = {
    # Chat apps hiding in Media/Video player -> Communications/Messaging
    "another.im": ("Communications", "Messaging"),
    "Cheogram": ("Communications", "Messaging"),
    "Conversations": ("Communications", "Messaging"),
    "Databag": ("Communications", "Messaging"),
    "Jitsi Meet": ("Communications", "Messaging"),
    "monocles chat": ("Communications", "Messaging"),
    "Snikket": ("Communications", "Messaging"),
    "StoneAge": ("Communications", "Messaging"),
    # Strays hiding in Media/Books
    "monocles translator": ("Utilities", "Language"),
    "SilverDict": ("Utilities", "Language"),
    "LibreOffice Viewer": ("Productivity", "Office"),  # v2: office suite, not a file tool
    "Lyrics Grabbr": ("Media", "Music"),
    # Wrong-subcategory utilities
    "RCX": ("Utilities", "Files"),
    "Curbox": ("Utilities", "Time"),
    "Klick'r - Smart AutoClicker": ("Utilities", "Automate"),
    "Emacs": ("Utilities", "Dev tools"),
    "JekyllEx": ("Utilities", "Dev tools"),
    # Audit fixes 2026-10-06 (full category/subcategory review)
    "Notesnook - Private notes app": ("Lifestyle", "Productivity"),  # notes app, not tasks
    "Just (Video) Player": ("Media", "Video"),       # video player, was in Music
    "Storii - audiobookshelf client": ("Media", "Audio"),  # audiobooks; Lissen is in Audio
    "MakeACopy": ("Productivity", "Office"),             # document scanner, v2
    "BetterCounter": ("Lifestyle", "Health"),        # habit tracker; Loop is in Health
    "Suspension Setup": ("Lifestyle", "Health"),     # bike suspension tracker -> fitness
    # Taxonomy v2 (decided 2026-10-11): office-type file tools -> Productivity/Office
    "FairScan \u2013 PDF Scanner & OCR": ("Productivity", "Office"),
    "Gander": ("Productivity", "Office"),
    "Google Docs": ("Productivity", "Office"),
    "OpenScan": ("Productivity", "Office"),
    "PaperKnife": ("Productivity", "Office"),
    "MJ PDF": ("Media", "Read"),  # PDF reader, not an office tool
    # Taxonomy v2: System/Device splits three ways (was the biggest
    # subcategory in the taxonomy)
    "EtchDroid ISO to USB Writer": ("System", "Disks"),
    "CPU Info (open-source)": ("System", "Monitor"),
    "SD Maid 2/SE": ("System", "Maintenance"),
    "App Manager": ("System", "Maintenance"),
    "Shizuku": ("System", "Maintenance"),
    "Activity Manager": ("Utilities", "Gadgets"),
    "PlainApp": ("System", "Internet"),
}


def clean_record(rec):
    stores = rec.get("stores") or {}
    ver = rec.get("verification") or {}
    per_badge = rec.get("status") == "per-badge"
    free_enough = rec.get("status") == "free-enough"
    out_stores = {
        # Per-badge rule: strip the Play URL entirely for disqualified builds.
        "play": None if per_badge else (stores.get("play") or None),
        "fdroid": bool(stores.get("fdroid")),
        "izzy": stores.get("izzy") or None,
        "github": stores.get("github") or None,
        "openapk": stores.get("openapk") or None,
        "appstore": stores.get("appstore") or None,
    }
    # Windows download sources: the official developer site is the primary
    # download; stores and package managers are labeled alternatives.
    dl_alts = []
    for alt in rec.get("alt_downloads") or []:
        if isinstance(alt, dict) and alt.get("url"):
            dl_alts.append({"label": alt.get("label") or "Download",
                            "url": alt["url"]})
    downloads = {"official": rec.get("official_url") or None,
                 "alternatives": dl_alts}
    if free_enough:
        has_iap = bool(rec.get("has_iap"))
        promises = {"no_ads": True, "no_iap": not has_iap,
                    "no_subs": not has_iap}
    else:
        promises = {"no_ads": True, "no_iap": True, "no_subs": True}
    # Self-hosted real icon when the icon hunt found one; otherwise the
    # tile/detail page falls back to the letter tile.
    icon_file = os.path.join(HERE, "assets", "icons", rec["package"] + ".png")
    icon = ("assets/icons/" + rec["package"] + ".png"
            if os.path.exists(icon_file) else None)
    # Taxonomy placement: misfiled apps move first (by name), then the
    # subcategory merges apply. Order matters — the merges must not sweep
    # a moved app into the wrong new home.
    web = rec.get("platform") == "web"
    category = CATEGORY_FIXUPS.get(rec.get("category"), rec.get("category") or "Utilities")
    subcategory = rec.get("subcategory") or ""
    if rec["name"] in APP_REMAP and not web:
        category, subcategory = APP_REMAP[rec["name"]]
    # Subcategory merges, applied iteratively so chains resolve
    # (File manager -> Files -> System/Files). Capped as a safety net.
    for _ in range(5):
        if (category, subcategory) not in SUB_REMAP:
            break
        category, subcategory = SUB_REMAP[(category, subcategory)]
    attrs = rec.get("attrs") or derive_attrs(rec)
    app = {
        "name": rec["name"],
        "package": rec["package"],
        "slug": slugify(rec["package"]),
        "category": category,
        "platform": rec.get("platform") or "android",
        # Money promises the listed build keeps. Every v1 listing satisfies
        # all six (it's the inclusion bar); stored explicitly so the
        # "Find apps with:" filters have real data if that ever changes.
        # Free Enough apps report honestly: ad-free, but IAP/subscription
        # labels kept as the Play listing shows them.
        "promises": promises,
        "icon_svg": rec.get("icon_svg"),
        "icon": icon,
        "subcategory": subcategory,
        "description": rec.get("description") or extract_description(rec),
        "stores": out_stores,
        "downloads": downloads,
        "rating": ver.get("play_rating") or ver.get("appstore_rating"),
        "attrs": attrs,
        "made_by_us": bool(rec.get("made_by_us")),
        "per_badge": per_badge,
        "free_enough": free_enough,
        "free_enough_reason": rec.get("free_enough_reason") or "",
        "needs_account": bool(attrs.get("needs_account")),
        "personal_use": bool(rec.get("personal_use")),
        # Search tags: surfaced in the client-side search haystack so the
        # tag itself is findable ("enough" -> the Free Enough apps).
        "tags": ((["free enough"] if free_enough else []) +
                 (["needs account"] if attrs.get("needs_account") else []) +
                 (["personal use"] if rec.get("personal_use") else [])),
        "needs_review": bool(rec.get("needs_review")),
        "review_notes": rec.get("review_notes") or "",
        # Sibling listing on the other platform (package id); resolved to
        # a slug + platform by resolve_siblings() after the corpus loads.
        "sibling_package": rec.get("sibling") or None,
        # Windows package-manager id and Windows 11 compatibility evidence
        # (seed-only fields; Android records simply lack them).
        "winget_id": rec.get("winget_id") or None,
        "windows11": rec.get("windows11") or None,
        # Homebrew cask id for Mac listings (seed-only, mirrors winget_id).
        "brew_id": rec.get("brew_id") or None,
        # Where the star rating came from, so the detail page can label
        # it honestly ("on Google Play" vs "on the App Store").
        "rating_source": ("appstore" if ver.get("appstore_rating")
                          else "play" if ver.get("play_rating") else None),
    }
    if web:
        app["vibe"] = bool(rec.get("vibe"))
        app["models"] = list(rec.get("models") or [])
        app["needs"] = list(rec.get("needs") or [])
        app["tags"] += web_tags(app)
    return app


def web_tags(app, models=None):
    """The tags a web listing wears: vibe, what it needs, the models
    that built it (the first `models` of them, all when None)."""
    return ((["vibe"] if app.get("vibe") else []) +
            [f"needs {n}" for n in app.get("needs") or []] +
            list(app.get("models") or [])[:models])


def load_corpus():
    kept = []

    def take(records, origin):
        for r in records:
            if r.get("status") in ("include", "per-badge", "free-enough"):
                app = clean_record(r)
                SEED_ORIGINS[app["slug"]] = origin
                kept.append(app)

    with open(SEED, encoding="utf-8") as f:
        seed = json.load(f)
    # SEED lives outside the repo; its identical in-repo mirror carries
    # the git history the sitemap dates come from.
    take(seed, os.path.join(HERE, "data", "apps-seed.json"))
    qr = clean_record(QR_CARDS)
    SEED_ORIGINS[qr["slug"]] = os.path.join(HERE, "generate.py")
    kept.append(qr)
    # Windows listings live in-repo (reviewed in staged batches).
    win_seed = os.path.join(HERE, "data", "windows-seed.json")
    if os.path.exists(win_seed):
        with open(win_seed, encoding="utf-8") as f:
            wseed = json.load(f)
        take(wseed, win_seed)
    # Mac and iOS listings likewise (Apple platforms, decided 2026-10-16).
    # Web listings the same way (issue #103).
    for extra in ("macos-seed.json", "ios-seed.json", "web-seed.json"):
        extra_seed = os.path.join(HERE, "data", extra)
        if os.path.exists(extra_seed):
            with open(extra_seed, encoding="utf-8") as f:
                eseed = json.load(f)
            take(eseed, extra_seed)
    kept.sort(key=lambda a: a["name"].lower())
    return kept


def resolve_siblings(apps):
    """Cross-link versions of the same product across platforms. Only one
    listing per product needs the `sibling` field (the package id of any
    one sibling); the group is built transitively, so with four
    platforms a chain of declarations still links every member to every
    other. sibling_slug/sibling_platform keep naming the first sibling
    (older consumers); `siblings` carries the full list."""
    by_package = {a["package"]: a for a in apps}
    parent = {a["package"]: a["package"] for a in apps}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a in apps:
        sib = a.get("sibling_package")
        if sib and sib in by_package:
            ra, rb = find(a["package"]), find(sib)
            if ra != rb:
                parent[ra] = rb
    order = {"android": 0, "windows": 1, "macos": 2, "ios": 3, "web": 4}
    groups = {}
    for a in apps:
        groups.setdefault(find(a["package"]), []).append(a)
    for members in groups.values():
        if len(members) < 2:
            continue
        for a in members:
            sibs = sorted((b for b in members if b is not a),
                          key=lambda b: order.get(b["platform"], 9))
            a["siblings"] = [{"slug": b["slug"], "platform": b["platform"]}
                             for b in sibs]
            a["sibling_slug"] = sibs[0]["slug"]
            a["sibling_platform"] = sibs[0]["platform"]


# ---------------------------------------------------------------------------
# Internal linking (issue #52): the spine, the doorways, the clusters.
#
# Google has indexed only a small share of the catalogue; most app
# pages were reachable in the static HTML only through the client-side
# grid, which is to say barely at all. The fix is structural: static
# hub pages carry the crawl from the home page down to every app.
# ---------------------------------------------------------------------------

def hub_slug(name):
    """URL slug for a category or subcategory name ('Dev tools' ->
    'dev-tools'). Names are plain words and spaces today; anything
    that is not a letter or a digit folds to a hyphen."""
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def category_path(category):
    return f"category/{hub_slug(category)}"


def subcategory_path(category, subcategory):
    return f"category/{hub_slug(category)}/{hub_slug(subcategory)}"


def subcategory_groups(apps):
    groups = {}
    for a in apps:
        groups.setdefault((a["category"], a["subcategory"]), []).append(a)
    return groups


def _rating_value(app):
    try:
        return float(app["rating"]) if app.get("rating") else None
    except (TypeError, ValueError):
        return None


def doorway_order(group):
    """A subcategory's apps strongest first: rated apps before
    unrated, highest rating first, ties and the unrated in the
    catalogue's own name order. The catalogue carries no traffic
    signal, so the store rating is the strength signal that stands;
    a subcategory page in this order is the subcategory's doorway."""
    def key(a):
        r = _rating_value(a)
        return (0 if r is not None else 1, -(r or 0.0),
                a["name"].lower(), a["slug"])
    return sorted(group, key=key)


# A cluster names at most this many neighbours; in a subcategory
# larger than that, the doorway apps plus the nearest neighbours in
# doorway order carry the links.
CLUSTER_CAP = 12
CLUSTER_DOORWAY = 4


def resolve_clusters(apps):
    """Attach each app's same-subcategory cluster (app['cluster']):
    the listings its detail page links under 'More <subcategory>
    apps'. Small subcategories link everyone; larger ones link the
    doorway apps (so they gather links from every page in the
    subcategory) plus the app's nearest neighbours in doorway order
    (so every app is linked from the pages around it)."""
    for group in subcategory_groups(apps).values():
        ordered = doorway_order(group)
        n = len(ordered)
        for i, a in enumerate(ordered):
            others = [b for b in ordered if b is not a]
            if len(others) <= CLUSTER_CAP:
                picks = others
            else:
                chosen = {b["slug"] for b in others[:CLUSTER_DOORWAY]}
                for j in range(max(0, i - 5), min(n, i + 6)):
                    if ordered[j] is not a:
                        chosen.add(ordered[j]["slug"])
                picks = [b for b in others
                         if b["slug"] in chosen][:CLUSTER_CAP]
            a["cluster"] = [{"slug": b["slug"], "name": b["name"],
                             "platform": b.get("platform") or "android"}
                            for b in picks]

# ---------------------------------------------------------------------------
# Feedback — the browser POSTs JSON to the shared msg service
# (https://feedback.certifiable.media/api/submit), which stores it and notifies
# the owner. No per-build secret, no third party. Anti-spam, all client-side:
# honeypot trap, 3-second open rule, 3-per-10-minutes / 10-per-day limits,
# length caps; the service re-checks server-side.
# ---------------------------------------------------------------------------


class FeedbackForms:
    """The feedback forms. Always available — no topic to configure."""

    @staticmethod
    def _trap():
        return ('<div class="af-trap" aria-hidden="true">'
                '<label>Leave this field empty '
                '<input type="text" name="website" tabindex="-1" autocomplete="off">'
                "</label></div>")

    @staticmethod
    def _done(text):
        return (f'<div data-af-done hidden>'
                f'<p class="af-thanks" tabindex="-1">{esc(text)}</p></div>')

    def report_form(self, app):
        """Per-app form behind the three feedback buttons (detail pages)."""
        buttons = "\n".join(
            f'      <button type="button" data-feedback="{v}" '
            f'data-label="{lbl}">{lbl}</button>'
            for v, lbl in (("doesnt-work", "Doesn\u2019t work"),
                           ("broke-promise", "Broke a promise"),
                           ("correction", "Suggest a correction")))
        page_url = f"{SITE_URL}/app/{app['slug']}.html"
        return f"""<div class="feedback-row">
{buttons}
    </div>
    <div class="af-form-wrap">
      <form class="af-form" data-af-form="report" hidden novalidate>
        <input type="hidden" name="reason" value="doesnt-work">
        <input type="hidden" name="app_name" value="{esc(app['name'])}">
        <input type="hidden" name="page_url" value="{esc(page_url)}">
        <p class="af-form-head">Report: <strong data-reason-label>Doesn&rsquo;t work</strong>
          &mdash; {esc(app['name'])}</p>
        <label class="af-field">What&rsquo;s wrong?
          <textarea name="note" rows="4" maxlength="1000"></textarea>
        </label>
        {self._trap()}
        <p class="af-error" data-error role="alert"></p>
        <div class="af-actions">
          <button type="submit">Send report</button>
          <button type="button" data-af-cancel>Cancel</button>
        </div>
      </form>
      {self._done("Thank you. Your report has been sent.")}
    </div>"""

    def suggest_form(self, visible=False):
        """Suggest-an-app form. On its own page it's shown immediately, the
        redundant heading line is dropped, and Cancel is omitted (the back
        link above handles that)."""
        hidden = "" if visible else " hidden"
        head = ("" if visible
                else '        <p class="af-form-head"><strong>Suggest an app</strong> for the directory</p>\n')
        cancel = ("" if visible
                  else '          <button type="button" data-af-cancel>Cancel</button>\n')
        return f"""<div class="af-form-wrap">
      <form class="af-form" data-af-form="suggest"{hidden} novalidate>
        <input type="hidden" name="page_url" value="{esc(SITE_URL)}/">
{head}
        <label class="af-field">App name
          <input type="text" name="app_name" maxlength="200" autocomplete="off">
        </label>
        <label class="af-field">Where to find it (Play / F-Droid / GitHub link)
          <input type="text" name="app_link" maxlength="300" inputmode="url" autocomplete="off">
        </label>
        <label class="af-field">Why it&rsquo;s actually free
          <textarea name="note" rows="3" maxlength="1000"></textarea>
        </label>
        {self._trap()}
        <p class="af-error" data-error role="alert"></p>
        <div class="af-actions">
          <button type="submit">Send suggestion</button>
{cancel}        </div>
      </form>
      {self._done("Thank you. Your suggestion has been sent.")}
    </div>"""

# ---------------------------------------------------------------------------
# Shared HTML fragments
# ---------------------------------------------------------------------------

def head(title, description, og_path="", og_image="og-share.png"):
    """<head> with SEO/OG basics. og_path like 'app/foo-bar.html' or ''.

    The canonical address (and og:url) is the page's pretty address:
    the .html form 308-redirects to it, so the suffix is stripped.
    og:image:width/height state the splash file's true size; the test
    suite checks them against assets/og-share.png itself."""
    pretty = og_path[:-5] if og_path.endswith(".html") else og_path
    url = SITE_URL + ("/" + pretty if pretty else "/")
    img = SITE_URL + "/assets/" + og_image
    return f"""<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{esc(url)}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:url" content="{esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Actually Free">
<meta property="og:locale" content="en_CA">
<meta property="og:image" content="{esc(img)}">
<meta property="og:image:width" content="2400">
<meta property="og:image:height" content="1260">
<meta property="og:image:alt" content="Actually Free — find the free apps they don't want you to see.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{esc(title)}">
<meta name="twitter:description" content="{esc(description)}">
<meta name="twitter:image" content="{esc(img)}">
<link rel="icon" href="/assets/mascot-friendly.webp">
<link rel="icon" type="image/png" sizes="32x32" href="/assets/icon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="/assets/icon-192.png">
<link rel="icon" type="image/png" sizes="512x512" href="/assets/icon-512.png">
<link rel="apple-touch-icon" href="/assets/icon-192.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#fdf4e7">
<link rel="stylesheet" href="/assets/styles.css">
<script async src="/c/c.js"></script>
</head>"""


def site_header():
    """Header shared by index + detail pages. Mode/theme switchers included.

    No Directory/QR-Cards tab pair: QR Cards lives in the header as an
    Android-style app icon, and its detail page links back to the directory.
    """
    # Theme icons borrowed from FundingSpark: half-circle = follow system,
    # sun = light, moon = dark. Icon-only buttons keep the header to one row.
    theme_btns = "".join(
        f'<button data-theme="{v}"{ " class=\"on\"" if v == "default" else "" }'
        f' title="{t}" aria-label="{t}">{s}</button>'
        for v, (s, t) in {
            "default": ('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" stroke="none"/></svg>', "Follow system"),
            "light": ('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg>', "Light"),
            "dark": ('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>', "Dark"),
        }.items()
    )
    help_href = FOOTER_LINKS["help"]
    return f"""<header class="site-header">
  <div class="header-inner">
    <a class="brand" href="/">
      <img id="mascot" src="/assets/mascot-friendly.webp" alt="Actually Guy, the Actually Free mascot" width="56" height="56">
      <span class="brand-text"><strong>Actually Free</strong><em>{esc(TAGLINE)}</em></span>
    </a>
    <a class="qr-appicon" href="/app/{QR_CARDS_SLUG}.html" title="QR Cards — a free app we made">
      <span class="qr-appicon-glyph" aria-hidden="true">{QR_GLYPH_SVG}</span>
      <span class="qr-appicon-label">QR Cards</span>
    </a>
    <div class="switchers">
      <div class="switcher" role="group" aria-label="Site mode">
        <button data-mode="playful" class="on" title="Playful mode">Playful</button><button data-mode="geek" title="Geek mode: full 2000s internet">Geek</button>
      </div>
      <div class="switcher theme-switcher" role="group" aria-label="Color theme">
        {theme_btns}
      </div>
    </div>
    <a class="header-help" href="{help_href}" title="Help" aria-label="Help"><span aria-hidden="true">?</span></a>
  </div>
</header>"""



# app-kit ui-memberspark (issue #65): the family footer's markup
# and styles are the kit's own, rendered by the kit's JavaScript
# from the vendored copy in vendor/app-kit/ (never edited). No
# sign-in code (#80). One exception since #84: the closing block
# is the site's own (see _own_closing below).
KIT_UI_DIR = os.path.join(HERE, "vendor", "app-kit", "ui-memberspark")
FOOTER_LINKS = {"about": "/about", "feedback": "/suggest",
                "help": "/help"}
_KIT_UI_SCRIPT = r"""
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const req = JSON.parse(readFileSync(0, "utf8"));
const kit = (f) => import(pathToFileURL(req.dir + "/" + f).href);
const { siteFooterHtml } = await kit("footer.js");
const { UI_MEMBERSPARK_FOOTER_CSS } = await kit("footer-styles.js");
process.stdout.write(JSON.stringify({
  footer: siteFooterHtml(req.footer),
  css: UI_MEMBERSPARK_FOOTER_CSS,
}));
"""
_KIT_UI = {}


# The closing block is the site's own (#84). The kit's closing names
# MemberSpark, but the owner's placement ruling (2026-12-14) puts
# Actually Free under Certifiable Media, and app footers align with
# the owner. The kit still renders the links row, the site's words
# above and the stripe bar; the closing three lines are drawn here,
# in the kit's shape and classes, with Certifiable Media's name,
# its link and its tagline.
def _own_closing(footer, product, year):
    marker = '<div class="ms-footer__closing">'
    head, sep, tail = footer.partition(marker)
    if not sep:
        raise SystemExit("app-kit footer has no closing block (#84)")
    end = tail.find("</div>")
    if end < 0:
        raise SystemExit("app-kit footer closing block never ends (#84)")
    own = ('<div class="ms-footer__closing">'
           '<p class="ms-footer__product">' + product + " © "
           + str(year) + "</p>"
           '<p>By <a href="https://certifiable.media">Certifiable '
           "Media</a></p>"
           "<p>Certifiably creative.</p></div>")
    return head + own + tail[end + len("</div>"):]


def kit_ui():
    """The kit's footer markup and styles, rendered
    once per build by node from the pinned copy."""
    if not _KIT_UI:
        req = {"dir": KIT_UI_DIR.replace(os.sep, "/"),
               "footer": {"product": "Actually Free",
                          "year": datetime.datetime.now(
                              datetime.timezone.utc).year,
                          "links": FOOTER_LINKS,
                          "above": FOOTER_ABOVE}}
        out = subprocess.run(
            ["node", "--input-type=module", "-e", _KIT_UI_SCRIPT],
            input=json.dumps(req), capture_output=True, text=True,
            encoding="utf-8", timeout=60)
        if out.returncode != 0:
            raise SystemExit("app-kit ui-memberspark could not render: "
                             + out.stderr.strip())
        rendered = json.loads(out.stdout)
        rendered["footer"] = _own_closing(rendered["footer"],
                                          req["footer"]["product"],
                                          req["footer"]["year"])
        _KIT_UI.update(rendered)
    return _KIT_UI


# The site's own words, standing above the kit's closing block
# (MS-LOOK-37): what the directory is, the fine print, its own
# links, the geek-mode trimmings and the counting line.
FOOTER_ABOVE = f"""<p class="about"><strong>Actually Free</strong> is a hand-curated directory of Android, Windows, Mac, iPhone and web apps that are
    actually free. Every app is checked before listing: no ads, no purchases, no subscriptions,
    no trials, no nagging and no surprise bundles.
    If an app breaks the promise, report it and we'll take a look.</p>
    <p class="fine-print"><strong>The fine print:</strong> We don't own these apps (except QR Cards).
    Not every store is equally trustworthy &mdash; download with judgment, use at your own risk.</p>
    <p class="footer-links">
      <a href="/suggest">Suggest an app</a> &middot;
      <a href="/what-is-free">What Is Free?</a> &middot;
      <a href="/">Directory</a> &middot;
      <a href="/app/{QR_CARDS_SLUG}.html">QR Cards</a>
    </p>
    <p class="geek-webring" aria-hidden="true"><span>&larr; prev</span> &middot; <button id="random-app" type="button">random</button> &middot; <span>next &rarr;</span></p>
    <p class="construction" aria-hidden="true"><span>UNDER CONSTRUCTION</span></p>
    <p class="count-line">We count clicks, not people.</p>"""


def site_footer(forms):
    return f"""<div class="site-footer">
  <div class="footer-inner">
{kit_ui()["footer"]}
  </div>
</div>
<script src="/assets/config.js"></script>
<script src="/assets/app.js"></script>
<script>if("serviceWorker" in navigator){{navigator.serviceWorker.register("/sw.js").catch(function(){{}});}}</script>"""


# ---------------------------------------------------------------------------
# index.html — the directory shell (tiles render client-side from apps.json)
# ---------------------------------------------------------------------------

def build_index(apps, forms):
    # Filter controls are rendered client-side from the apps.json payload (see
    # renderFilters in JS_CONTENT): the shell carries no filterable values, so
    # a stale page can never disagree with fresh data. The promise line is the
    # single PROMISES list, not a second hardcoded copy.
    promise_line = " \u00b7 ".join(
        f'<span class="lock">\u2713 {esc(p)}</span>' for p in PROMISES)
    # The browse section is the spine's first link (issue #52): static
    # links from the home page to every category page, so the whole
    # catalogue stands within two clicks of home in plain HTML.
    counts = Counter(a["category"] for a in apps)
    browse_items = "\n".join(
        f'      <li><a href="/{category_path(c)}">{esc(c)}</a>'
        f' <span class="hub-meta">{counts[c]} apps</span></li>'
        for c in sorted(counts))
    filter_defs = json.dumps(
        {"stores": FILTER_STORES, "attrs": FILTER_ATTRS},
        ensure_ascii=False).replace("</", "<\\/")
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head("Actually Free \u2014 " + TAGLINE,
      "A hand-curated directory of Android, Windows, Mac, iPhone and web apps that are actually free: no ads, no purchases, no subscriptions, no trials, no nagging and no surprise bundles. " + TAGLINE)}
<body>
{site_header()}
<main class="directory">
  <section class="hero">
    <h1 id="hero-title">Actually free Android apps.</h1>
    <p class="tagline"><span class="marquee-text">{esc(TAGLINE)}</span></p>
  </section>
  <p class="promise-line">{promise_line}</p>
  <section class="controls" aria-label="Search and filter">
    <input id="search" type="search" placeholder="Search apps, e.g. &quot;flashlight&quot;\u2026"
           aria-label="Search apps" autocomplete="off">
    <div class="platform-seg" id="platform-seg" role="group" aria-label="Filter by platform">
      <button class="seg on" data-platform="">All</button>
      <button class="seg" data-platform="android">{PLATFORM_SVG["android"]} Android</button>
      <button class="seg" data-platform="windows">{PLATFORM_SVG["windows"]} Windows</button>
      <button class="seg" data-platform="macos">{PLATFORM_SVG["macos"]} Mac</button>
      <button class="seg" data-platform="ios">{PLATFORM_SVG["ios"]} iOS</button>
      <button class="seg" data-platform="web">{PLATFORM_SVG["web"]} Web</button>
    </div>
    <div class="cat-stack">
      <div class="filter-row" id="category-chips" role="group" aria-label="Filter by category">
        <button class="chip on" data-cat="" style="--accent-h:210">All</button>
      </div>
      <div class="sub-collapse" id="sub-collapse">
        <div class="filter-row" id="subcategory-chips" role="group" aria-label="Filter by subcategory"></div>
      </div>
    </div>
    <script>var FILTER_DEFS = {filter_defs};</script>
    <div class="filter-row" id="attr-pills" role="group" aria-label="Narrow it down"></div>
    <div class="filter-row" id="store-pills" role="group" aria-label="Filter by store"></div>
    <div class="filter-row sort-row">
      <label>Sort:
        <select id="sort">
          <option value="name">Name A\u2013Z</option>
          <option value="rating">Highest rated</option>
        </select>
      </label>
      <span id="result-count" class="result-count" aria-live="polite"></span>
    </div>
  </section>
  <section id="grid" class="grid" aria-label="Apps"></section>
  <p id="empty-state" class="empty-state" hidden></p>
  <section class="browse" aria-label="Browse by category">
    <h2>Browse by category</h2>
    <ul class="hub-list">
{browse_items}
    </ul>
  </section>
</main>
{site_footer(forms)}
</body>
</html>
"""

# ---------------------------------------------------------------------------
# Detail pages — one real static HTML page per app (SEO)
# ---------------------------------------------------------------------------

STORE_LABELS = [("fdroid", "F-Droid"), ("izzy", "IzzyOnDroid"), ("openapk", "OpenAPK"), ("play", "Play"), ("appstore", "App Store"), ("github", "GitHub")]

# Filter pills on the directory page. These tables fix labels and ordering only;
# whether a pill appears is decided by the apps.json payload at runtime (a pill
# with no matching apps is dropped, so a stale page can never show a pill that
# empties the grid). The client renders them; nothing filterable is baked into
# the HTML shell. STORE order is the owner's preferred filter order.
FILTER_STORES = [("fdroid", "F-Droid"), ("izzy", "IzzyOnDroid"),
                 ("openapk", "OpenAPK"), ("play", "Google Play"),
                 ("appstore", "App Store"),
                 ("github", "GitHub")]
FILTER_ATTRS = [("open_source", "Open source"), ("offline", "Works offline"),
                ("no_account", "No account needed"), ("made_by_us", "Made by us"),
                ("reviewed", "Reviewed"), ("free_enough", "Free Enough"),
                ("personal_use", "Personal Use"), ("vibe", "Vibe-coded"),
                ("needs_hardware", "Needs special hardware")]


def fdroid_url(package):
    return f"https://f-droid.org/en/packages/{package}/"


def store_badges(app, big=False):
    parts = []
    for key, label in STORE_LABELS:
        if key == "fdroid":
            url = fdroid_url(app["package"]) if app["stores"]["fdroid"] else None
        else:
            url = app["stores"][key]
        if url:
            cls = "store-badge big" if big else "store-badge"
            parts.append(
                f'<a class="{cls}" data-store="{key}" data-app="{esc(app["slug"])}" '
                f'href="{esc(url)}" rel="noopener">{esc(label)}</a>')
    return "\n".join(parts)


def windows_downloads(app):
    """Download buttons for Windows listings: the official developer site
    is the primary call to action; stores and package managers are labeled
    alternatives, not trust endorsements."""
    dl = app.get("downloads") or {}
    parts = []
    if dl.get("official"):
        url = dl["official"]
        # When the primary download is PortableApps (dead-developer
        # exception), label it honestly instead of claiming it's the
        # developer's own site.
        label = ("PortableApps" if "portableapps.com" in url
                 else "Download from the developer")
        parts.append(
            f'<a class="dl-official" href="{esc(url)}" '
            f'rel="noopener">{label}</a>')
    for alt in dl.get("alternatives") or []:
        if alt.get("label") == "winget" and app.get("winget_id"):
            # A package-manager alternative with a known id renders as the
            # install command itself, not a link to a third-party listing.
            continue
        parts.append(
            f'<a class="store-badge big" href="{esc(alt["url"])}" '
            f'rel="noopener">{esc(alt["label"])}</a>')
    if app.get("winget_id"):
        parts.append(
            f'<p class="winget-cmd">Install with winget: '
            f'<code>winget install --id {esc(app["winget_id"])} -e</code></p>')
    return "\n".join(parts)


def macos_downloads(app):
    """Download buttons for Mac listings, mirroring the Windows pattern:
    the official developer site is the primary call to action; the Mac
    App Store and other sources are labeled alternatives, and a known
    Homebrew cask renders as its install command."""
    dl = app.get("downloads") or {}
    parts = []
    if dl.get("official"):
        parts.append(
            f'<a class="dl-official" href="{esc(dl["official"])}" '
            f'rel="noopener">Download from the developer</a>')
    for alt in dl.get("alternatives") or []:
        if alt.get("label") == "Homebrew" and app.get("brew_id"):
            continue
        parts.append(
            f'<a class="store-badge big" href="{esc(alt["url"])}" '
            f'rel="noopener">{esc(alt["label"])}</a>')
    if app.get("brew_id"):
        parts.append(
            f'<p class="brew-cmd">Install with Homebrew: '
            f'<code>brew install --cask {esc(app["brew_id"])}</code></p>')
    return "\n".join(parts)


def windows_compatibility(app):
    """Windows 11 compatibility line for a Windows listing, from the
    seed's evidence record. Statuses: unverified, publisher, distributor,
    tested, unsupported. Plain wording; no dates in the UI."""
    ev = app.get("windows11") or {}
    status = ev.get("status", "unverified")
    if status == "tested":
        detail = "Tested working on Windows 11"
        if ev.get("version"):
            detail += f' (version {esc(str(ev["version"]))})'
        return f'<p class="win-compat">{detail}.</p>'
    if status == "publisher":
        return ('<p class="win-compat">Windows 11: the publisher says '
                'it works.</p>')
    if status == "distributor":
        return ('<p class="win-compat">Windows 11: the distributor '
                'lists it as compatible.</p>')
    if status == "unsupported":
        return ('<p class="win-compat">Windows 11: not supported '
                '&mdash; listed for Windows 10 and earlier.</p>')
    return '<p class="win-compat">Windows 11: not yet verified.</p>'


ATTR_LABELS = {"open_source": "Open source",
               "offline": "Works offline",
               "no_account": "No account needed"}


def web_downloads(app):
    """A web listing's button goes to the app itself."""
    dl = app.get("downloads") or {}
    parts = [f'<a class="dl-official" href="{esc(dl["official"])}" '
             f'rel="noopener">Open the app</a>']
    for alt in dl.get("alternatives") or []:
        parts.append(f'<a class="store-badge big" href="{esc(alt["url"])}" '
                     f'rel="noopener">{esc(alt["label"])}</a>')
    return "\n".join(parts)


def transparency_pills(app):
    pills = [f'<span class="t-pill">\u2713 {esc(ATTR_LABELS[k])}</span>'
             for k in ("open_source", "offline", "no_account")
             if app["attrs"].get(k)]
    if app.get("needs_account"):
        pills.append('<span class="needs-account">needs account</span>')
    if app.get("personal_use"):
        pills.append('<span class="personal-use">personal use</span>')
    return "\n".join(pills)


PACKAGE_STOP_SEGMENTS = {"com", "org", "net", "io", "co", "uk", "www"}


def maker_segment(app):
    """The maker's name out of the app's package ("telesense" out of
    uk.co.telesense.tm.free), capitalized. Used only to tell apart two
    listings that share a name on one platform."""
    for seg in re.split(r"[.\-_]", (app.get("package") or "").lower()):
        if seg and seg not in PACKAGE_STOP_SEGMENTS:
            return seg.capitalize()
    return ""


# Clash flags from mark_clashes, keyed by slug. They live outside the
# app records so the published data/apps.json stays pure catalogue data.
_TITLE_MAKERS = {}
_DESC_NAME_SLUGS = set()


def meta_description(app):
    """The detail page's meta/og description: the app's blurb with the
    platform named at the end ("... — for Windows."). Two listings can
    share one blurb word for word (the Godot 3 and 4 editors carry the
    same store tagline); mark_clashes flags those, and the app's own
    name leads so the descriptions still differ."""
    plat_name = PLATFORM_NAMES.get(app.get("platform") or "android",
                                   "Android")
    suffix = (" \u2014 in your browser." if app.get("platform") == "web"
              else f" \u2014 for {plat_name}.")
    base = tidy(app["description"], 160 - len(suffix))
    base = re.sub(r"(\u2026|\.)$", "", base)
    if not base:
        return ""
    if app["slug"] in _DESC_NAME_SLUGS:
        base = tidy(f'{app["name"]}: {base}', 160 - len(suffix))
    return base + suffix


def mark_clashes(apps):
    """Flag the rare listings whose page title or meta description
    would otherwise repeat another page's word for word: two apps
    sharing a name on one platform (title), and two apps sharing one
    blurb on one platform (description)."""
    _TITLE_MAKERS.clear()
    _DESC_NAME_SLUGS.clear()
    by_name = {}
    for a in apps:
        by_name.setdefault((a["name"].lower(),
                            a.get("platform") or "android"), []).append(a)
    for group in by_name.values():
        if len(group) > 1:
            for a in group:
                _TITLE_MAKERS[a["slug"]] = maker_segment(a)
    by_desc = {}
    for a in apps:
        by_desc.setdefault(meta_description(a), []).append(a)
    for desc, group in by_desc.items():
        if desc and len(group) > 1:
            for a in group:
                _DESC_NAME_SLUGS.add(a["slug"])


def build_detail(app, forms):
    plat = app.get("platform") or "android"
    plat_name = PLATFORM_NAMES.get(plat, "Android")
    maker = (f' ({_TITLE_MAKERS[app["slug"]]})'
             if app["slug"] in _TITLE_MAKERS else "")
    where = "in your browser" if plat == "web" else f"for {plat_name}"
    if app["free_enough"]:
        title = (f'{app["name"]}{maker} {where} '
                 f'\u2014 free enough | Actually Free')
    else:
        title = (f'{app["name"]}{maker} {where} '
                 f'\u2014 actually free, no ads | Actually Free')
    desc = meta_description(app)
    rating_from = ("the App Store" if app.get("rating_source") == "appstore"
                   else "Google Play")
    rating = (f'<p class="rating">\u2605 {esc(app["rating"])} on {rating_from}</p>'
              if app.get("rating") else "")
    ribbon = '<span class="made-by-us">Made by us</span>' if app["made_by_us"] else ""
    per_badge = (f'<p class="per-badge-note">{esc(PER_BADGE_NOTE)}</p>'
                 if app["per_badge"] else "")
    personal_note = (f'<p class="personal-use-note">Free for personal use '
                     f'&mdash; businesses need a paid license.</p>'
                     if app["personal_use"] else "")
    if app["free_enough"]:
        promise_block = (
            f'<h2>Free Enough</h2>\n'
            f'<p class="free-enough-blurb">{esc(FREE_ENOUGH_BLURB)}</p>\n'
            f'<p>{esc(app["free_enough_reason"])}</p>')
    else:
        checks = "\n".join(
            f'<li><span class="lock">\u2713</span> {esc(p)}</li>' for p in PROMISES)
        promise_block = (
            f'<h2>The promise</h2>\n'
            f'<ul class="promise-checks">\n{checks}\n    </ul>')
    pills = transparency_pills(app)
    pills_block = (f'<div class="transparency"><h2>Transparency</h2><div class="t-pills">\n{pills}\n</div></div>'
                   if pills else "")
    # Real self-hosted icon when the icon hunt found one; otherwise the
    # letter tile. (The old f-droid.org hotlink guessed a URL pattern that
    # doesn't exist, so almost every app fell back to the letter.)
    icon_src = ("/" + app["icon"]) if app.get("icon") else None
    letter = esc(app["name"][0].upper())
    if app.get("icon_svg"):
        icon_block = f'<span class="icon-wrap large">{app["icon_svg"]}</span>'
    elif icon_src:
        icon_block = (
            '<span class="icon-wrap large">'
            f'<img src="{icon_src}" alt="" loading="lazy" '
            'onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\'">'
            f'<span class="letter-tile" style="display:none">{letter}</span></span>')
    else:
        icon_block = (
            '<span class="icon-wrap large">'
            f'<span class="letter-tile" style="display:flex">{letter}</span></span>')
    review = (f'<div class="review-note"><h2>Needs further review</h2>'
              f'<p>{esc(app["review_notes"] or "This listing hasn\u2019t been fully verified yet \u2014 help us check it.")}</p></div>'
              if app.get("needs_review") else "")
    desc_html = (f'<p class="desc">{esc(app["description"])}</p>'
                 if app.get("description") else "")
    get_it = (windows_downloads(app) if app.get("platform") == "windows"
              else macos_downloads(app) if app.get("platform") == "macos"
              else web_downloads(app) if plat == "web"
              else store_badges(app, big=True))
    compat = (windows_compatibility(app) if app.get("platform") == "windows"
              else "")
    tags = "".join(f'<span class="web-tag">{esc(t)}</span>'
                   for t in web_tags(app))
    tags_block = f'<p class="web-tags">{tags}</p>' if tags else ""
    if app.get("vibe"):
        tags_block += f'\n    <p class="vibe-note">{esc(VIBE_NOTE)}</p>'
    platform_line = (
        f'<p class="platform-line"><span class="platform-tag">'
        f'{PLATFORM_SVG.get(plat, PLATFORM_SVG["android"])}</span>'
        f" {esc(plat_name)}</p>")
    sib = ""
    sibs = app.get("siblings") or (
        [{"slug": app["sibling_slug"], "platform": app["sibling_platform"]}]
        if app.get("sibling_slug") else [])
    if sibs:
        links = [f'<a href="/app/{esc(s["slug"])}.html">'
                 f'{esc(PLATFORM_NAMES.get(s["platform"], s["platform"]))}</a>'
                 for s in sibs]
        joined = (links[0] if len(links) == 1
                  else ", ".join(links[:-1]) + " and " + links[-1])
        sib = f'<p class="sibling-link">Also available on {joined}</p>'
    # The category line links up the spine to the hub pages, and the
    # cluster links across it to the same-subcategory neighbours
    # (issue #52; the picks are resolved by resolve_clusters).
    cat_line = (f'<a href="/{category_path(app["category"])}">'
                f'{esc(app["category"])}</a>')
    if app["subcategory"]:
        cat_line += (f' \u00b7 <a href="/{subcategory_path(app["category"], app["subcategory"])}">'
                     f'{esc(app["subcategory"])}</a>')
    cluster_html = ""
    picks = app.get("cluster") or []
    if picks:
        items = "\n".join(
            f'<li><a href="/app/{esc(p["slug"])}">{esc(p["name"])}</a>'
            f' <span class="hub-meta">'
            f'{esc(PLATFORM_NAMES.get(p["platform"], p["platform"]))}</span></li>'
            for p in picks)
        cluster_html = (
            f'<div class="cluster"><h2>More {esc(app["subcategory"])} apps</h2>\n'
            f'<ul class="hub-list">\n{items}\n</ul></div>')
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head(title, desc, f"app/{app['slug']}.html")}
<body>
{site_header()}
<main class="detail">
  <p><a class="back" href="/">&larr; Back to the directory</a></p>
  <article class="detail-card">
    <div class="detail-head">
      {icon_block}
      <div>
        <h1>{esc(app["name"])} {ribbon}</h1>
        <p class="cat">{cat_line}</p>
        {rating}
        {platform_line}
        {sib}
      </div>
    </div>
    {desc_html}
    {tags_block}
    {review}
    <h2>Get it</h2>
    <div class="get-it">
{get_it}
    </div>
    {compat}
    {per_badge}
    {personal_note}
    {promise_block}
    {pills_block}
    {cluster_html}
    <h2>Something wrong?</h2>
    <p class="feedback-note">Reports go to a human review queue. No timeline promised
    \u2014 this is a small pilot, but every report gets read.</p>
{forms.report_form(app)}
  </article>
</main>
{site_footer(forms)}
</body>
</html>
"""


def _hub_app_item(app):
    """One app in a hub list: its name linking to its page, with the
    platform and, where one stands, its store rating beside it."""
    plat = PLATFORM_NAMES.get(app.get("platform") or "android", "Android")
    meta = esc(plat)
    if _rating_value(app) is not None:
        meta += f' \u00b7 \u2605 {esc(app["rating"])}'
    return (f'<li><a href="/app/{esc(app["slug"])}">{esc(app["name"])}</a>'
            f' <span class="hub-meta">{meta}</span></li>')


def build_category_page(category, groups, forms):
    """A category hub: links to the category's subcategory pages,
    then every app in the category grouped under its subcategory,
    strongest first within each group (issue #52). Linking every app
    here is what puts each app page two clicks from home."""
    subs = sorted(s for (c, s) in groups if c == category)
    total = sum(len(groups[(category, s)]) for s in subs)
    title = f"{category} apps \u2014 actually free, no ads | Actually Free"
    desc = (f"{total} actually free {category} apps for Android, Windows, "
            f"Mac, iPhone and the web: no ads, no purchases, no subscriptions, "
            f"no trials, no nagging and no surprise bundles.")
    nav = "\n".join(
        f'<li><a href="/{subcategory_path(category, s)}">{esc(s)}</a>'
        f' <span class="hub-meta">{len(groups[(category, s)])} apps</span></li>'
        for s in subs)
    sections = []
    for s in subs:
        items = "\n".join(_hub_app_item(a)
                          for a in doorway_order(groups[(category, s)]))
        sections.append(
            f'<h2><a href="/{subcategory_path(category, s)}">{esc(s)}</a></h2>\n'
            f'<ul class="hub-list">\n{items}\n</ul>')
    body = "\n".join(sections)
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head(title, desc, category_path(category) + ".html")}
<body>
{site_header()}
<main class="detail">
  <p><a class="back" href="/">&larr; Back to the directory</a></p>
  <article class="detail-card">
    <h1>{esc(category)}</h1>
    <p class="hub-count">{total} apps, in {len(subs)} subcategories.</p>
    <ul class="hub-list">
{nav}
    </ul>
{body}
  </article>
</main>
{site_footer(forms)}
</body>
</html>
"""


def build_subcategory_page(category, subcategory, group, forms):
    """A subcategory hub: the subcategory's doorway (issue #52).
    Every app in the subcategory, strongest first, so the crawl
    meets the apps that matter most at the top of the page."""
    title = (f"{subcategory} apps in {category} \u2014 actually free, "
             f"no ads | Actually Free")
    desc = (f"{len(group)} actually free {subcategory} apps in {category} "
            f"for Android, Windows, Mac, iPhone and the web: no ads, no purchases, "
            f"no subscriptions, no trials, no nagging and no surprise "
            f"bundles.")
    items = "\n".join(_hub_app_item(a) for a in doorway_order(group))
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head(title, desc, subcategory_path(category, subcategory) + ".html")}
<body>
{site_header()}
<main class="detail">
  <p><a class="back" href="/{category_path(category)}">&larr; {esc(category)}</a></p>
  <article class="detail-card">
    <h1>{esc(subcategory)}</h1>
    <p class="hub-count">{len(group)} apps in
    <a href="/{category_path(category)}">{esc(category)}</a>.</p>
    <ul class="hub-list">
{items}
    </ul>
  </article>
</main>
{site_footer(forms)}
</body>
</html>
"""


def build_suggest(forms):
    # Suggest-an-app as its own page, styled like an app detail page.
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head("Suggest an app \u2014 Actually Free",
      "Suggest an Android, Windows, Mac, iPhone or web app for the Actually Free directory: no ads, no purchases, no subscriptions, no trials, no nagging and no surprise bundles.",
      og_path="suggest")}
<body>
{site_header()}
<main class="detail">
  <p><a class="back" href="/">&larr; Back to the directory</a></p>
  <article class="detail-card">
    <div class="detail-head">
      <div>
        <h1>Suggest an app</h1>
        <p class="cat">Know an Android, Windows, Mac, iPhone or web app that's actually free? Tell us where to find it and why.</p>
      </div>
    </div>
{forms.suggest_form(visible=True)}
  </article>
</main>
{site_footer(forms)}
</body>
</html>
"""


def build_free_bar(forms):
    # "What Is Free?" — the quality bar, in the owner's words (2026-10-11).
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head("What Is Free? \\u2014 Actually Free",
      "What \\u201cactually free\\u201d means: no ads, no purchases, no subscriptions, no trials, no nagging and no surprise bundles.",
      og_path="what-is-free")}
<body>
{site_header()}
<main class="detail">
  <p><a class="back" href="/">&larr; Back to the directory</a></p>
  <article class="detail-card">
    <div class="detail-head">
      <div>
        <h1>What Do We Mean By Free?</h1>
        <p class="cat">Actually Free means no ads, no purchases, no subscriptions, no trials, no nagging and no surprise bundles. The details:</p>
      </div>
    </div>
    <ul>
      <li><strong>No ads.</strong> None. Not a banner, not a pop-up, not a &ldquo;sponsored&rdquo; anything.</li>
      <li><strong>No in-app purchases.</strong> No extra levels, no coins, no unlocks.</li>
      <li><strong>No subscriptions.</strong> No monthly charges, no free trials that turn into charges.</li>
      <li><strong>No trials.</strong> &ldquo;Free for 30 days&rdquo; is not free.</li>
      <li><strong>No nagging.</strong> Begging you to upgrade every launch counts as an ad. A single dismissible mention is information, every-launch popups are ads.</li>
      <li><strong>No surprise bundles.</strong> The installer installs the app and nothing else &mdash; no toolbars, no pre-checked &ldquo;special offers&rdquo; and no cryptominer hitching a ride.</li>
      <li><strong>No paid versions.</strong> No &ldquo;pro&rdquo; edition with the good features locked away.</li>
      <li><strong>No paid server.</strong> A free client that depends on a paid or subscription service is not free.</li>
    </ul>
    <p>Requesting donations is fine &mdash; as long as everything works whether you donate or not.</p>
    <p><strong>Free Enough:</strong> some apps have paid upgrades, but their free tier is the complete product &mdash; most people who use them never feel the need to pay. They're tagged <span class="free-enough">Free Enough</span>, and each one's page explains exactly why the free version is enough. The bar above still applies to everything else.</p>
    <p><strong>Personal Use:</strong> some apps are free for people but paid for businesses. They're tagged <span class="free-enough">Personal Use</span> so the license limit is visible before you download.</p>
    <p><strong>Needs Account:</strong> some apps require an account for their core features. They're tagged <span class="needs-account">needs account</span> so you know before you install.</p>
    <p>We check app details before listing &mdash; some by hand, some with automated checks &mdash; but we have not installed or tested them all; use caution when installing.</p>
    <p>Developers change their minds. If a listed app starts charging, tell us and we'll re-check it.</p>
    <p>Anything marked <span class="needs-review">needs &#128064;</span> is still waiting on a human review.</p>
    <p><strong>Why the list is short:</strong> most &ldquo;free&rdquo; apps aren't actually free. They show you ads or sell you things. We'd rather list a few hundred apps we trust than thousands we don't.</p>
    <p>Know an app that belongs here? <a href="/suggest">Suggest it</a>. Spot one that broke the rules? Tell us and we'll pull it.</p>
  </article>
</main>
{site_footer(forms)}
</body>
</html>
"""


# Actually Free is a Certifiable Media app (the owner's placement
# ruling, 2026-12-14, issue #84): the "Who made this" words name
# Certifiable Media, and the properties list below mirrors the
# family list on certifiable.media's home page (its "Games and
# Apps" section, certifiablemedia #318). Actually Free also stands
# as a listing on the MemberSpark Tools page; a listing is not a
# family claim and carries no branding on this site.
CANADA_FLAG_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 24" '
    'width="1.05em" height="0.7em" role="img" aria-label="Canada" '
    'style="vertical-align:-0.05em">'
    '<rect width="36" height="24" fill="#fff"/>'
    '<rect width="9" height="24" fill="#d80621"/>'
    '<rect x="27" width="9" height="24" fill="#d80621"/>'
    '<path d="M18 4l1.7 3.4 2.2-.9-.8 5 2.3-1.7.5 1.6 2.4-.7-1 3.4 '
    '1.1.9-4.8 3.8.4 1.4-4-.5v3.7h-1.4v-3.7l-4 .5.4-1.4-4.8-3.8 '
    '1.1-.9-1-3.4 2.4.7.5-1.6 2.3 1.7-.8-5 2.2.9z" fill="#d80621"/>'
    '</svg>')
MORE_FROM_CERTIFIABLE_MEDIA = [
    ("The Studio", [
        ("Certifiable Media", "https://certifiable.media",
         "A Canadian indie studio: films, stories and the shop.")]),
    ("Games", [
        ("Bitcoin Runner", "https://bitcoin.certifiable.media",
         "A pixel-art runner about stacking sats, built with Claude "
         "as the design partner. Finite levels, real finish lines, "
         "90-second score attacks."),
        ("Island Explorers", "https://island.certifiable.media",
         "Explore Vancouver Island’s gold rushes, 85-million-year-old "
         "sea monsters, historic wildfires, earthquakes, and 19 live "
         "scientific datasets.")]),
    ("Apps", [
        ("AI Predictions", "https://ai.certifiable.media",
         "Predictions about the effects of AI on humanity."),
        ("Meme Desk", "https://memes.certifiable.media",
         "386 classic meme templates, captions included. Free, "
         "no sign-up."),
        ("Actually Free", "/",
         "A directory of genuinely free apps: no ads, no in-app "
         "purchases, no subscriptions, ever."),
        ("One Inch Scale", "https://oneinchscale.com",
         "Come for the one tiny thing you need. Stay for just one "
         "more miniature."),
        ("Writers’ Atlas", "https://writers-atlas.com",
         "A searchable map of 1034 writing tools, devices, models "
         "and habits."),
        ("Clipart Mania!", "https://clipart.certifiable.media",
         "Coloured pencil cats and dogs in hats — every design free, "
         "one tap to download.")]),
]


def build_about(forms):
    groups = "\n".join(
        f"    <h3>{esc(h)}</h3>\n    <ul>\n" + "\n".join(
            f'      <li><a href="{esc(u)}">{esc(n)}</a> &mdash; {esc(d)}</li>'
            for n, u, d in items) + "\n    </ul>"
        for h, items in MORE_FROM_CERTIFIABLE_MEDIA)
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head("About — Actually Free",
      "About Actually Free: a hand-curated directory of genuinely free apps, made by Certifiable Media on Vancouver Island, Canada.",
      og_path="about")}
<body>
{site_header()}
<main class="detail">
  <p><a class="back" href="/">&larr; Back to the directory</a></p>
  <article class="detail-card">
    <div class="detail-head">
      <div>
        <h1>About Actually Free</h1>
        <p class="cat">A hand-curated directory of apps that are actually free. What we mean by that is on <a href="/what-is-free">What Is Free?</a>.</p>
      </div>
    </div>
    <h2>Who made this</h2>
    <p>Actually Free is made by Certifiable Media on Vancouver Island, Canada. {CANADA_FLAG_SVG}</p>
    <p>Crafted by makers, for makers.</p>
    <h2>More from Certifiable Media</h2>
{groups}
  </article>
</main>
{site_footer(forms)}
</body>
</html>
"""


def build_help(forms):
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head("Help — Actually Free",
      "Help with Actually Free: how to find an app, report a problem with a listing and suggest an app.",
      og_path="help")}
<body>
{site_header()}
<main class="detail">
  <p><a class="back" href="/">&larr; Back to the directory</a></p>
  <article class="detail-card">
    <div class="detail-head">
      <div>
        <h1>Help</h1>
        <p class="cat">Finding apps, fixing a listing and adding one.</p>
      </div>
    </div>
    <h2>Finding an app</h2>
    <p>Search and filter on the <a href="/">home page</a>, or browse by category. Each app's page says which platforms it is on and why it counts as free.</p>
    <h2>Something wrong with a listing</h2>
    <p>Every app's page has a button to report a problem with that listing. If an app starts charging or showing ads, tell us there and we'll re-check it.</p>
    <h2>Adding an app</h2>
    <p>Use <a href="/suggest">Suggest an app</a>. What counts as free is on <a href="/what-is-free">What Is Free?</a>.</p>
    <h2>Anything else</h2>
    <p>Send it through <a href="/suggest">the feedback form</a>; it reaches the people who run the site.</p>
  </article>
</main>
{site_footer(forms)}
</body>
</html>
"""


def build_404(forms):
    # The 404 page. Cloudflare Pages serves this file with a real 404
    # status for any address that matches nothing else. Without it,
    # Pages falls back to serving index.html with a 200 for every
    # unknown address, pages and assets alike (proven locally with
    # wrangler pages dev on the committed tree, 2026-10-28).
    return f"""<!DOCTYPE html>
<html lang="en" data-mode="playful" data-theme="default">
{head("Page not found \u2014 Actually Free",
      "That page is not in the directory. Head back to the front page "
      "to browse apps that are actually free.",
      og_path="404.html")}
<body>
{site_header()}
<main class="detail">
  <article class="detail-card">
    <h1>Page not found</h1>
    <p class="desc">The page you asked for is not here. The address may
    be wrong, or the app may have left the directory.</p>
    <p><a href="/">Back to the directory</a></p>
  </article>
</main>
{site_footer(forms)}
</body>
</html>
"""


def source_date(path):
    """The date a source file last changed: its last git commit date, or
    the file's own modified date when no git history answers."""
    try:
        out = subprocess.run(
            ["git", "-C", HERE, "log", "-1", "--format=%cs", "--", path],
            capture_output=True, text=True, timeout=10)
        date = out.stdout.strip()
        if out.returncode == 0 and re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            return date
    except Exception:
        pass
    return datetime.date.fromtimestamp(os.path.getmtime(path)).isoformat()


def build_sitemap(apps):
    # <lastmod> is the date each page's source last changed: for an app
    # page, the last commit date of the seed file its record came from;
    # for the three site pages, the newest seed date or generate.py's own
    # date, whichever is later (the home page renders the whole
    # catalogue, so it changes when any seed does).
    date_by_path = {}

    def date_of(path):
        if path not in date_by_path:
            date_by_path[path] = source_date(path)
        return date_by_path[path]

    site_date = max([date_of(p) for p in set(SEED_ORIGINS.values())] +
                    [date_of(os.path.join(HERE, "generate.py"))])
    urls = [f"  <url><loc>{SITE_URL}/</loc><lastmod>{site_date}</lastmod></url>",
            f"  <url><loc>{SITE_URL}/suggest</loc><lastmod>{site_date}</lastmod></url>",
            f"  <url><loc>{SITE_URL}/what-is-free</loc><lastmod>{site_date}</lastmod></url>",
            f"  <url><loc>{SITE_URL}/about</loc><lastmod>{site_date}</lastmod></url>",
            f"  <url><loc>{SITE_URL}/help</loc><lastmod>{site_date}</lastmod></url>"]
    # The hub pages (issue #52): they render the whole catalogue's
    # data, so they carry the site date like the home page.
    groups = subcategory_groups(apps)
    for cat in sorted({c for c, _ in groups}):
        urls.append(f"  <url><loc>{SITE_URL}/{category_path(cat)}</loc>"
                    f"<lastmod>{site_date}</lastmod></url>")
        for sub in sorted(s for (c, s) in groups if c == cat):
            urls.append(
                f"  <url><loc>{SITE_URL}/{subcategory_path(cat, sub)}</loc>"
                f"<lastmod>{site_date}</lastmod></url>")
    for app in apps:
        d = date_of(SEED_ORIGINS[app["slug"]])
        urls.append(f"  <url><loc>{SITE_URL}/app/{app['slug']}</loc>"
                    f"<lastmod>{d}</lastmod></url>")
    return ("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
            "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n"
            + "\n".join(urls) + "\n</urlset>\n")


ROBOTS = ("User-agent: *\nAllow: /\n"
          f"Sitemap: {SITE_URL}/sitemap.xml\n")

CSS_CONTENT = r"""
/* ================= Actually Free =================
   Playful skin (default) + Geek 2000s skin, with an orthogonal
   Default/Light/Dark theme layer. Mode = skin, theme = palette. */

:root, :root[data-theme="light"] {
  --bg: #fdf4e7;
  --ink: #33241a;
  --muted: #8a6f5c;
  --card: #ffffff;
  --card-edge: #eed7b8;
  --accent: #c2570b;
  --accent-soft: #fce8d2;
  --on-accent: #ffffff;
  --good: #1f9d55;
  --good-soft: #e0f4e8;
  --header-bg: #fff9f0;
  --chip-bg: #f8e6cc;
  --chip-on: #33241a;
  --input-bg: #ffffff;
  --shadow: 0 2px 12px rgba(194, 87, 11, 0.14);
  --radius: 16px;
  --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #1a1109;
    --ink: #f7ecda;
    --muted: #caa77f;
    --card: #251810;
    --card-edge: #4d3823;
    --accent: #f0a04b;
    --accent-soft: #3a2413;
    --on-accent: #241708;
    --good: #55c47e;
    --good-soft: #143a24;
    --header-bg: #201309;
    --chip-bg: #33200f;
    --chip-on: #f7ecda;
    --input-bg: #251810;
    --shadow: 0 2px 12px rgba(0, 0, 0, 0.45);
  }
}
:root[data-theme="dark"] {
  --bg: #1a1109;
  --ink: #f7ecda;
  --muted: #caa77f;
  --card: #251810;
  --card-edge: #4d3823;
  --accent: #f0a04b;
  --accent-soft: #3a2413;
  --on-accent: #241708;
  --good: #55c47e;
  --good-soft: #143a24;
  --header-bg: #201309;
  --chip-bg: #33200f;
  --chip-on: #f7ecda;
  --input-bg: #251810;
  --shadow: 0 2px 12px rgba(0, 0, 0, 0.45);
}

* { box-sizing: border-box; }
html, body { overflow-x: clip; } /* no horizontal scrolling, ever */
body {
  margin: 0;
  font-family: var(--font);
  background: var(--bg);
  color: var(--ink);
  line-height: 1.5;
  -webkit-text-size-adjust: 100%;
}
a { color: var(--accent); }

/* ---------- header ---------- */
/* The Standards' 56px header band (#61): the height holds the
   border, in both modes, at every width; everything inside is
   sized to fit one row. */
.site-header {
  background: var(--header-bg);
  border-bottom: 1px solid var(--card-edge);
  position: sticky;
  top: 0;
  z-index: 50;
  box-sizing: border-box;
  height: 56px;
}
.header-inner {
  max-width: 1100px;
  height: 100%;
  margin: 0 auto;
  padding: 0 16px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: nowrap;
}
.brand { display: flex; align-items: center; gap: 10px; text-decoration: none; color: var(--ink); }
.brand img { width: 42px; height: 42px; border-radius: 10px; box-shadow: var(--shadow); }
.brand-text { display: flex; flex-direction: column; line-height: 1.2; }
.brand-text strong { font-size: 1.2rem; letter-spacing: 0.2px; color: var(--accent); }
.brand-text em { font-style: normal; font-size: 0.78rem; color: var(--muted); }
/* QR Cards as an Android-style home-screen app icon, next to the switchers */
.qr-appicon {
  margin-left: auto;
  display: flex; flex-direction: column; align-items: center; gap: 1px;
  text-decoration: none; color: var(--ink);
  padding: 2px 6px; border-radius: 10px;
}
.qr-appicon:hover { background: var(--accent-soft); }
.qr-appicon-glyph {
  width: 32px; height: 32px; border-radius: 8px;
  background: #ffffff; border: 1px solid var(--card-edge);
  display: flex; align-items: center; justify-content: center;
  box-shadow: var(--shadow); overflow: hidden;
}
.qr-appicon-glyph svg { width: 26px; height: 26px; display: block; }
.qr-appicon-label { font-size: 0.62rem; font-weight: 600; line-height: 1.2; color: var(--muted); white-space: nowrap; }
/* Help in the header (the Standards' header-help, #61): a round
   question mark that opens the Help section of What Is Free. */
.header-help {
  flex: none;
  width: 30px; height: 30px; border-radius: 999px;
  border: 1px solid var(--card-edge);
  display: flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: 0.95rem; line-height: 1;
  color: var(--muted); text-decoration: none;
}
.header-help:hover { background: var(--accent-soft); color: var(--ink); }
.switchers { display: flex; gap: 8px; }
.switcher { display: flex; border: 1px solid var(--card-edge); border-radius: 999px; overflow: hidden; }
.switcher button {
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  padding: 7px 11px;
  cursor: pointer;
}
.switcher button.on { background: var(--ink); color: var(--bg); }
/* Icon-only theme buttons (FundingSpark's half-circle / sun / moon) */
.switcher.theme-switcher button { padding: 6px 9px; line-height: 0; }
.switcher.theme-switcher button svg { width: 20px; height: 20px; display: block; }
/* ---------- layout ---------- */
main { max-width: 1100px; margin: 0 auto; padding: 20px 16px 48px; }
.hero h1 { font-size: clamp(1.6rem, 4vw, 2.4rem); margin: 0.2em 0 0.1em; }
.tagline { color: var(--muted); font-size: 1.05rem; margin: 0 0 1em; overflow: hidden; }

/* ---------- promise line: checkmarks, no box, breathing room below ---------- */
.promise-line { margin: 20px 0 26px; font-size: 1rem; }
.lock { color: var(--good); font-weight: 700; white-space: nowrap; }

/* ---------- controls ---------- */
.controls { margin-bottom: 20px; }
#search {
  width: 100%;
  font: inherit;
  font-size: 1.05rem;
  padding: 12px 16px;
  border: 1px solid var(--card-edge);
  border-radius: 999px;
  background: var(--input-bg);
  color: var(--ink);
  margin-bottom: 12px;
}
#search:focus { outline: 2px solid var(--accent); border-color: var(--accent); }
/* Filter rows scroll horizontally on narrow screens; on desktop each group
   wraps into its own band instead of an endless scroll strip. */
.filter-row { display: flex; flex-wrap: nowrap; gap: 8px; margin-bottom: 10px; align-items: center; overflow-x: auto; padding-bottom: 4px; scrollbar-width: none; }
@media (min-width: 900px) {
  .filter-row { flex-wrap: wrap; overflow-x: visible; }
  #category-chips, #subcategory-chips { border-radius: 20px; }
}
.filter-row::-webkit-scrollbar { display: none; }
.filter-row .chip, .filter-row .pill { flex: 0 0 auto; }
.chip, .pill {
  border: 1px solid var(--card-edge);
  background: var(--chip-bg);
  color: var(--ink);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 600;
  padding: 7px 13px;
  border-radius: 999px;
  cursor: pointer;
}
.chip.on, .pill.on { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
/* Categories and subcategories share one visual language: a single joined
   segmented control per group, neutral segments, the active segment filled
   with the category hue. The hue ties the two rows (and the tiles) together. */
#category-chips {
  background: var(--input-bg);
  border: 1px solid var(--card-edge);
  border-radius: 999px;
  padding: 3px;
  gap: 2px;
  width: fit-content;
  max-width: 100%;
}
#category-chips .chip { border-color: transparent; background: transparent; }
#category-chips .chip.on {
  background: hsl(var(--accent-h, 210) 70% 60%);
  border-color: hsl(var(--accent-h, 210) 70% 60%);
  color: #0d0d14;
}
/* Category + subcategory stack: the subcategory bar attaches directly under
   the category bar (borders connect) and rolls down from behind it when a
   category is selected. The .sub-collapse wrapper uses grid 0fr->1fr so the
   expand animation always targets the intrinsic height — no JS measurement,
   immune to font-load or wrapping timing. */
.cat-stack { position: relative; }
.cat-stack #category-chips { position: relative; z-index: 2; margin-bottom: 0; }
.sub-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transform: translateY(-12px);
  position: relative; z-index: 1;
  margin-top: 0; margin-bottom: 10px;
  transition: grid-template-rows .32s ease, opacity .28s ease, transform .32s ease,
              margin-top .32s ease;
  pointer-events: none;
}
.sub-collapse.open {
  grid-template-rows: 1fr;
  opacity: 1;
  transform: translateY(0);
  margin-top: 2px;
  pointer-events: auto;
}
.sub-collapse > #subcategory-chips {
  overflow-x: auto;
  overflow-y: hidden;
  min-height: 0;
  min-width: 0;
  background: var(--input-bg);
  border: 1px solid var(--card-edge);
  border-radius: 999px;
  padding: 3px;
  gap: 2px;
  width: fit-content;
  max-width: 100%;
  margin-bottom: 0;
  transition: padding-top .32s ease, padding-bottom .32s ease,
              border-top-width .32s ease, border-bottom-width .32s ease;
}
.sub-collapse:not(.open) > #subcategory-chips {
  padding-top: 0; padding-bottom: 0;
  border-top-width: 0; border-bottom-width: 0;
}
#subcategory-chips .chip {
  border-color: transparent; background: transparent; border-radius: 999px;
  font-size: 0.78rem; padding: 5px 11px; font-weight: 500;
}
#subcategory-chips .chip.on {
  background: hsl(var(--accent-h, 210) 70% 60%);
  border-color: hsl(var(--accent-h, 210) 70% 60%);
  color: #0d0d14;
}
/* Chip slide: old names scroll away left, new names slide in from the right
   when the category changes. */
#subcategory-chips .chip { transition: transform .16s ease, opacity .16s ease; }
#subcategory-chips .chip.chip-out { transform: translateX(-26px); opacity: 0; }
#subcategory-chips .chip.chip-in { transform: translateX(26px); opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .sub-collapse, .sub-collapse > #subcategory-chips, #subcategory-chips .chip { transition: none; }
}
.sort-row { justify-content: space-between; }
.sort-row select {
  font: inherit;
  padding: 7px 10px;
  border-radius: 10px;
  border: 1px solid var(--card-edge);
  background: var(--input-bg);
  color: var(--ink);
}
.result-count { color: var(--muted); font-size: 0.9rem; }

/* ---------- tile grid ---------- */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 14px;
}
.tile {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  background:
    linear-gradient(180deg, rgba(255,255,255,0.5), rgba(255,255,255,0) 42%),
    var(--card);
  border: 1px solid var(--card-edge);
  border-top: 3px solid hsl(var(--accent-h, 210) 70% 60%);
  border-radius: var(--radius);
  padding: 14px;
  text-decoration: none;
  color: var(--ink);
  box-shadow: var(--shadow);
  position: relative;
  transition: transform 0.12s ease;
}
.tile:hover { transform: translateY(-2px); }
/* The title drops below the icon only when its longest word will not
   fit beside it, so words never snap on narrow tiles. */
.tile-top { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.tile-top > span:last-child:not(.icon-wrap) { flex: 1 1 min-content; min-width: 0; }
.icon-wrap {
  width: 52px; height: 52px; flex: 0 0 52px;
  border-radius: 14px;
  overflow: hidden;
  background: linear-gradient(135deg, hsl(var(--accent-h, 210) 70% 88%), hsl(var(--accent-h, 210) 70% 76%));
  border: 2px solid hsl(var(--accent-h, 210) 65% 62%);
  display: flex; align-items: center; justify-content: center;
}
.icon-wrap img { width: 100%; height: 100%; object-fit: cover; }
.icon-wrap svg { width: 100%; height: 100%; display: block; }
.icon-wrap.large { width: 84px; height: 84px; flex-basis: 84px; border-radius: 20px; }
.letter-tile {
  width: 100%; height: 100%;
  align-items: center; justify-content: center;
  font-size: 1.7rem; font-weight: 800;
  color: hsl(var(--accent-h, 210) 60% 30%);
}
.tile h3 { margin: 0; font-size: 1rem; line-height: 1.25; overflow-wrap: break-word; } /* break-word only: whole words move, never an arbitrary mid-word snap */
/* Subcategory (+ "Made by us") pill row: its own full-width row under the
   title, so pills never truncate against the icon column and every tile
   header has the same shape. Ellipsis is a backstop for very long names. */
.tile-pills { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.tile .subpill {
  display: inline-block; font-size: 0.74rem; font-weight: 700;
  padding: 2px 10px; border-radius: 999px;
  background: hsl(var(--accent-h, 210) 60% 30%);
  color: hsl(var(--accent-h, 210) 85% 88%);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;
}
.tile .desc { font-size: 0.83rem; color: var(--muted); margin: 0;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tile .rating { font-size: 0.82rem; color: var(--muted); margin: 0; }
.badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
.store-badge {
  font-size: 0.72rem; font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  text-decoration: none;
  border: 1px solid var(--card-edge);
}
a.store-badge:hover { filter: brightness(0.96); }
.verified {
  font-size: 0.75rem; font-weight: 700; color: var(--good);
  display: inline-flex; align-items: center; gap: 4px;
}
/* "Free Enough" — same spot as the verified line, but a distinct warm tag:
   paid upgrades exist, the free tier is the complete product. */
.free-enough {
  font-size: 0.72rem; font-weight: 700; color: #92400e;
  background: #fde9c8; border: 1px solid #e8b96a;
  padding: 4px 10px; border-radius: 999px;
  display: inline-flex; align-items: center;
}
:root[data-theme="dark"] .free-enough { color: #fbd9a4; background: #4a2c10; border-color: #8a5a24; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .free-enough { color: #fbd9a4; background: #4a2c10; border-color: #8a5a24; }
}
/* Web listing tags: vibe, hardware needs and models (issue #103). */
.web-tag {
  font-size: 0.72rem; font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--chip-bg);
  color: var(--ink);
  border: 1px solid var(--card-edge);
}
.web-tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 0; }
.vibe-note { margin: 8px 0 0; font-weight: 600; }
.free-enough-blurb {
  font-weight: 600;
}
/* "needs review" — same pill shape as store badges, dashed = provisional */
.needs-review {
  font-size: 0.72rem; font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  border: 1px dashed var(--accent);
}
/* "needs account" — same pill shape as the other badges, solid = confirmed */
.needs-account {
  font-size: 0.72rem; font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  background: #e8eefc;
  color: #1e40af;
  border: 1px solid #93b4f5;
  white-space: nowrap;
}
:root[data-theme="dark"] .needs-account { color: #bcd0fb; background: #1c2a4d; border-color: #3f5d9e; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .needs-account { color: #bcd0fb; background: #1c2a4d; border-color: #3f5d9e; }
}
.personal-use {
  font-size: 0.72rem; font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  background: #f0e9fc;
  color: #6d28d9;
  border: 1px solid #c4a8f0;
  white-space: nowrap;
}
:root[data-theme="dark"] .personal-use { color: #d8c8fb; background: #2c1c4d; border-color: #7a5aae; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .personal-use { color: #d8c8fb; background: #2c1c4d; border-color: #7a5aae; }
}
.personal-use-note {
  background: #f0e9fc;
  border: 1px solid #c4a8f0;
  border-radius: 8px;
  padding: 10px 14px;
  color: #6d28d9;
}
:root[data-theme="dark"] .personal-use-note { color: #d8c8fb; background: #2c1c4d; border-color: #7a5aae; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .personal-use-note { color: #d8c8fb; background: #2c1c4d; border-color: #7a5aae; }
}
/* Platform: segmented control (All, then each platform) + tile/detail glyphs. */
.platform-seg {
  display: inline-flex; gap: 2px;
  background: var(--input-bg);
  border: 1px solid var(--card-edge);
  border-radius: 999px;
  padding: 4px;
  margin-bottom: 10px;
  max-width: 100%; overflow-x: auto; scrollbar-width: none;
}
.platform-seg::-webkit-scrollbar { display: none; }
.platform-seg .seg {
  border: 0; background: transparent; color: var(--ink);
  font: inherit; font-size: 0.85rem; font-weight: 600;
  padding: 7px 13px; border-radius: 999px; cursor: pointer;
  display: inline-flex; align-items: center; gap: 7px;
  justify-content: center; min-height: 44px;
}
/* Phones: the glyph stands over its name so every choice is on screen. */
@media (max-width: 640px) {
  .platform-seg { display: flex; border-radius: 22px; }
  .platform-seg .seg {
    flex: 1 0 auto; flex-direction: column; gap: 2px;
    padding: 5px 3px; font-size: 0.72rem; border-radius: 18px;
  }
}
.platform-seg .seg.on { background: var(--accent); color: var(--on-accent); }
.platform-seg .seg svg { width: 26px; height: 26px; display: block; }
.platform-tag { display: inline-flex; align-items: center; color: var(--muted); }
.platform-tag svg { width: 24px; height: 24px; display: block; }
.platform-line { color: var(--muted); font-size: 0.9rem; display: flex; align-items: center; gap: 6px; margin: 2px 0 0; }
.platform-line svg { width: 26px; height: 26px; display: block; }
.review-note {
  background: var(--accent-soft);
  border: 1px dashed var(--accent);
  border-radius: 12px;
  padding: 12px 16px;
  margin-top: 18px;
}
.review-note h2 { margin: 0 0 6px; }
.review-note p { margin: 0; }
/* "Made by us" sits inline with the subcategory pill, so every tile header
   starts at the same height. */
.made-by-us {
  display: inline-block;
  background: var(--accent); color: var(--on-accent);
  font-size: 0.68rem; font-weight: 800;
  padding: 3px 10px; border-radius: 999px;
  box-shadow: var(--shadow);
  white-space: nowrap;
}
.empty-state {
  text-align: center; font-size: 1.15rem; color: var(--muted);
  padding: 48px 16px;
}

/* ---------- detail page ---------- */
.detail { max-width: 760px; }
.back { text-decoration: none; font-weight: 600; }
.detail-card {
  background: var(--card);
  border: 1px solid var(--card-edge);
  border-radius: 20px;
  padding: 24px;
  box-shadow: var(--shadow);
  margin-top: 12px;
}
.detail-head { display: flex; gap: 18px; align-items: center; margin-bottom: 8px; }
.detail-head h1 { margin: 0 0 4px; font-size: 1.6rem; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.detail-head .cat { color: var(--muted); margin: 0; }
.detail-head .rating { margin: 4px 0 0; color: var(--muted); }
.desc { font-size: 1.02rem; }
.detail-card h2 { font-size: 1.05rem; margin: 22px 0 10px; }
.get-it { display: flex; flex-wrap: wrap; gap: 10px; }
.win-compat { color: var(--muted); margin: 4px 0 0; }
.winget-cmd, .brew-cmd { flex-basis: 100%; margin: 2px 0 0; }
.winget-cmd code, .brew-cmd code { background: #f0f0f0; padding: 2px 8px; border-radius: 6px; font-size: 0.95em; }
.store-badge.big { font-size: 0.95rem; padding: 10px 20px; }
.dl-official {
  display: inline-block;
  font-size: 0.95rem; font-weight: 700;
  padding: 10px 20px;
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  text-decoration: none;
}
.dl-official:hover { filter: brightness(0.94); }
.sibling-link { font-size: 0.85rem; color: var(--muted); margin: 4px 0 0; }
.sibling-link a { color: var(--accent); }
/* Hub pages and clusters (issue #52): plain link lists, one app per
   line, the platform and rating riding muted beside the name. */
.detail-card > h1 { font-size: 1.6rem; margin: 0 0 4px; }
.hub-count { color: var(--muted); margin: 4px 0 14px; }
.hub-list { list-style: none; margin: 0 0 18px; padding: 0; }
.hub-list li { padding: 5px 0; border-bottom: 1px solid var(--card-edge); }
.hub-list li:last-child { border-bottom: none; }
.hub-meta { color: var(--muted); font-size: 0.85em; }
.detail-head .cat a { color: var(--accent); }
.browse { margin-top: 28px; }
.browse h2 { font-size: 1.05rem; margin: 0 0 10px; }
.per-badge-note {
  background: var(--accent-soft);
  border-radius: 12px;
  padding: 10px 14px;
  font-size: 0.9rem;
}
.promise-checks { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 8px 20px; }
.promise-checks li { font-weight: 600; }
.t-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.t-pill {
  background: var(--good-soft); color: var(--good);
  font-weight: 700; font-size: 0.85rem;
  padding: 6px 12px; border-radius: 999px;
}
.feedback-note { color: var(--muted); font-size: 0.9rem; }
.feedback-row { display: flex; flex-wrap: wrap; gap: 8px; }
.feedback-row button {
  font: inherit; font-size: 0.88rem; font-weight: 600;
  padding: 9px 14px; border-radius: 999px;
  border: 1px solid var(--card-edge);
  background: var(--chip-bg); color: var(--ink);
  cursor: pointer;
}
.feedback-row button:hover { border-color: var(--accent); }

/* ---------- feedback forms ---------- */
.af-form-wrap { margin-top: 12px; }
.af-form {
  background: var(--accent-soft);
  border: 1px solid var(--card-edge);
  border-radius: var(--radius);
  padding: 14px 16px;
  display: flex; flex-direction: column; gap: 10px;
  max-width: 560px;
}
.af-form[hidden] { display: none; }
.af-form-head { margin: 0; font-size: 0.95rem; }
.af-field { display: flex; flex-direction: column; gap: 6px; font-size: 0.9rem; font-weight: 600; }
.af-field input, .af-field textarea {
  font: inherit; font-weight: 400;
  padding: 9px 12px; border-radius: 10px;
  border: 1px solid var(--card-edge);
  background: var(--input-bg); color: var(--ink);
  width: 100%;
}
.af-field textarea { resize: vertical; }
.af-trap { position: absolute; left: -9999px; width: 1px; height: 1px; overflow: hidden; }
.af-error { color: #c0392b; font-size: 0.88rem; margin: 0; }
.af-error:empty { display: none; }
.af-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.af-actions button {
  font: inherit; font-size: 0.88rem; font-weight: 700;
  padding: 9px 16px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--accent); background: var(--accent); color: var(--on-accent);
}
.af-actions button[data-af-cancel] { background: transparent; color: var(--ink); border-color: var(--card-edge); }
.af-thanks { font-weight: 600; color: var(--good); }
.feedback-off { color: var(--muted); font-style: italic; }

/* ---------- footer ---------- */
.site-footer { border-top: 1px solid var(--card-edge); background: var(--header-bg); }
.footer-inner { max-width: 1100px; margin: 0 auto; padding: 0 16px; }
.about { max-width: 640px; color: var(--muted); font-size: 0.92rem; }
.fine-print { max-width: 640px; color: var(--muted); font-size: 0.85rem; }
.footer-links { font-size: 0.92rem; }
.count-line { color: var(--muted); font-size: 0.85rem; font-style: italic; }
.geek-webring, .construction { display: none; }

/* ================================================================
   GEEK MODE — full 2000s internet skin over the same markup.
   The comedy lives in the chrome; content stays readable.
   ================================================================ */
:root[data-mode="geek"] {
  --font: "Comic Sans MS", "Comic Sans", "Chalkboard SE", "Times New Roman", serif;
  --radius: 0;
}
:root[data-mode="geek"] body {
  background-color: #00001a;
  background-image:
    radial-gradient(1.5px 1.5px at 12% 22%, #fff 50%, transparent 51%),
    radial-gradient(1px 1px at 68% 8%, #fff 50%, transparent 51%),
    radial-gradient(2px 2px at 84% 64%, #fff 50%, transparent 51%),
    radial-gradient(1px 1px at 32% 78%, #fff 50%, transparent 51%),
    radial-gradient(1.5px 1.5px at 52% 42%, #ffe97a 50%, transparent 51%),
    radial-gradient(1px 1px at 8% 58%, #fff 50%, transparent 51%),
    radial-gradient(1.5px 1.5px at 92% 30%, #fff 50%, transparent 51%),
    radial-gradient(1px 1px at 44% 92%, #fff 50%, transparent 51%);
  color: #e8e8ff;
  --bg: #00001a;
  --ink: #f2f2ff;
  --muted: #b9b9e6;
  --card: #101038;
  --card-edge: #3a3a8c;
  --accent: #7df9ff;
  --accent-soft: #1c1c5e;
  --good: #39ff6a;
  --good-soft: #0d3a1c;
  --header-bg: #0a0a2e;
  --chip-bg: #1c1c5e;
  --chip-on: #7df9ff;
  --input-bg: #0a0a2e;
  --shadow: none;
  --on-accent: #00001a;
}
:root[data-mode="geek"] .site-header { border-bottom: 3px ridge #7df9ff; }
:root[data-mode="geek"] .brand-text strong { font-family: "Times New Roman", serif; color: #ffe97a; }
:root[data-mode="geek"] .tagline { overflow: hidden; white-space: nowrap; }
:root[data-mode="geek"] .marquee-text {
  display: inline-block;
  padding-left: 100%;
  animation: geek-marquee 14s linear infinite;
  color: #7df9ff;
}
@keyframes geek-marquee { to { transform: translateX(-100%); } }
:root[data-mode="geek"] .hero h1 { font-family: "Times New Roman", serif; color: #ffe97a; }
:root[data-mode="geek"] .promise-strip { border: 3px outset #39ff6a; }
:root[data-mode="geek"] .tile {
  border: 3px outset #5a5ac8;
  background: var(--card);
  box-shadow: 4px 4px 0 #000;
}
:root[data-mode="geek"] .tile:hover { transform: none; border-style: inset; }
:root[data-mode="geek"] .icon-wrap { border-radius: 0; }
:root[data-mode="geek"] .detail-card { border: 3px ridge #7df9ff; }
:root[data-mode="geek"] .chip, :root[data-mode="geek"] .pill,
:root[data-mode="geek"] #search, :root[data-mode="geek"] .sort-row select {
  border-radius: 0;
  border: 2px outset #5a5ac8;
}
:root[data-mode="geek"] .chip.on, :root[data-mode="geek"] .pill.on { border-style: inset; }
:root[data-mode="geek"] .tile .subpill { border-radius: 0; }
:root[data-mode="geek"] #category-chips {
  background: none; border: none; border-radius: 0; padding: 0 0 4px; gap: 8px; width: auto;
}
:root[data-mode="geek"] #category-chips .chip { border: 2px outset #5a5ac8; border-radius: 0; background: var(--chip-bg); }
:root[data-mode="geek"] #category-chips .chip.on { border-style: inset; background: var(--accent); color: var(--on-accent); }
:root[data-mode="geek"] #subcategory-chips {
  background: none; border: none; border-radius: 0; padding: 0 0 4px; gap: 8px; width: auto;
}
:root[data-mode="geek"] #subcategory-chips .chip { border: 2px outset #5a5ac8; border-radius: 0; background: var(--chip-bg); }
:root[data-mode="geek"] #subcategory-chips .chip.on { border-style: inset; background: var(--accent); color: var(--on-accent); }
/* Geek collapsed state needs the padding zeroed too (specificity). */
:root[data-mode="geek"] .sub-collapse:not(.open) > #subcategory-chips { padding-top: 0; padding-bottom: 0; }
:root[data-mode="geek"] .store-badge { border-radius: 0; border: 2px outset #5a5ac8; }
:root[data-mode="geek"] .needs-review { border-radius: 0; }
:root[data-mode="geek"] .made-by-us { border-radius: 0; }
:root[data-mode="geek"] .site-footer { border-top: 3px ridge #7df9ff; }
:root[data-mode="geek"] .geek-webring { display: block; text-align: center; color: var(--muted); }
:root[data-mode="geek"] .geek-webring button {
  font: inherit; color: var(--accent); background: none; border: none;
  text-decoration: underline; cursor: pointer; padding: 0;
}
:root[data-mode="geek"] .construction { display: block; text-align: center; margin: 14px 0 4px; }
:root[data-mode="geek"] .construction span {
  font-weight: 800; letter-spacing: 2px; color: #000;
  background: repeating-linear-gradient(45deg, #ffe97a 0 14px, #111 14px 28px);
  padding: 6px 18px;
  -webkit-text-stroke: 0;
}
:root[data-mode="geek"] .feedback-row button { border-radius: 0; border: 2px outset #5a5ac8; }
:root[data-mode="geek"] .af-form { border-radius: 0; border: 2px outset #5a5ac8; }
:root[data-mode="geek"] .af-field input, :root[data-mode="geek"] .af-field textarea { border-radius: 0; }
:root[data-mode="geek"] .af-actions button { border-radius: 0; }
:root[data-mode="geek"] .chip.on, :root[data-mode="geek"] .pill.on {
  background: var(--chip-on); color: #00001a; border: 2px inset #5a5ac8;
}
:root[data-mode="geek"] .qr-appicon-glyph { border-radius: 0; }
:root[data-mode="geek"] .qr-appicon:hover { background: var(--accent-soft); }
:root[data-mode="geek"] .switcher { border-radius: 0; }
:root[data-mode="geek"] .switcher button.on { background: #ffe97a; color: #000; }

/* ============ Geek light theme: classic daytime 2000s web ============
   NOTE: the geek skin declares its palette variables on `body`, so the
   light overrides must live on `body` too — :root-level vars lose to the
   nearer body scope for every card and field. */
:root[data-mode="geek"][data-theme="light"] body {
  background-color: #c9c9e8;
  background-image: none;
  color: #1a1a4d;
  --bg: #c9c9e8;
  --ink: #1a1a4d;
  --muted: #4d4d8c;
  --card: #f2f2fb;
  --card-edge: #8c8cc9;
  --accent: #0000cc;
  --accent-soft: #dadaf5;
  --good: #0a7a2e;
  --good-soft: #d9f0de;
  --header-bg: #b3b3da;
  --chip-bg: #e0e0f4;
  --chip-on: #0000cc;
  --input-bg: #ffffff;
  --shadow: none;
  --on-accent: #ffffff;
}
:root[data-mode="geek"][data-theme="light"] .brand-text strong,
:root[data-mode="geek"][data-theme="light"] .hero h1 { color: #5a4a00; }
:root[data-mode="geek"][data-theme="light"] .marquee-text { color: #0000cc; }
:root[data-mode="geek"][data-theme="light"] .chip.on,
:root[data-mode="geek"][data-theme="light"] .pill.on { color: #ffffff; }
/* theme=default follows the system in geek mode too */
@media (prefers-color-scheme: light) {
  :root[data-mode="geek"]:not([data-theme="dark"]) body {
    background-color: #c9c9e8;
    background-image: none;
    color: #1a1a4d;
    --bg: #c9c9e8;
    --ink: #1a1a4d;
    --muted: #4d4d8c;
    --card: #f2f2fb;
    --card-edge: #8c8cc9;
    --accent: #0000cc;
    --accent-soft: #dadaf5;
    --good: #0a7a2e;
    --good-soft: #d9f0de;
    --header-bg: #b3b3da;
    --chip-bg: #e0e0f4;
    --chip-on: #0000cc;
    --input-bg: #ffffff;
    --shadow: none;
    --on-accent: #ffffff;
  }
  :root[data-mode="geek"]:not([data-theme="dark"]) .brand-text strong,
  :root[data-mode="geek"]:not([data-theme="dark"]) .hero h1 { color: #5a4a00; }
  :root[data-mode="geek"]:not([data-theme="dark"]) .marquee-text { color: #0000cc; }
  :root[data-mode="geek"]:not([data-theme="dark"]) .chip.on,
  :root[data-mode="geek"]:not([data-theme="dark"]) .pill.on { color: #ffffff; }
}

/* ---------- desktop refinements ---------- */
@media (min-width: 641px) {
  /* Playful desktop: the tagline repeats the hero heading, so it goes. Geek keeps it — classic. */
  :root[data-mode="playful"] .hero .tagline { display: none; }
}

@media (max-width: 640px) {
  /* One header row on phones: brand + both toggles side by side, compact.
     Verified at 390/360/320px viewports: no horizontal overflow, no wrap,
     header held at the Standards' 56px (#61). The brand name folds to
     two lines to make room. Horizontal scroll is never acceptable. */
  .header-inner { gap: 8px; flex-wrap: nowrap; }
  .switchers { flex-direction: row; align-items: center; gap: 6px; margin-left: auto; }
  .switcher button { padding: 6px 8px; font-size: 0.72rem; }
  .switcher.theme-switcher button { padding: 5px 7px; }
  .qr-appicon { display: none; } /* the QR Cards icon lives in the desktop header only */
  .brand { gap: 8px; }
  .brand-text em { display: none; } /* tagline hides on phones to save vertical room */
  .brand-text strong { font-size: 1rem; }
  .brand img { width: 36px; height: 36px; }
  .brand-text strong { line-height: 1.1; }
  .header-help { width: 28px; height: 28px; }
  .grid { grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; }
  .detail-card { padding: 18px; }
}

@media (max-width: 360px) {
  /* The narrowest phones: the brand, both toggles and Help still
     share one row inside the 56px band (#61). */
  .header-inner { padding: 0 8px; gap: 4px; }
  .switchers { gap: 4px; }
  .switcher button { padding: 5px 5px; }
  .switcher.theme-switcher button { padding: 4px 4px; }
  .header-help { width: 26px; height: 26px; }
  .switcher.theme-switcher button svg { width: 18px; height: 18px; }
  .brand { gap: 6px; }
  .brand img { width: 32px; height: 32px; }
}
"""

JS_CONTENT = r"""
/* Actually Free — directory client logic. Vanilla JS, no dependencies. */
(function () {
  "use strict";
  /* ---------- mode + theme (persisted, orthogonal) ------------------------- */
  var root = document.documentElement;
  var MASCOTS = { playful: "/assets/mascot-friendly.webp", geek: "/assets/mascot-geek.webp" };
  function applyMode(mode) {
    root.setAttribute("data-mode", mode);
    try { localStorage.setItem("af-mode", mode); } catch (e) {}
    document.querySelectorAll('[data-mode]').forEach(function (b) {
      if (b.tagName === "BUTTON") b.classList.toggle("on", b.getAttribute("data-mode") === mode);
    });
    var m = document.getElementById("mascot");
    if (m && MASCOTS[mode]) m.src = MASCOTS[mode];
    var empty = document.getElementById("empty-state");
    if (empty && !empty.hidden && state && state.query) renderEmpty();
  }
  function applyTheme(theme) {
    root.setAttribute("data-theme", theme);
    try { localStorage.setItem("af-theme", theme); } catch (e) {}
    document.querySelectorAll('[data-theme]').forEach(function (b) {
      if (b.tagName === "BUTTON") b.classList.toggle("on", b.getAttribute("data-theme") === theme);
    });
  }
  var savedMode = "playful", savedTheme = "default";
  try {
    savedMode = localStorage.getItem("af-mode") || "playful";
    savedTheme = localStorage.getItem("af-theme") || "default";
  } catch (e) {}
  applyMode(savedMode);
  applyTheme(savedTheme);
  document.querySelectorAll('button[data-mode]').forEach(function (b) {
    b.addEventListener("click", function () { applyMode(b.getAttribute("data-mode")); });
  });
  document.querySelectorAll('button[data-theme]').forEach(function (b) {
    b.addEventListener("click", function () { applyTheme(b.getAttribute("data-theme")); });
  });

  /* ---------- feedback ------------------------------------------------
     The browser POSTs JSON to the shared msg service — no per-build secret,
     no third party. Anti-spam, all client-side: honeypot trap, 3-second open
     rule, 3-per-10-minutes / 10-per-day limits, length caps. The service
     re-checks server-side. */
  (function () {
    "use strict";
    var API = "https://feedback.certifiable.media/api/submit", STORE = "af.sends";
    var MIN_OPEN_MS = 3000, BURST = 3, BURST_MS = 600000,
        DAY = 10, DAY_MS = 86400000;
    var memory = [];
    // Plain text only: strip control characters, cut at max characters.
    function clean(s, max, multi) {
      s = String(s || "").replace(/\r\n?/g, "\n");
      s = multi ? s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, "")
                : s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ");
      return Array.from(s.trim()).slice(0, max).join("");
    }
    function sends() {
      try {
        var v = JSON.parse(localStorage.getItem(STORE) || "[]");
        if (Array.isArray(v)) memory = v.filter(isFinite);
      } catch (e) { /* storage blocked */ }
      return memory;
    }
    function record(now) {
      memory = sends().filter(function (t) { return now - t < DAY_MS; });
      memory.push(now);
      try { localStorage.setItem(STORE, JSON.stringify(memory)); } catch (e) {}
    }
    function limited(now) {
      var l = sends();
      if (l.filter(function (t) { return now - t < DAY_MS; }).length >= DAY)
        return "You've reached today's limit for sending reports from this browser. Try again tomorrow.";
      if (l.filter(function (t) { return now - t < BURST_MS; }).length >= BURST)
        return "You've sent a few reports just now. Wait a few minutes and try again.";
      return "";
    }
    function val(form, name, max, multi) {
      var f = form.elements[name];
      return f ? clean(f.value, max, multi) : "";
    }
    function build(form) {
      // Payload for the msg service: {service, type, fields, website, openedAt}.
      var kind = form.getAttribute("data-af-form");
      var fields = { sent: new Date().toISOString().replace(/\.\d+Z$/, "Z") };
      var type;
      if (kind === "suggest") {
        type = "suggestion";
        fields.app = val(form, "app_name", 200);
        fields.link = val(form, "app_link", 300) || "(not given)";
        fields.why = val(form, "note", 1000, true) || "(none)";
        fields.page = val(form, "page_url", 300);
      } else {
        var reason = val(form, "reason", 40);
        type = reason === "broke-promise" ? "broke-promise"
             : reason === "correction" ? "correction" : "doesnt-work";
        fields.app = val(form, "app_name", 200);
        fields.page = val(form, "page_url", 300);
        fields.note = val(form, "note", 1000, true) || "(none)";
      }
      return {
        service: "actually-free",
        type: type,
        fields: fields,
        website: form.elements.website ? form.elements.website.value : "",
        openedAt: 0 // set by the submit handler from the form's open time
      };
    }
    function bind(form) {
      var wrap = form.parentNode,
          done = wrap.querySelector("[data-af-done]"),
          err = form.querySelector("[data-error]"),
          btn = form.querySelector("button[type=submit]"),
          opened = Date.now();
      function finish() {
        form.reset(); form.hidden = true;
        if (done) {
          done.hidden = false;
          var t = done.querySelector(".af-thanks");
          if (t) t.focus();
        }
      }
      form.addEventListener("af-open", function () {
        form.reset();
        if (done) done.hidden = true;
        err.textContent = "";
        opened = Date.now();
        form.hidden = false;
      });
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        err.textContent = "";
        var kind = form.getAttribute("data-af-form");
        if (kind === "suggest" && !val(form, "app_name", 200)) {
          err.textContent = "Give the app a name so we know what to look at.";
          return;
        }
        if (kind === "report" && !val(form, "note", 1000, true)) {
          err.textContent = "Write a short note so we know what to check.";
          return;
        }
        if (form.elements.website && form.elements.website.value) { finish(); return; }  // a bot: fake success, send nothing
        var now = Date.now();
        if (now - opened < MIN_OPEN_MS) {
          err.textContent = "Take a moment to check your note, then press Send again.";
          return;
        }
        var limit = limited(now);
        if (limit) { err.textContent = limit; return; }
        var payload = build(form);
        payload.openedAt = opened;
        btn.disabled = true;
        record(now);
        fetch(API, {
          method: "POST", body: JSON.stringify(payload),
          headers: { "content-type": "application/json" }
        })
          .then(function (r) {
            if (!r.ok) throw new Error("status " + r.status);
            finish();
          })
          .catch(function () {
            err.textContent = "That didn't go through. Try again in a minute.";
          })
          .then(function () { btn.disabled = false; });
      });
      var cancels = form.querySelectorAll("[data-af-cancel]");
      for (var i = 0; i < cancels.length; i++) {
        cancels[i].addEventListener("click", function () {
          form.reset(); form.hidden = true;
        });
      }
    }
    var forms = document.querySelectorAll("form[data-af-form]");
    for (var n = 0; n < forms.length; n++) bind(forms[n]);

    /* report buttons on detail pages: pick the reason, reveal the form */
    var rbtns = document.querySelectorAll("[data-feedback]");
    for (var b = 0; b < rbtns.length; b++) {
      rbtns[b].addEventListener("click", function () {
        var scope = this.closest("main") || document;
        var form = scope.querySelector("form[data-af-form=report]");
        if (!form) return;
        form.dispatchEvent(new CustomEvent("af-open"));  // resets + reveals; set reason after
        form.elements.reason.value = this.getAttribute("data-feedback");
        var lbl = form.querySelector("[data-reason-label]");
        if (lbl) lbl.textContent = this.getAttribute("data-label");
        if (form.elements.note) form.elements.note.focus();
      });
    }

  })();

  /* ---------- random app (geek webring) -------------------------------------- */
  var randomBtn = document.getElementById("random-app");
  if (randomBtn) {
    /* Random always lands on an app detail page — never the directory. On
       detail pages the app list isn't loaded yet, so fetch it on demand. */
    randomBtn.addEventListener("click", function () {
      function go(apps) {
        if (!apps || !apps.length) return;
        var a = apps[Math.floor(Math.random() * apps.length)];
        location.href = "/app/" + a.slug + ".html";
      }
      if (state && state.apps.length) { go(state.apps); }
      else {
        fetch("/data/apps.json").then(function (r) { return r.json(); })
          .then(go).catch(function () {});
      }
    });
  }

  /* ---------- directory grid ------------------------------------------------- */
  var grid = document.getElementById("grid");
  if (!grid) return; // not the directory page

  var state = { apps: [], query: "", cat: "", subcat: "", platform: "", platformChosen: false, attrs: {}, stores: {}, sort: "name" };
__PLATFORM_SVGS__
__PLATFORM_NAMES__
  var ACCENTS = { "Utilities": 210, "Media": 280, "Games": 0, "Communications": 160, "Lifestyle": 120, "System": 30, "Productivity": 60 };

  function norm(s) {
    return (s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  }
  function tokens(s) { return norm(s).split(" ").filter(Boolean); }
  function levenshtein(a, b) {
    if (a === b) return 0;
    var m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    var d = [], i, j;
    for (i = 0; i <= m; i++) d[i] = [i];
    for (j = 0; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1,
                         d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    return d[m][n];
  }
  function isSubsequence(q, target) {
    var i = 0;
    for (var k = 0; k < target.length && i < q.length; k++)
      if (target[k] === q[i]) i++;
    return i === q.length;
  }
  /* A web listing's tags; `models` caps how many model names show. */
  function webTags(app, models) {
    return (app.vibe ? ["vibe"] : [])
      .concat((app.needs || []).map(function (n) { return "needs " + n; }))
      .concat((app.models || []).slice(0, models));
  }
  /* "opus 5.6" is one name, not three short words: a query of several
     words that is exactly a listed model lists the apps tagged with it. */
  function isModel(q) {
    return tokens(q).length > 1 && state.apps.some(function (a) {
      return (a.models || []).some(function (m) { return norm(m) === q; });
    });
  }
  /* Search relevance tiers. Returns -1 for no match, else a rank:
       0 = query appears in the app name,
       1 = query appears in the description / category / subcategory / tags,
       2 = typo-tolerant match against the app NAME only.
     Typo tolerance kicks in at 5 characters. It is deliberately name-only:
     fuzzy-matching description words let 5-letter "easer" match "easier" in
     56 descriptions. Short queries match literal tokens only, so 2-letter
     "qr" cannot subsequence-match "Al-Quran". */
  function matchRank(app, q) {
    if (!q) return 0;
    var qtokens = tokens(q);
    var nameNorm = norm(app.name);
    if (isModel(q)) {
      if ((" " + nameNorm + " ").indexOf(" " + q + " ") !== -1) return 0;
      return (app.models || []).some(function (m) { return norm(m) === q; }) ? 1 : -1;
    }
    var longEnough = qtokens.some(function (qt) { return qt.length >= 5; });
    if (!longEnough) {
      var hayTokens = tokens([app.name, app.description, app.category,
                              app.subcategory, (app.tags || []).join(" ")].join(" "));
      return qtokens.some(function (qt) { return hayTokens.indexOf(qt) !== -1; }) ? 1 : -1;
    }
    if (nameNorm.indexOf(q) !== -1) return 0;
    var hay = norm([app.description, app.category, app.subcategory,
                    (app.tags || []).join(" ")].join(" "));
    if (hay.indexOf(q) !== -1) return 1;
    var nameTokens = tokens(app.name);
    if (isSubsequence(q.replace(/\s+/g, ""), nameNorm.replace(/\s+/g, ""))) return 2;
    var fuzzy = qtokens.some(function (qt) {
      if (qt.length < 5) return false;
      var maxd = qt.length >= 8 ? 2 : 1;
      return nameTokens.some(function (nt) { return levenshtein(qt, nt) <= maxd; });
    });
    return fuzzy ? 2 : -1;
  }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function storeBadges(app) {
    var out = [];
    var defs = [["fdroid", "F-Droid", app.stores.fdroid ? "https://f-droid.org/en/packages/" + app.package + "/" : null],
                ["izzy", "IzzyOnDroid", app.stores.izzy],
                ["openapk", "OpenAPK", app.stores.openapk],
                ["play", "Play", app.stores.play],
                ["appstore", "App Store", app.stores.appstore],
                ["github", "GitHub", app.stores.github]];
    defs.forEach(function (d) {
      if (d[2]) out.push('<span class="store-badge">' + d[1] + "</span>");
    });
    return out.join("");
  }
  /* Word-boundary wrap opportunities for tile titles: <wbr> at camelCase /
     PascalCase / acronym seams ("AntennaPod" -> "Antenna|<wbr>Pod"), plus
     explicit seams for clean compounds ("Minesweeper" -> "Mine|<wbr>sweeper").
     Applied after HTML-escaping (escaping never touches ASCII letters, so
     positions are stable). Only seams that read cleanly — no mid-syllable
     chops ("Authen|<wbr>ticator" looked broken, so those are gone). */
  var WBR_WORDS = {
    "minesweeper": "Mine<wbr>sweeper",
    "lawnchair": "Lawn<wbr>chair",
    "nextcloud": "Next<wbr>cloud",
    "personaldnsfilter": "personal<wbr>DNS<wbr>filter",
    "audiobook": "Audio<wbr>book",
    "syncthing": "Sync<wbr>thing"
  };
  function wbrify(rawName) {
    /* Per word: explicit seams win, else camelCase/PascalCase/acronym seams.
       Escaping per word keeps positions stable (escHtml never touches the
       ASCII letters the patterns match). */
    return rawName.split(/([\s\-]+)/).map(function (word) {
      if (!/\S/.test(word)) return word;
      var low = word.toLowerCase();
      if (WBR_WORDS[low]) return WBR_WORDS[low];
      return escHtml(word).replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g, "<wbr>");
    }).join("");
  }

  function tile(app) {
    var accent = ACCENTS[app.category] != null ? ACCENTS[app.category] : 210;
    var letter = escHtml(app.name.charAt(0).toUpperCase());
    var iconHtml;
    if (app.icon_svg) {
      iconHtml = '<span class="icon-wrap">' + app.icon_svg + "</span>";
    } else if (app.icon) {
      iconHtml = '<span class="icon-wrap">' +
        '<img src="/' + escHtml(app.icon) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\'">' +
        '<span class="letter-tile" style="display:none">' + letter + "</span></span>";
    } else {
      iconHtml = '<span class="icon-wrap">' +
        '<span class="letter-tile" style="display:flex">' + letter + "</span></span>";
    }
    var rating = app.rating ? '<p class="rating">\u2605 ' + escHtml(app.rating) + "</p>" : "";
    var ribbon = app.made_by_us ? '<span class="made-by-us">Made by us</span>' : "";
    var needsBadge = app.needs_review ? '<span class="needs-review">needs 👀</span>' : "";
    var accountBadge = app.needs_account ? '<span class="needs-account">needs account</span>' : "";
    var personalBadge = app.personal_use ? '<span class="personal-use">personal use</span>' : "";
    var platKey = app.platform || "android";
    var platName = PLATFORM_NAMES[platKey] || "Android";
    var platTag = '<span class="platform-tag" title="' + platName + '" aria-label="' + platName + ' app">' +
      (PLATFORM_SVGS[platKey] || PLATFORM_SVGS.android) + "</span>";
    var trustLine = app.free_enough
      ? '<span class="free-enough">Free Enough</span>'
      : '<span class="verified">\u2713 Verified actually-free</span>';
    return '<a class="tile" style="--accent-h:' + accent + '" href="/app/' + escHtml(app.slug) +
      '.html" data-slug="' + escHtml(app.slug) + '">' +
      '<span class="tile-top">' + iconHtml +
      "<span><h3>" + wbrify(app.name) + "</h3></span></span>" +
      '<span class="tile-pills"><span class="subpill">' + escHtml(app.subcategory || app.category) + "</span>" + platTag + ribbon + "</span>" +
      rating +
      (app.description ? '<p class="desc">' + escHtml(app.description) + "</p>" : "") +
      '<span class="badges">' + storeBadges(app) + webTags(app, 2).map(function (t) {
        return '<span class="web-tag">' + escHtml(t) + "</span>";
      }).join("") + needsBadge + accountBadge + personalBadge + "</span>" +
      trustLine + '</a>';
  }

  function filtered() {
    var q = norm(state.query);
    var hits = [];
    state.apps.forEach(function (app) {
      if (state.cat && app.category !== state.cat) return;
      if (state.subcat && app.subcategory !== state.subcat) return;
      if (state.platform && (app.platform || "android") !== state.platform) return;
      for (var k in state.attrs) {
        if (!(k in ATTR_KEYS)) continue; /* unknown key: ignore, never empty the grid */
        if (!attrMatches(app, k)) return;
      }
      for (var s in state.stores) {
        if (!(s in STORE_KEYS)) continue;
        if (!(app.stores && app.stores[s])) return;
      }
      var r = matchRank(app, q);
      if (r >= 0) hits.push({ rank: r, app: app });
    });
    /* With a query, relevance outranks the chosen sort: exact name hits
       first, then description hits, then typo-tolerant name matches. */
    hits.sort(function (x, y) {
      if (x.rank !== y.rank) return x.rank - y.rank;
      if (state.sort === "rating") return (y.app.rating || -1) - (x.app.rating || -1);
      return x.app.name.toLowerCase().localeCompare(y.app.name.toLowerCase());
    });
    var list = hits.map(function (h) { return h.app; });
    return { list: list, q: q };
  }

  function renderEmpty() {
    var empty = document.getElementById("empty-state");
    var mode = root.getAttribute("data-mode");
    empty.textContent = mode === "geek"
      ? "Well, actually\u2026 your query returned 0 rows. Have you tried turning it off and on again?"
      : "Well, actually\u2026 we don't list anything matching that.";
  }

  function render() {
    var r = filtered();
    var total = state.apps.length;
    grid.innerHTML = r.list.map(tile).join("");
    renderHero();
    var empty = document.getElementById("empty-state");
    var count = document.getElementById("result-count");
    if (!r.list.length) {
      empty.hidden = false;
      renderEmpty();
      count.textContent = "0 of " + total;
    } else {
      empty.hidden = true;
      var filtering = r.q || state.cat || state.subcat || state.platform || Object.keys(state.attrs).length ||
                      Object.keys(state.stores).length;
      count.textContent = filtering
        ? r.list.length + " of " + total + " actually-free apps"
        : total + " actually-free apps";
    }
    saveFilters();
  }

  /* Filter state survives tile -> detail -> back navigation. sessionStorage
     is per-tab, so a fresh tab starts unfiltered and closing the tab clears
     it — no stale filters haunting the next visit. */
  var FILTER_STORE = "af-filters";
  function saveFilters() {
    try {
      sessionStorage.setItem(FILTER_STORE, JSON.stringify({
        query: state.query, cat: state.cat, subcat: state.subcat,
        platform: state.platform, platformChosen: state.platformChosen,
        attrs: state.attrs, stores: state.stores, sort: state.sort
      }));
    } catch (e) {}
  }
  function restoreFilters() {
    var f = null;
    try { f = JSON.parse(sessionStorage.getItem(FILTER_STORE) || "null"); }
    catch (e) {}
    if (!f || typeof f !== "object") return false;
    if (typeof f.query === "string") state.query = f.query;
    if (typeof f.cat === "string") state.cat = f.cat;
    if (typeof f.subcat === "string") state.subcat = f.subcat;
    if (typeof f.platform === "string") state.platform = f.platform;
    if (typeof f.platformChosen === "boolean") state.platformChosen = f.platformChosen;
    if (f.attrs && typeof f.attrs === "object") state.attrs = f.attrs;
    if (f.stores && typeof f.stores === "object") state.stores = f.stores;
    if (typeof f.sort === "string") state.sort = f.sort;
    return true;
  }
  /* Arrival auto-detect (decided 2026-10-16): the platform the visitor
     is browsing on, or "" when it cannot be told. iPads in desktop mode
     send a Macintosh UA, so touch points break the tie toward iOS.
     Android is tested before Linux (its UA carries both) and iPhone
     before Mac (its UA says "like Mac OS X"). */
  function detectPlatform() {
    var ua = navigator.userAgent || "";
    if (/Android/i.test(ua)) return "android";
    if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
    if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return "ios";
    if (/Windows/i.test(ua)) return "windows";
    if (/Macintosh|Mac OS X/i.test(ua)) return "macos";
    return "";
  }
  /* After the controls are built, mark them to match restored state. */
  function syncControls() {
    searchInput.value = state.query || "";
    document.querySelectorAll("#platform-seg .seg").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-platform") === state.platform);
    });
    document.querySelectorAll("#category-chips .chip").forEach(function (c) {
      c.classList.toggle("on", c.getAttribute("data-cat") === state.cat);
    });
    document.querySelectorAll("#attr-pills .pill").forEach(function (p) {
      p.classList.toggle("on", !!state.attrs[p.getAttribute("data-attr")]);
    });
    document.querySelectorAll("#store-pills .pill").forEach(function (p) {
      p.classList.toggle("on", !!state.stores[p.getAttribute("data-store")]);
    });
    var sort = document.getElementById("sort");
    if (sort && state.sort) sort.value = state.sort;
  }

  /* controls */
  var searchInput = document.getElementById("search");
  var searchTimer = null;
  searchInput.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      state.query = searchInput.value;
      var r = filtered();
      render();
    }, 220);
  });
  /* Subcategory drill-down: a second chip row appears once a top-level
     category is selected. The row is derived from the same apps.json payload
     as the tiles, so the chips can never disagree with the data — no empty
     subcategories after a taxonomy change, even with a stale page. */
  var subRow = document.getElementById("subcategory-chips");
  var subCollapse = document.getElementById("sub-collapse");
  var lastSubCat = null;   // category the subcategory row was last rendered for
  var subAnimToken = 0;    // cancels stale roll/slide animations
  function subChipsHtml(subs) {
    return subs.map(function (s) {
      return '<button class="chip' + (state.subcat === s ? " on" : "") +
             '" data-subcat="' + escHtml(s) + '">' + escHtml(s) + "</button>";
    }).join("");
  }
  function bindSubChips() {
    subRow.querySelectorAll(".chip").forEach(function (c) {
      c.addEventListener("click", function () {
        var s = c.getAttribute("data-subcat");
        state.subcat = (state.subcat === s) ? "" : s;
        renderSubcats();
        render();
      });
    });
  }
  function renderSubcats() {
    var subs = (state.subcats && state.cat && state.subcats[state.cat]) || [];
    /* The subcategory row inherits the active category's hue. */
    subRow.style.setProperty("--accent-h",
      (state.cat && ACCENTS[state.cat] != null) ? ACCENTS[state.cat] : 210);
    var token = ++subAnimToken;

    if (!subs.length) {
      /* Roll back up behind the category bar, then clear. */
      if (subCollapse.classList.contains("open")) {
        subCollapse.classList.remove("open");
        setTimeout(function(){
          if (token !== subAnimToken) return;
          subRow.innerHTML = "";
          lastSubCat = null;
        }, 340);
      } else {
        subRow.innerHTML = "";
        lastSubCat = null;
      }
      return;
    }

    if (!subCollapse.classList.contains("open")) {
      /* First show: render, then roll down from behind the category bar.
         The grid 0fr->1fr transition targets the intrinsic height — no
         measurement needed. */
      subRow.innerHTML = subChipsHtml(subs);
      bindSubChips();
      lastSubCat = state.cat;
      void subCollapse.offsetHeight; /* reflow so the transition runs */
      subCollapse.classList.add("open");
      return;
    }

    if (lastSubCat === state.cat) {
      /* Same category (a subcategory was toggled): refresh .on states only.
         No height fiddling — the grid tracks the intrinsic height. */
      subRow.querySelectorAll(".chip").forEach(function (c) {
        c.classList.toggle("on", c.getAttribute("data-subcat") === state.subcat);
      });
      return;
    }

    /* Category switch: old names scroll away left, new names slide in right. */
    lastSubCat = state.cat;
    subRow.querySelectorAll(".chip").forEach(function (c) { c.classList.add("chip-out"); });
    setTimeout(function(){
      if (token !== subAnimToken) return;
      subRow.innerHTML = subChipsHtml(subs);
      bindSubChips();
      var newChips = subRow.querySelectorAll(".chip");
      newChips.forEach(function (c) { c.classList.add("chip-in"); });
      void subRow.offsetHeight; /* reflow so the enter transition runs */
      newChips.forEach(function (c) { c.classList.remove("chip-in"); });
    }, 170);
  }
  /* Keep the open row snug across viewport changes (grid handles it, but a
     reflow nudge is cheap insurance). */
  window.addEventListener("resize", function(){
    if (subCollapse.classList.contains("open")) { void subCollapse.offsetHeight; }
  });
  /* Filter controls render from the fetched payload (single source of truth):
     category chips, attr pills, and store pills are built after apps.json
     loads, so a stale page can never show a filter that matches nothing.
     FILTER_DEFS (labels + ordering) is emitted by generate.py; whether a
     control appears is decided by the data. */
  var DEFS = window.FILTER_DEFS || { stores: [], attrs: [] };
  var STORE_KEYS = {}, ATTR_KEYS = {};
  DEFS.stores.forEach(function (d) { STORE_KEYS[d[0]] = d[1]; });
  DEFS.attrs.forEach(function (d) { ATTR_KEYS[d[0]] = d[1]; });

  function attrMatches(app, k) {
    if (k === "made_by_us") return !!app.made_by_us;
    if (k === "reviewed") return !app.needs_review;
    if (k === "free_enough") return !!app.free_enough;
    if (k === "personal_use") return !!app.personal_use;
    if (k === "vibe") return !!app.vibe;
    if (k === "needs_hardware") return !!(app.needs && app.needs.length);
    return !!(app.attrs && app.attrs[k]);
  }

  function selectCat(btn) {
    document.querySelectorAll("#category-chips .chip").forEach(function (x) { x.classList.remove("on"); });
    btn.classList.add("on");
    state.cat = btn.getAttribute("data-cat");
    state.subcat = "";
    renderSubcats();
    render();
  }

  function togglePill(p, store, kind) {
    var k = p.getAttribute(kind === "store" ? "data-store" : "data-attr");
    if (store[k]) delete store[k]; else store[k] = true;
    p.classList.toggle("on", !!store[k]);
    render();
  }

  function renderPills(rowId, defs, attrName, present, store, kind) {
    var row = document.getElementById(rowId);
    if (!row) return;
    row.innerHTML = "";
    var any = false;
    defs.forEach(function (d) {
      if (!present(d[0])) return; /* no matching apps: the pill stays out */
      any = true;
      var b = document.createElement("button");
      b.className = "pill";
      b.setAttribute(attrName, d[0]);
      b.textContent = d[1];
      b.addEventListener("click", function () { togglePill(b, store, kind); });
      row.appendChild(b);
    });
    if (!any) row.style.display = "none";
  }

  function renderCategories() {
    var seen = {};
    state.apps.forEach(function (a) { seen[a.category] = true; });
    var cats = Object.keys(seen).sort(function (x, y) {
      return x.toLowerCase().localeCompare(y.toLowerCase());
    });
    var row = document.getElementById("category-chips");
    row.querySelectorAll('.chip[data-cat]:not([data-cat=""])').forEach(function (x) { x.remove(); });
    cats.forEach(function (name) {
      var b = document.createElement("button");
      b.className = "chip";
      b.setAttribute("data-cat", name);
      b.style.setProperty("--accent-h", ACCENTS[name] != null ? ACCENTS[name] : 210);
      b.textContent = name;
      b.addEventListener("click", function () { selectCat(b); });
      row.appendChild(b);
    });
  }

  function renderFilters() {
    renderCategories();
    renderPills("attr-pills", DEFS.attrs, "data-attr", function (k) {
      return state.apps.some(function (a) { return attrMatches(a, k); });
    }, state.attrs, "attr");
    renderPills("store-pills", DEFS.stores, "data-store", function (k) {
      return state.apps.some(function (a) { return a.stores && a.stores[k]; });
    }, state.stores, "store");
  }

  /* The static "All" category button lives in the shell; the rest render. */
  var allCat = document.querySelector('#category-chips [data-cat=""]');
  if (allCat) allCat.addEventListener("click", function () { selectCat(allCat); });
  /* Platform: exclusive All/Android/Windows segmented control. */
  document.querySelectorAll("#platform-seg .seg").forEach(function (b) {
    b.addEventListener("click", function () {
      document.querySelectorAll("#platform-seg .seg").forEach(function (x) { x.classList.remove("on"); });
      b.classList.add("on");
      state.platform = b.getAttribute("data-platform");
      state.platformChosen = true;
      render();
    });
  });
  /* Headline follows the platform filter once the corpus spans more
     than one platform; with a single-platform corpus it stays static. */
  function renderHero() {
    var h = document.getElementById("hero-title");
    if (!h) return;
    var platforms = {};
    state.apps.forEach(function (a) { platforms[a.platform] = true; });
    if (Object.keys(platforms).length < 2) return;
    h.textContent = state.platform === "android" ? "Actually free Android apps."
      : state.platform === "windows" ? "Actually free Windows apps."
      : state.platform === "macos" ? "Actually free Mac apps."
      : state.platform === "ios" ? "Actually free iOS apps."
      : state.platform === "web" ? "Actually free web apps."
      : "Actually free apps.";
  }
  document.getElementById("sort").addEventListener("change", function (e) {
    state.sort = e.target.value;
    render();
  });

  fetch("/data/apps.json")
    .then(function (r) { return r.json(); })
    .then(function (apps) {
      state.apps = apps;
      restoreFilters();
      /* Preselect the visitor's own platform, exactly as if they had
         tapped its segment — the headline follows through render().
         The gate is platformChosen, not "was anything saved": a state
         saved by an earlier build (or by renders before the visitor
         ever touched the control) holds platform "" without any choice
         behind it, and treating that as a deliberate All suppressed
         detection for returning visitors (decided 2026-10-16 — saw
         the Android view, then it reverted to All). A real tap on the
         segment sets platformChosen and always wins. Detection also
         applies only when the catalogue has listings for the
         platform; anything unknown lands on All, the standing
         default. One tap on All clears it. */
      if (!state.platformChosen) {
        var detected = detectPlatform();
        if (detected && apps.some(function (a) { return a.platform === detected; })) {
          state.platform = detected;
        }
      }
      /* A restored category that no longer exists (stale after a data
         update) resets instead of showing an empty grid. */
      if (state.cat && !apps.some(function (a) { return a.category === state.cat; })) {
        state.cat = ""; state.subcat = "";
      }
      /* A platform with no listings keeps its segment out of sight. */
      document.querySelectorAll('#platform-seg .seg[data-platform]').forEach(function (seg) {
        var p = seg.getAttribute("data-platform");
        if (!p) return;
        seg.style.display = apps.some(function (a) { return a.platform === p; }) ? "" : "none";
      });
      /* Build the subcategory chip map from the fetched data itself:
         count per (category, subcategory), most apps first, then A-Z.
         One payload drives both chips and tiles, so they cannot disagree. */
      var counts = {};
      apps.forEach(function (a) {
        var sub = a.subcategory || "";
        if (!sub) return;
        var k = a.category + "\u0000" + sub;
        counts[k] = (counts[k] || 0) + 1;
      });
      state.subcats = {};
      Object.keys(counts).forEach(function (k) {
        var i = k.indexOf("\u0000");
        var c = k.slice(0, i), s = k.slice(i + 1);
        (state.subcats[c] = state.subcats[c] || []).push([s, counts[k]]);
      });
      Object.keys(state.subcats).forEach(function (c) {
        /* Subcategory filters sort alphabetically, left to right. */
        state.subcats[c].sort(function (x, y) {
          var a = x[0].toLowerCase(), b = y[0].toLowerCase();
          return a < b ? -1 : (a > b ? 1 : 0);
        });
        state.subcats[c] = state.subcats[c].map(function (p) { return p[0]; });
      });
      renderFilters();
      syncControls();
      renderSubcats();
      render();
    })
    .catch(function () {
      grid.innerHTML = "<p>Couldn't load the app list. Check back in a bit.</p>";
    });
})();
"""

CONFIG_JS_TEMPLATE = """/* Actually Free — site configuration.
   Feedback reports ("doesn't work" / "broke a promise" / corrections /
   app suggestions) POST as JSON to the shared msg service at
   https://feedback.certifiable.media/api/submit, which stores them for review.
   No per-build secret, no third party. */
window.AF_CONFIG = {};
"""


def build_config_js():
    """config.js for the deployed site."""
    return CONFIG_JS_TEMPLATE

README_MD = """# Actually Free — actually-free.com

A hand-curated directory of Android, Windows, Mac, iPhone and web apps that are **actually free**:
no ads, no purchases, no subscriptions, no trials, no nagging and no surprise bundles. Every app is checked
before listing. Static site, vanilla HTML/CSS/JS, zero backend.

## Regenerate

One command rebuilds everything from the research corpus:

```
python3 generate.py
```

This reads `~/workspace/certifiable-apps/apps-seed.json`, keeps the
verified listings (`include` + `per-badge` + `free-enough`), adds QR Cards, and emits:

- `data/apps.json` — the 79 listings as JSON
- `index.html` — the directory (tiles render client-side)
- `app/<slug>.html` — one static page per app (SEO: real title, meta, OG tags)
- `sitemap.xml`, `robots.txt`
- `assets/` — styles.css, app.js, config.js, mascots

## The owner's setup steps

1. **Create the repo** at `github.com/derickca/actually-free` (public fits
   the transparency brand) and push this folder.
2. **Cloudflare Pages**: connect the repo, then add the custom domain
   `actually-free.com` (free SSL included).
3. **Feedback** goes to the shared msg service (msg.certifiable.media) —
   no setup needed on the build machine. New reports land in the inbox at
   https://msg.certifiable.media and notify the owner.

## Corpus rules (baked into generate.py)

- `per-badge` listings show F-Droid/GitHub badges only — the Play URL is
  stripped, with an explainer on the detail page.
- `free-enough` listings are apps with paid upgrades whose free tier is the
  complete product (tagged "Free Enough", never "Verified actually-free").
  They are ad-free by rule; their Play IAP/subscription labels are reported
  honestly in `data/apps.json` instead of claiming the locked promises.
  Each carries a `free_enough_reason` explaining why the free version is enough.
- Transparency attributes (open source / offline / no account) are derived
  **conservatively**: open source iff on F-Droid; offline / no-account only
  when the research notes say so explicitly. Missing attribute = pill absent.
- The six locked promises (no ads, no purchases, no subscriptions, no trials, no nagging, no surprise bundles) hold for
  every `include`/`per-badge` listing by construction. `free-enough`
  listings are the deliberate exception: ad-free, but their Play
  IAP/subscription labels are reported honestly instead of promised away.

## Awaiting the owner's call (7 — not listed)

{awaiting}

## Documented exclusions (6 — not listed, users will ask)

{excluded}
"""


def build_readme():
    with open(SEED, encoding="utf-8") as f:
        seed = json.load(f)
    def line(r):
        note = re.sub(r"\s+", " ", r.get("notes") or "").strip()
        return f"- **{r['name']}** — {tidy(note, 170)}"
    awaiting = "\n".join(line(r) for r in seed if r.get("status") == "flag")
    excluded = "\n".join(line(r) for r in seed if r.get("status") == "exclude")
    return README_MD.format(awaiting=awaiting, excluded=excluded)


def write(path, content):
    full = os.path.join(HERE, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    # LF on every machine: the built files are committed, and a
    # Windows build must write the same bytes Certifiable99 does.
    with open(full, "w", encoding="utf-8", newline="\n") as f:
        f.write(content)


def build_pwa_icons():
    """192/512 PNG icons + a padded maskable 512, from the friendly mascot."""
    from PIL import Image
    src = Image.open(os.path.join(HERE, "assets", "mascot-friendly.webp")).convert("RGBA")
    icon192 = src.resize((192, 192), Image.LANCZOS)
    icon192.save(os.path.join(HERE, "assets", "icon-192.png"))
    icon512 = src.resize((512, 512), Image.LANCZOS)
    icon512.save(os.path.join(HERE, "assets", "icon-512.png"))
    icon32 = src.resize((32, 32), Image.LANCZOS)
    icon32.save(os.path.join(HERE, "assets", "icon-32.png"))
    # The root favicon: the same art in .ico form, three sizes in one
    # file. Resizing and format conversion only; the art is untouched.
    src.save(os.path.join(HERE, "favicon.ico"),
             sizes=[(16, 16), (32, 32), (48, 48)])
    # maskable: mascot at 72% on the site's light background so edges survive the mask
    canvas = Image.new("RGBA", (512, 512), "#fdf4e7")
    inner = src.resize((368, 368), Image.LANCZOS)
    canvas.alpha_composite(inner, (72, 72))
    canvas.save(os.path.join(HERE, "assets", "icon-maskable-512.png"))


MANIFEST = """{
  "name": "Actually Free",
  "short_name": "Actually Free",
  "description": "A hand-curated directory of Android, Windows, Mac, iPhone and web apps that are actually free: no ads, no purchases, no subscriptions, no trials, no nagging and no surprise bundles.",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "orientation": "portrait",
  "background_color": "#fdf4e7",
  "theme_color": "#fdf4e7",
  "icons": [
    {"src": "/assets/icon-192.png", "sizes": "192x192", "type": "image/png"},
    {"src": "/assets/icon-512.png", "sizes": "512x512", "type": "image/png"},
    {"src": "/assets/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}
  ]
}
"""


def build_sw(build_id):
    """Cache-first service worker: installed pages work offline."""
    return f"""// Actually Free service worker — build {build_id}
const CACHE = "actually-free-{build_id}";
const PRECACHE = [
  "/", "/suggest", "/what-is-free", "/about", "/help", "/manifest.webmanifest",
  "/assets/styles.css", "/assets/app.js", "/assets/config.js",
  "/assets/icon-192.png", "/assets/icon-512.png"
];
self.addEventListener("install", (e) => {{
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
}});
self.addEventListener("activate", (e) => {{
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
}});
self.addEventListener("fetch", (e) => {{
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(e.request).then((hit) => {{
      if (hit) return hit;
      return fetch(e.request).then((res) => {{
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      }}).catch(() => caches.match("/"));
    }})
  );
}});
"""


def apply_openapk(apps):
    """Attach OpenAPK listing URLs (from the cross-reference mapping) to apps."""
    path = os.path.join(HERE, "hidden-openapk-mapping.json")
    try:
        with open(path, encoding="utf-8") as f:
            mapping = {e["slug"]: e["openapk_url"] for e in json.load(f)}
    except (OSError, ValueError, KeyError):
        print("openapk: no mapping file, skipping")
        return
    n = 0
    for app in apps:
        url = mapping.get(app["slug"])
        if url:
            app["stores"]["openapk"] = url
            n += 1
    print(f"openapk: {n} apps linked")


GENERIC_SUBCATS = {"Tools", "Other", "General", "Misc", "Miscellaneous"}


def taxonomy_report(apps):
    """Build-time taxonomy health: per-category counts, plus loud (non-failing)
    warnings when a top-level category gets unwieldy, a subcategory outgrows
    its parent, or an app lands in a generic bucket. Subcategories are the
    drill-down layer, so balance is watched there, not just at the top."""
    counts = Counter(a["category"] for a in apps)
    print("taxonomy:")
    for cat, n in counts.most_common():
        print(f"  {cat}: {n}")
    for cat, n in counts.most_common():
        if n > 200:
            print(f"  WARNING: '{cat}' has {n} apps (over 200) - "
                  f"top-level chip losing meaning, consider a split")
    subcounts = Counter((a["category"], a["subcategory"]) for a in apps)
    for (cat, sub), n in subcounts.most_common():
        if n > 40:
            print(f"  WARNING: '{cat} / {sub}' has {n} apps (over 40) - "
                  f"consider promoting it to a top-level category")
    for (cat, sub), n in sorted(subcounts.items()):
        if n < 3:
            print(f"  STRAGGLER: '{cat} / {sub}' has {n} app(s) (under 3) - "
                  f"merge into a sibling or rename the subcategory broader")
    for a in apps:
        if a.get("subcategory") in GENERIC_SUBCATS or "/" in a.get("category", ""):
            print(f"  WARNING: '{a['name']}' sits in a generic bucket "
                  f"({a['category']} / {a['subcategory']})")


def _attr_matches_py(app, k):
    """Python mirror of attrMatches() in JS_CONTENT, used by the build check.
    Keep in sync with the JS version by hand if the semantics ever change."""
    if k == "made_by_us":
        return bool(app.get("made_by_us"))
    if k == "reviewed":
        return not app.get("needs_review")
    if k == "free_enough":
        return bool(app.get("free_enough"))
    if k == "personal_use":
        return bool(app.get("personal_use"))
    if k == "vibe":
        return bool(app.get("vibe"))
    if k == "needs_hardware":
        return bool(app.get("needs"))
    return bool((app.get("attrs") or {}).get(k))


def check_filter_consistency(apps, index_html, app_js):
    """Tripwire for the duplicate-source-of-truth bug class: no filterable
    value may be hardcoded into the page shell. Every data-cat / data-subcat /
    data-attr / data-store value in the generated HTML/JS must match at least
    one app in the payload (or be a known filter def with matches); anything
    else fails the build loudly instead of shipping a chip that empties the
    grid for users on stale tabs."""
    problems = []
    for label, text in (("index.html", index_html), ("assets/app.js", app_js)):
        for m in re.finditer(
                r'data-(?:cat|subcat|attr|store)="([^"]*)"', text):
            v = m.group(0)
            val = m.group(1)
            if not val:
                continue  # the static "All" button (data-cat="")
            if "+" in val or "'" in val:
                continue  # a JS template (e.g. renderSubcats), not a value
            attr = v.split("=")[0]
            if attr == "data-cat":
                ok = any(a["category"] == val for a in apps)
            elif attr == "data-subcat":
                ok = any(a.get("subcategory") == val for a in apps)
            elif attr == "data-store":
                ok = (val in dict(FILTER_STORES) and
                      any((a.get("stores") or {}).get(val) for a in apps))
            else:  # data-attr: known def AND at least one matching app
                ok = (val in dict(FILTER_ATTRS) and
                      any(_attr_matches_py(a, val) for a in apps))
            if not ok:
                problems.append(f"{label}: {v} matches no app in the payload")
    # Canonical filter defs that would render zero pills: warn, the pill is
    # dropped gracefully, but it usually means the data model drifted.
    for key, _label in FILTER_STORES:
        if not any((a.get("stores") or {}).get(key) for a in apps):
            print(f"  WARNING: store filter '{key}' has no apps; pill dropped")
    if problems:
        raise SystemExit(
            "filter consistency check FAILED:\n  " + "\n  ".join(problems))


def main():
    apps = load_corpus()
    resolve_siblings(apps)
    resolve_clusters(apps)
    print(f"{len(apps)} apps "
          f"({sum(1 for a in apps if a['made_by_us'])} made by us, "
          f"{sum(1 for a in apps if a['per_badge'])} per-badge, "
          f"{sum(1 for a in apps if a['free_enough'])} free-enough)")

    forms = FeedbackForms()

    mark_clashes(apps)
    apply_openapk(apps)
    index_html = build_index(apps, forms)
    app_js = (JS_CONTENT.replace("__PLATFORM_SVGS__", PLATFORM_SVGS_JS)
              .replace("__PLATFORM_NAMES__", PLATFORM_NAMES_JS))
    if "__PLATFORM_SVGS__" in app_js or "__PLATFORM_NAMES__" in app_js:
        print("warning: platform SVGs placeholder survived replacement")
    app_js = app_js.strip() + "\n"
    check_filter_consistency(apps, index_html, app_js)
    # The cluster picks are build-time only — they stand baked into
    # the detail pages' HTML — so they are stripped from the written
    # records and the published payload stays catalogue data.
    payload = [{k: v for k, v in a.items() if k != "cluster"}
               for a in apps]
    write("data/apps.json",
          json.dumps(payload, indent=1, ensure_ascii=False) + "\n")
    write("index.html", index_html)
    write("suggest.html", build_suggest(forms))
    write("what-is-free.html", build_free_bar(forms))
    write("about.html", build_about(forms))
    write("help.html", build_help(forms))
    not_found_html = build_404(forms)
    write("404.html", not_found_html)
    for app in apps:
        write(f"app/{app['slug']}.html", build_detail(app, forms))
    # Prune detail pages whose app has left the catalogue. A rename or
    # removal otherwise leaves the old page in the tree: still served,
    # but in no sitemap and under no one's care.
    keep = {f"{app['slug']}.html" for app in apps}
    app_dir = os.path.join(HERE, "app")
    for stale in sorted(os.listdir(app_dir)):
        if stale.endswith(".html") and stale not in keep:
            os.remove(os.path.join(app_dir, stale))
            print(f"pruned stale detail page: app/{stale}")
    # The hub pages (issue #52): one per category, one per
    # subcategory, pruned the same way when a hub empties out.
    groups = subcategory_groups(apps)
    hub_keep = set()
    for cat in sorted({c for c, _ in groups}):
        rel = category_path(cat) + ".html"
        write(rel, build_category_page(cat, groups, forms))
        hub_keep.add(rel)
        for sub in sorted(s for (c, s) in groups if c == cat):
            rel = subcategory_path(cat, sub) + ".html"
            write(rel, build_subcategory_page(
                cat, sub, groups[(cat, sub)], forms))
            hub_keep.add(rel)
    cat_dir = os.path.join(HERE, "category")
    if os.path.isdir(cat_dir):
        for dirpath, _dirs, files in os.walk(cat_dir):
            for stale in sorted(files):
                if not stale.endswith(".html"):
                    continue
                full = os.path.join(dirpath, stale)
                rel = os.path.relpath(full, HERE).replace(os.sep, "/")
                if rel not in hub_keep:
                    os.remove(full)
                    print(f"pruned stale hub page: {rel}")
    sitemap_text = build_sitemap(apps)
    write("sitemap.xml", sitemap_text)
    write("robots.txt", ROBOTS)
    write("assets/styles.css",
          CSS_CONTENT.strip()
          + "\n\n/* ---------- app-kit ui-memberspark (issue #65) ---------- */\n"
          + kit_ui()["css"].strip() + "\n")
    write("assets/app.js", app_js)
    write("assets/config.js", build_config_js())
    build_pwa_icons()
    build_id = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d%H%M")
    write("manifest.webmanifest", MANIFEST)
    write("sw.js", build_sw(build_id))
    print("pwa: manifest, sw.js (%s), icons" % build_id)
    write("README.md", build_readme())
    print("done: index, %d detail pages, sitemap, robots, assets, README"
          % len(apps))
    taxonomy_report(apps)


if __name__ == "__main__":
    main()
