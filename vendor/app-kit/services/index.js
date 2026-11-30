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
import { feedbackClient, UNDECLARABLE } from "./feedback.js";
import { searchClient, memorySent } from "./search.js";
import { logClient } from "./log.js";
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

function fromHex(hex) {
  return new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));
}

function statsClient(config, now) {
  // The door credential: the centre sends its plain value as a bearer
  // token. Compare hashes, so the comparison takes the same time however
  // much of the value matches. A door that holds only the hash (keyHash,
  // as the centre's operator-credential tool mints it) compares against
  // that (#47).
  const held = config.keyHash !== undefined ? Promise.resolve(fromHex(config.keyHash)) : config.key !== undefined ? sha256(config.key) : null;
  async function credentialMatches(request) {
    if (!held) throw new TypeError("services.stats.credentialMatches: pass stats.key or stats.keyHash to init to check the door credential.");
    const auth = request.headers.get("authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return false;
    const [a, b] = await Promise.all([sha256(auth.slice(7)), held]);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }
  return { report: (answer) => adoption(answer, now), credentialMatches };
}

export function init(config, seams = {}) {
  const { product, mail, feedback, stats, search, log } = config ?? {};
  if (typeof product !== "string" || !product) throw new TypeError("services.init: product is required.");
  const fetch = seams.fetch ?? globalThis.fetch;
  const now = seams.now ?? Date.now;
  const nonce = seams.nonce ?? (() => crypto.randomUUID());
  const sleep = seams.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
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
    if (![undefined, false, "memberspark"].includes(mail.footer)) throw new TypeError('services.init: mail.footer is "memberspark" (MS-MAIL-1), false for a product that applies its own block, or left out.');
    need(mail, "mail", mail.footer === undefined ? ["key", "from", "senderName", "feedbackUrl"] : mail.footer === "memberspark" ? ["key", "from", "senderName", "mailingAddress"] : ["key", "from", "senderName"]);
    if (mail.mailingAddress !== undefined && typeof mail.mailingAddress !== "string") throw new TypeError("services.init: mail.mailingAddress is a string, or left out.");
    out.mail = mailClient(product, mail, { fetch, now, nonce });
  }
  if (feedback) {
    // The sender key is optional (#79): with none, feedback-service takes
    // the post on the shared bucket, without the per-person cap or the
    // verified stamp.
    if (feedback.binding !== undefined && typeof feedback.binding?.fetch !== "function") throw new TypeError("services.init: feedback.binding is a service binding to feedback-service, with fetch().");
    if (feedback.key !== undefined && typeof feedback.key !== "string") throw new TypeError("services.init: feedback.key is a string, or left out.");
    if (feedback.intakeKey !== undefined && typeof feedback.intakeKey !== "string") throw new TypeError("services.init: feedback.intakeKey is a string, or left out.");
    const declared = feedback.fields;
    if (declared !== undefined && (!declared || typeof declared !== "object" || Array.isArray(declared)
      || Object.entries(declared).some(([name, cap]) => UNDECLARABLE.includes(name) || !Number.isInteger(cap) || cap < 1))) {
      throw new TypeError(`services.init: feedback.fields maps each of the product's own form fields to a whole-number cap, and never names ${UNDECLARABLE.join(", ")}.`);
    }
    out.feedback = feedbackClient(product, feedback, { fetch, now });
  }
  // stats.report needs no credential, as problems and release do not
  // (#47); a stats block brings the door credential for credentialMatches.
  if (stats) {
    if ((stats.key === undefined) === (stats.keyHash === undefined)) throw new TypeError("services.init: stats takes stats.key or stats.keyHash, one of them.");
    if (stats.key !== undefined) need(stats, "stats", ["key"]);
    if (stats.keyHash !== undefined && !(typeof stats.keyHash === "string" && /^[0-9a-f]{64}$/i.test(stats.keyHash))) {
      throw new TypeError("services.init: stats.keyHash is the credential's SHA-256, 64 hex characters.");
    }
  }
  out.stats = statsClient(stats ?? {}, now);
  if (search) {
    need(search, "search", ["key", "host"]);
    if (!/^[a-z0-9.-]+$/i.test(search.host)) throw new TypeError("services.init: search.host is a bare host name, like example.test.");
    if (search.sent !== undefined) {
      if (typeof search.sent?.has !== "function" || typeof search.sent?.add !== "function") throw new TypeError("services.init: search.sent needs has(url, day) and add(urls, day).");
    } else if (!search.db || typeof search.db.prepare !== "function") {
      throw new TypeError("services.init: search.db is required: the app's D1, holding services/migrations, or pass search.sent (memorySent() for a build step with no database).");
    }
    if (typeof search.problem !== "function") throw new TypeError("services.init: search.problem is required: where a failed send is told.");
    if (search.keyFileAttempts !== undefined && !(Number.isInteger(search.keyFileAttempts) && search.keyFileAttempts >= 1 && search.keyFileAttempts <= 30)) {
      throw new TypeError("services.init: search.keyFileAttempts is a whole number from 1 to 30.");
    }
    if (search.keyFileWaitMs !== undefined && !(Number.isFinite(search.keyFileWaitMs) && search.keyFileWaitMs >= 0)) {
      throw new TypeError("services.init: search.keyFileWaitMs is a number of milliseconds, 0 or more.");
    }
    out.search = searchClient(product, search, { fetch, now, sleep });
  }
  if (log) {
    out.log = logClient(product, log, { console: seams.console ?? console, now, nonce, sleep, fetch });
  }
  return out;
}
