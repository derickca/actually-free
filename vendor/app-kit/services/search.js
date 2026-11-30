// services/search: search.notify(urls) (spec 02, "services/search"). It
// sends on search-discovery's one road, the request its search-notify.py
// makes: POST api.indexnow.org/indexnow with host, key, keyLocation and
// urlList, at most 10,000 URLs. A URL already sent that day is dropped; the
// day's list is the app's D1 table search_sent (services/migrations), one
// row per URL, written only for a batch IndexNow accepted. An app with no
// database (a static site's Node build step) passes its own day's list as
// search.sent, two calls: has(url, day) and add(urls, day); memorySent()
// is one that only drops repeats within one run. The app's
// <key>.txt must answer at its host root before anything is sent; right
// after a deploy it may still be propagating, so keyFileAttempts tries it
// that many times, keyFileWaitMs apart (#108). A
// failure is told once to the app's problem hook as search_notify_failed.
const ENDPOINT = "https://api.indexnow.org/indexnow";
const BATCH = 10_000;
const KEY_FILE_WAIT_MS = 5_000;

// The day's list in the app's D1. The has() calls of one notify share one
// read of the day, so 10,000 URLs cost one query, not 10,000.
function d1Sent(db, now) {
  let load = null;
  return {
    has(url, day) {
      if (!load || load.day !== day) {
        const urls = db.prepare("SELECT url FROM search_sent WHERE day = ?").bind(day).all()
          .then(({ results }) => new Set(results.map((r) => r.url)));
        const mine = { day, urls };
        load = mine;
        const done = () => { if (load === mine) load = null; };
        urls.then(done, done);
      }
      return load.urls.then((urls) => urls.has(url));
    },
    async add(urls, day) {
      const at = Math.floor(now() / 1000);
      await db.batch([
        db.prepare("DELETE FROM search_sent WHERE day < ?").bind(day),
        ...urls.map((u) => db.prepare("INSERT OR IGNORE INTO search_sent (day, url, sent_at) VALUES (?, ?, ?)").bind(day, u, at)),
      ]);
    },
  };
}

// The day's list held in memory, for a build step with no database: it
// drops a URL already sent in this run, and keeps only the latest day.
export function memorySent() {
  let today = null;
  let urls = new Set();
  return {
    has: (url, day) => day === today && urls.has(url),
    add(list, day) {
      if (day !== today) { today = day; urls = new Set(); }
      for (const u of list) urls.add(u);
    },
  };
}

export function searchClient(product, config, { fetch, now, sleep }) {
  const { key, host, problem, keyFileAttempts = 1, keyFileWaitMs = KEY_FILE_WAIT_MS } = config;
  const sent = config.sent ?? d1Sent(config.db, now);
  const keyLocation = `https://${host}/${key}.txt`;

  function check(urls) {
    if (!Array.isArray(urls)) throw new TypeError("search.notify: urls must be a list.");
    if (urls.length > BATCH) throw new RangeError(`search.notify: at most 10,000 URLs a call, given ${urls.length}.`);
    for (const u of urls) {
      let url;
      try { url = new URL(u); } catch { throw new TypeError(`search.notify: ${u} is not a URL.`); }
      if (url.protocol !== "https:") throw new TypeError(`search.notify: ${u} is not https.`);
      if (url.hostname !== host) throw new TypeError(`search.notify: ${u} is not on ${host}.`);
    }
  }

  async function keyFileAnswers() {
    let answer = await keyFileOnce();
    for (let tried = 1; !answer.ok && tried < keyFileAttempts; tried++) {
      await sleep(keyFileWaitMs);
      answer = await keyFileOnce();
    }
    return answer;
  }

  async function keyFileOnce() {
    try {
      const r = await fetch(keyLocation, { method: "GET" });
      const body = (await r.text()).trim();
      return { ok: r.status === 200 && body === key, status: r.status };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  async function failed(reason, status, count, dropped) {
    try {
      await problem({ code: "search_notify_failed", product, host, reason, status, count, at: new Date(now()).toISOString() });
    } catch {
      // The answer below still says it failed.
    }
    return { ok: false, status, error: reason, sent: 0, dropped };
  }

  async function notify(urls) {
    check(urls);
    const day = new Date(now()).toISOString().slice(0, 10);
    const unique = [...new Set(urls)];
    const known = await Promise.all(unique.map((u) => sent.has(u, day)));
    const fresh = unique.filter((_, i) => !known[i]);
    const dropped = urls.length - fresh.length;
    if (fresh.length === 0) return { ok: true, status: 0, sent: 0, dropped };

    const keyFile = await keyFileAnswers();
    if (!keyFile.ok) return failed("key_file", keyFile.status, fresh.length, dropped);

    let status = 0;
    try {
      const r = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ host, key, keyLocation, urlList: fresh }),
      });
      status = r.status;
    } catch {
      return failed("unreachable", 0, fresh.length, dropped);
    }
    if (status !== 200 && status !== 202) return failed("refused", status, fresh.length, dropped);

    await sent.add(fresh, day);
    return { ok: true, status, sent: fresh.length, dropped };
  }

  return { notify };
}
