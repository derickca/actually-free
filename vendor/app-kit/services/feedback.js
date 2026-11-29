// app-kit services: the feedback form and road (feedback INTEGRATING.md).
// The widget is a plain form with no script that posts to the app's own
// Worker; submit sends it on to /api/submit as a server-sent form, with
// the app's sender key and the person's own address, so the service's
// per-person cap and its "Service-verified" mark both work.
import { escapeHtml } from "./html.js";

export const FEEDBACK_URL = "https://feedback.certifiable.media";
const CAPS = { type: 40, note: 4000, email: 254 };
const ACCOUNT_FIELDS = ["accountId", "name", "email", "groupId", "groupName"];

export function feedbackClient(product, config, { fetch, now }) {
  const { key } = config;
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
  // fields typed into the form are dropped.
  async function submit(request, { account } = {}) {
    if (request.method !== "POST") return { ok: false, status: 405 };
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return { ok: false, status: 403 };
    const form = await request.formData();
    const read = (name) => String(form.get(name) ?? "").trim();
    const fields = {};
    if (read("note")) fields.note = read("note").slice(0, CAPS.note);
    if (read("email")) fields.email = read("email").slice(0, CAPS.email);
    for (const name of ACCOUNT_FIELDS) if (account?.[name] !== undefined) fields[name] = String(account[name]);
    const headers = { "content-type": "application/json", "x-feedback-sender": key };
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) headers["x-feedback-client-ip"] = ip;
    const body = {
      service, type: (read("type") || "suggestion").slice(0, CAPS.type), fields,
      website: String(form.get("website") ?? ""), openedAt: Number(read("openedAt")) || 0,
    };
    try {
      const res = await fetch(`${url}/api/submit`, { method: "POST", headers, body: JSON.stringify(body) });
      const answer = await res.json().catch(() => ({}));
      return { ok: res.ok && answer.ok === true };
    } catch {
      return { ok: false };
    }
  }

  return { widget, submit };
}
