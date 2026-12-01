// app-kit services: the feedback form and road (feedback INTEGRATING.md).
// The widget is a plain form with no script that posts to the app's own
// Worker; submit sends it on to /api/submit as a server-sent form, with
// the app's sender key and the person's own address, so the service's
// per-person cap and its "Service-verified" mark both work. Over a
// service binding the call goes through binding.fetch. The sender key is
// sent only if the app gives one (#70, #79): with none, the service
// still takes the post, on its shared bucket.
import { escapeHtml } from "./html.js";

export const FEEDBACK_URL = "https://feedback.certifiable.media";
const CAPS = { type: 40, note: 4000, email: 254 };
const ACCOUNT_FIELDS = ["accountId", "name", "email", "groupId", "groupName"];
// A product may declare its own form fields with their caps (#57), but
// never an account id, nor the note and email the kit caps itself. A
// declared name stands for a person not signed in; the account's wins.
export const UNDECLARABLE = Object.freeze(["accountId", "groupId", "groupName", "note", "email", "type"]);
const EXTRA_CAP = 4000;

// The posted form, as form data or a JSON body { type, fields, website,
// openedAt } (#57). null when a JSON body does not parse.
async function posted(request) {
  if ((request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return null;
    const fields = body.fields && typeof body.fields === "object" ? body.fields : {};
    return (name) => (name === "type" || name === "website" || name === "openedAt" ? body[name] : fields[name]) ?? "";
  }
  const form = await request.formData();
  return (name) => form.get(name) ?? "";
}

export function feedbackClient(product, config, { fetch, now }) {
  const { key, intakeKey, binding, fields: declared = {} } = config;
  const send = binding ? (...args) => binding.fetch(...args) : fetch;
  const service = config.service ?? product;
  const url = config.url ?? FEEDBACK_URL;

  function widget({ action = "/feedback", type = "suggestion", words = {} } = {}) {
    const w = { title: "Send feedback", note: "Your feedback", email: "Your email, if you want a reply", send: "Send", ...words };
    return `<form method="post" action="${escapeHtml(action)}">` +
      `<h2>${escapeHtml(w.title)}</h2>` +
      `<input type="hidden" name="type" value="${escapeHtml(type)}">` +
      `<input type="hidden" name="openedAt" value="${now()}">` +
      `<label>${escapeHtml(w.note)} <textarea name="note" maxlength="${CAPS.note}" required></textarea></label>` +
      `<label>${escapeHtml(w.email)} <input type="email" name="email" maxlength="${CAPS.email}" autocomplete="email"></label>` +
      `<label aria-hidden="true" style="position:absolute;left:-10000px">Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label>` +
      `<button type="submit">${escapeHtml(w.send)}</button></form>`;
  }

  // account: the signed-in person, from the app's own session. Account
  // fields typed into the form are dropped. extra: fields the app sets
  // itself, such as the page written from (#60); the account still wins.
  async function submit(request, { account, extra } = {}) {
    if (request.method !== "POST") return { ok: false, status: 405 };
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return { ok: false, status: 403 };
    const get = await posted(request);
    if (!get) return { ok: false, status: 400 };
    const read = (name) => String(get(name)).trim();
    const fields = {};
    if (read("note")) fields.note = read("note").slice(0, CAPS.note);
    if (read("email")) fields.email = read("email").slice(0, CAPS.email);
    for (const [name, cap] of Object.entries(declared)) if (read(name)) fields[name] = read(name).slice(0, cap);
    for (const [name, value] of Object.entries(extra ?? {})) if (value !== undefined) fields[name] = String(value).slice(0, EXTRA_CAP);
    for (const name of ACCOUNT_FIELDS) if (account?.[name] !== undefined) fields[name] = String(account[name]);
    const headers = { "content-type": "application/json" };
    if (key) headers["x-feedback-sender"] = key;
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) headers["x-feedback-client-ip"] = ip;
    const body = {
      service, type: (read("type") || "suggestion").slice(0, CAPS.type), fields,
      website: String(get("website")), openedAt: Number(read("openedAt")) || 0,
    };
    try {
      const res = await send(`${url}/api/submit`, { method: "POST", headers, body: JSON.stringify(body) });
      const answer = await res.json().catch(() => ({}));
      return { ok: res.ok && answer.ok === true };
    } catch {
      return { ok: false };
    }
  }

  // The intake door (feedback-service POST /api/intake, #65): a machine
  // post under the app's intake credential. Since feedback #130/#132 the
  // door keeps only owner-news kinds (today: sale); any other kind, or a
  // post short of a live credential, is answered and kept nowhere, so the
  // answer says stored: false. A repeat under one dedupe reference
  // updates the one open item; cleared: true closes it.
  async function intake({ kind, type, dedupe, fields, cleared } = {}) {
    if (!intakeKey) throw new TypeError("feedback.intake needs feedback.intakeKey, the app's intake credential.");
    if (typeof kind !== "string" || !kind) throw new TypeError("feedback.intake needs a kind.");
    if (!fields || typeof fields !== "object") throw new TypeError("feedback.intake needs fields.");
    const body = { service, kind, fields };
    if (type !== undefined) body.type = type;
    if (dedupe !== undefined) body.dedupe = dedupe;
    if (cleared === true) body.state = "cleared";
    let res;
    try {
      res = await send(`${url}/api/intake`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${intakeKey}` }, body: JSON.stringify(body) });
    } catch {
      return { ok: false, status: 0, error: "unreachable" };
    }
    const raw = await res.text().catch(() => "");
    let a = {};
    try { a = JSON.parse(raw) ?? {}; } catch { /* not JSON: the text still rides as body */ }
    if (typeof a !== "object") a = {};
    // body is the door's whole answer, unscrubbed, for the caller to scrub (#156).
    if (!res.ok || a.ok !== true) return { ok: false, status: res.status, error: a.error ?? "refused", body: raw };
    const str = (v) => (typeof v === "string" ? v : null);
    return {
      ok: true, status: res.status, stored: typeof a.id === "string" && a.closed !== true, id: str(a.id),
      updated: a.updated === true, closed: a.closed === true, demoted: a.demoted === true, kind: str(a.kind), origin: str(a.origin),
    };
  }

  // The smoke's sender-key check (#131): feedback-service's non-writing
  // road (derickca/feedback#283) answers whether this key is the
  // service's sender key. Stores nothing and counts no rate limit.
  async function check() {
    const headers = { "content-type": "application/json" };
    if (key) headers["x-feedback-sender"] = key;
    let res;
    try {
      res = await send(`${url}/api/submit/check`, { method: "POST", headers, body: JSON.stringify({ service }) });
    } catch {
      return { ok: false, status: 0, senderVerified: false, error: "unreachable" };
    }
    const a = await res.json().catch(() => ({}));
    const senderVerified = res.ok && a.senderVerified === true;
    return { ok: senderVerified, status: res.status, senderVerified };
  }

  return { widget, submit, intake, check };
}
