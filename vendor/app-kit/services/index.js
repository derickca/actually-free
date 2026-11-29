// app-kit services: one init for feedback, mail, statistics, problem
// reports (spec 01, "services") and search indexing (spec 02). Each
// service keeps its own key; the app passes each at init, and a service
// left out of init is not there.
//
//   const svc = init({ product, mail: { key, from, senderName, mailingAddress, feedbackUrl },
//                      feedback: { key }, stats: { key }, search: { key, host, db, problem } });
//   // or, a build step with no database: search: { key, host, sent: memorySent(), problem }
//   await svc.mail.send({ to, kind, subject, text, idempotencyKey });
//
// The second argument is for tests and unusual runtimes: fetch, now (ms)
// and nonce. Every call and its fields are listed in services/README.md.
import { mailClient } from "./mail.js";
import { feedbackClient } from "./feedback.js";
import { searchClient, memorySent } from "./search.js";
import { adoption, errors, releaseRun, releaseGroup, testStanding } from "./standing.js";

export { memorySent };

function need(block, name, fields) {
  for (const f of fields) {
    if (typeof block[f] !== "string" || !block[f]) throw new TypeError(`services.init: ${name}.${f} is required.`);
  }
}

async function sha256(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

function statsClient(config, now) {
  // The door credential: the centre sends its plain value as a bearer
  // token. Compare hashes, so the comparison takes the same time however
  // much of the value matches.
  async function credentialMatches(request) {
    const auth = request.headers.get("authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return false;
    const [a, b] = await Promise.all([sha256(auth.slice(7)), sha256(config.key)]);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }
  return { report: (answer) => adoption(answer, now), credentialMatches };
}

export function init(config, seams = {}) {
  const { product, mail, feedback, stats, search } = config ?? {};
  if (typeof product !== "string" || !product) throw new TypeError("services.init: product is required.");
  const fetch = seams.fetch ?? globalThis.fetch;
  const now = seams.now ?? Date.now;
  const nonce = seams.nonce ?? (() => crypto.randomUUID());
  const out = {
    product,
    problems: { report: (answer) => errors(answer, now) },
    release: {
      record: (run) => releaseRun(run),
      standing: (runs) => releaseGroup(runs, now),
      answer: (groups) => testStanding(groups, now),
    },
  };
  if (mail) {
    need(mail, "mail", ["key", "from", "senderName", "mailingAddress", "feedbackUrl"]);
    out.mail = mailClient(product, mail, { fetch, now, nonce });
  }
  if (feedback) {
    need(feedback, "feedback", ["key"]);
    out.feedback = feedbackClient(product, feedback, { fetch, now });
  }
  if (stats) {
    need(stats, "stats", ["key"]);
    out.stats = statsClient(stats, now);
  }
  if (search) {
    need(search, "search", ["key", "host"]);
    if (!/^[a-z0-9.-]+$/i.test(search.host)) throw new TypeError("services.init: search.host is a bare host name, like example.test.");
    if (search.sent !== undefined) {
      if (typeof search.sent?.has !== "function" || typeof search.sent?.add !== "function") throw new TypeError("services.init: search.sent needs has(url, day) and add(urls, day).");
    } else if (!search.db || typeof search.db.prepare !== "function") {
      throw new TypeError("services.init: search.db is required: the app's D1, holding services/migrations, or pass search.sent (memorySent() for a build step with no database).");
    }
    if (typeof search.problem !== "function") throw new TypeError("services.init: search.problem is required: where a failed send is told.");
    out.search = searchClient(product, search, { fetch, now });
  }
  return out;
}
