// app-kit services: mail.send to mail-service (spec 01, "services";
// mail-service src/worker.js, POST /send). Over a service binding the key
// rides as a bearer token; over HTTPS each call is signed with the key, a
// timestamp and a one-use nonce. The kit appends the email's one block,
// refuses an optional kind without consent, and passes mail-service's own
// refusals (403 kind, 422 suppressed, 429 quota) straight through.
import { escapeHtml } from "./html.js";

export const MAIL_URL = "https://mail.certifiable.media";
export const SIGN_IN_KINDS = Object.freeze(["sign-in-link"]);
const UNREACHABLE = new Set([502, 503, 504]);

// The service's answer as an object, or {} when it is not JSON.
function parse(raw) {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function hex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function signature(key, canonical) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(canonical)));
}

// The address line is left out, not left blank, when the app has none:
// transactional mail needs no postal line (#77).
export function footer({ senderName, mailingAddress, feedbackUrl }) {
  const address = mailingAddress ? { text: `${mailingAddress}\n`, html: `${escapeHtml(mailingAddress)}<br>` } : { text: "", html: "" };
  return {
    text: `\n\n--\n${senderName}\n${address.text}Feedback: ${feedbackUrl}\n`,
    html: `<hr><p>${escapeHtml(senderName)}<br>${address.html}<a href="${escapeHtml(feedbackUrl)}">Feedback</a></p>`,
  };
}

// MS-MAIL-1, word for word, with the typed flag in both parts (MS-MAIL-2).
// The year is the send's, as the site footer's is (#136).
export function memberSparkFooter({ senderName, mailingAddress }, year) {
  const lines = [`${senderName} © ${year}`, "By MemberSpark, a BC non-profit", `${mailingAddress} 🇨🇦`];
  return { text: `\n\n${lines.join("\n")}\n`, html: `<p>${lines.map(escapeHtml).join("<br>")}</p>` };
}

function withFooter(letter, foot) {
  const out = { text: (letter.text ?? "") + foot.text };
  if (letter.html !== undefined) {
    const at = letter.html.toLowerCase().lastIndexOf("</body>");
    out.html = at < 0 ? letter.html + foot.html : letter.html.slice(0, at) + foot.html + letter.html.slice(at);
  }
  return out;
}

export function mailClient(product, config, { fetch, now, nonce }) {
  const { key, senderName, binding, direct, alarm, optionalKinds = [], signInKinds = SIGN_IN_KINDS } = config;
  const app = config.app ?? product;
  const url = config.url ?? MAIL_URL;
  // footer: false: the product applies its own ruled block (#56), so
  // the body goes as given, and senderName is optional: from_name goes
  // only when given (#156).
  // footer: "memberspark": the family's ruled block, MS-MAIL-1 (#136).
  const foot = () => config.footer === false ? { text: "", html: "" }
    : config.footer === "memberspark" ? memberSparkFooter(config, new Date(now()).getUTCFullYear()) : footer(config);

  // One signed call to mail-service: /send, or the /send/check road
  // (derickca/mail-service#178), which takes the key the same two ways.
  async function post(path, raw) {
    const headers = { "content-type": "application/json", "x-mail-app": app };
    if (binding) {
      headers.authorization = `Bearer ${key}`;
      return binding.fetch(`${url}${path}`, { method: "POST", headers, body: raw });
    }
    const ts = String(Math.floor(now() / 1000));
    const n = nonce();
    const bodyHash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)));
    Object.assign(headers, {
      "x-mail-key": key, "x-mail-timestamp": ts, "x-mail-nonce": n,
      "x-mail-signature": await signature(key, ["POST", path, ts, n, bodyHash].join("\n")),
    });
    return fetch(`${url}${path}`, { method: "POST", headers, body: raw });
  }

  function letterBody(letter) {
    const { to, from, kind, subject, idempotencyKey, replyTo } = letter;
    if (typeof idempotencyKey !== "string" || !idempotencyKey) throw new TypeError("mail.send needs an idempotencyKey, so a retry never double-sends.");
    const body = { from: from ?? config.from, to, subject, kind, idempotency_key: idempotencyKey, ...(senderName ? { from_name: senderName } : {}), ...withFooter(letter, foot()) };
    if (replyTo) body.reply_to = replyTo;
    return body;
  }

  // One attempt at mail-service: { reached, result }.
  async function attempt(letter) {
    const body = letterBody(letter);
    if (optionalKinds.includes(letter.kind) && letter.consent !== true) return { reached: true, result: { ok: false, status: 0, refused: "consent" } };
    let res;
    try {
      res = await post("/send", JSON.stringify(body));
    } catch {
      return { reached: false, body, result: { ok: false, status: 0, error: "unreachable" } };
    }
    if (UNREACHABLE.has(res.status)) return { reached: false, body, result: { ok: false, status: res.status, error: "unreachable" } };
    const raw = await res.text().catch(() => "");
    const answer = parse(raw);
    if (!res.ok) return { reached: true, result: { ok: false, status: res.status, error: answer.error ?? "refused", body: raw } };
    return { reached: true, result: { ok: true, status: res.status, id: answer.id, state: answer.status, duplicate: answer.duplicate === true } };
  }

  async function send(letter) {
    return (await attempt(letter)).result;
  }

  // Break-glass: today's direct road for sign-in-link kinds, taken only
  // when mail-service cannot be reached, and never silently.
  async function sendSignInLink(letter) {
    const kind = letter.kind ?? "sign-in-link";
    if (!signInKinds.includes(kind)) throw new TypeError(`mail.sendSignInLink is for sign-in kinds only (${signInKinds.join(", ")}).`);
    const tried = await attempt({ ...letter, kind });
    if (tried.reached) return { ...tried.result, via: "mail-service" };
    await alarm?.({ event: "mail_service_unreachable", product, kind, status: tried.result.status, fallback: direct ? "direct" : "none" });
    if (!direct) return { ok: false, via: "none" };
    const { to, from, subject, text, html } = tried.body;
    await direct({ to, from, subject, text, ...(html !== undefined ? { html } : {}), kind });
    return { ok: true, via: "direct" };
  }

  // The smoke's mail road (#131): proves mail-service accepts this app's
  // key. Sends nothing, logs no letter, counts no quota.
  async function check() {
    let res;
    try {
      res = await post("/send/check", "");
    } catch {
      return { ok: false, status: 0, error: "unreachable" };
    }
    const answer = await res.json().catch(() => ({}));
    if (!res.ok || answer.ok !== true) return { ok: false, status: res.status, error: answer.error ?? "refused" };
    return { ok: true, status: res.status, app: answer.app };
  }

  return { send, sendSignInLink, check };
}
