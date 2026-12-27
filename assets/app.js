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
    var btn = document.getElementById("theme-btn");
    if (btn) {
      var label = "Theme: " + THEME_NAMES[theme] + ". Switch to " + THEME_NAMES[nextTheme(theme)] + ".";
      btn.setAttribute("aria-label", label);
      btn.title = label;
    }
  }
  var THEMES = ["default", "light", "dark"];
  var THEME_NAMES = { "default": "system", light: "light", dark: "dark" };
  function nextTheme(theme) { return THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]; }
  var savedMode = "playful", savedTheme = "default";
  try {
    savedMode = localStorage.getItem("af-mode") || "playful";
    savedTheme = localStorage.getItem("af-theme") || "default";
  } catch (e) {}
  if (THEMES.indexOf(savedTheme) < 0) savedTheme = "default";
  applyMode(savedMode);
  applyTheme(savedTheme);
  document.querySelectorAll('button[data-mode]').forEach(function (b) {
    b.addEventListener("click", function () { applyMode(b.getAttribute("data-mode")); });
  });
  var themeBtn = document.getElementById("theme-btn");
  if (themeBtn) themeBtn.addEventListener("click", function () {
    applyTheme(nextTheme(root.getAttribute("data-theme")));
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
var PLATFORM_SVGS = {
  "android": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M17.6 9.5l1.8-3.1c.1-.2 0-.5-.2-.6-.2-.1-.5 0-.6.2l-1.9 3.2c-1-.5-2.1-.7-3.2-.7s-2.2.2-3.2.7L8.4 5.9c-.1-.2-.4-.3-.6-.2-.2.1-.3.4-.2.6l1.8 3.1C6.6 11.3 5 13.9 5 16.9h14c0-3-1.6-5.6-4.4-7.4z\"/></svg>",
  "windows": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M3 5.6l7.3-1v7H3zM11.5 4.4L21 3v8.6h-9.5zM3 12.4h7.3v7L3 18.5zM11.5 12.4H21V21l-9.5-1.3z\"/></svg>",
  "macos": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.03 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701\"/></svg>",
  "ios": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\"><rect x=\"6.5\" y=\"1.8\" width=\"11\" height=\"20.4\" rx=\"2.6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\"/><path d=\"M10.4 18.9h3.2\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\"/></svg>",
  "web": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"9.6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\"/><path d=\"M2.4 12h19.2M12 2.4c2.7 2.7 4 5.9 4 9.6s-1.3 6.9-4 9.6c-2.7-2.7-4-5.9-4-9.6s1.3-6.9 4-9.6z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\"/></svg>"
};
var PLATFORM_NAMES = {
  "android": "Android",
  "windows": "Windows",
  "macos": "Mac",
  "ios": "iOS",
  "web": "Web"
};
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
