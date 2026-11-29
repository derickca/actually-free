// app-kit signin-shared: refusal pages (spec 01, "Refusal pages").
//
// Every refusal carries a reason code, never text. One chooser maps each
// code to a page; the product supplies only the words, one { title, body }
// per code, and refusalPages() refuses words that miss a code.
//
//   const refuse = refusalPages(words);
//   return refuse("expired");

import { escapeHtml, htmlPage, htmlResponse } from "./html.js";

export const REFUSAL_CODES = Object.freeze([
  "cancelled", "failed", "no_flow", "expired", "suspended", "not_allowed", "needs_fresh_sign_in", "shared_device_refused", "unavailable",
]);

const STATUS = {
  cancelled: 400, failed: 400, no_flow: 400, expired: 400,
  suspended: 403, not_allowed: 403, shared_device_refused: 403,
  needs_fresh_sign_in: 401,
  unavailable: 503,
};

export function refusalPages(words) {
  for (const key of Object.keys(words || {})) {
    if (!REFUSAL_CODES.includes(key)) throw new Error(`refusal words: unknown code "${key}"`);
  }
  for (const code of REFUSAL_CODES) {
    const w = words?.[code];
    if (!w || typeof w.title !== "string" || typeof w.body !== "string") {
      throw new Error(`refusal words: "${code}" needs a title and a body`);
    }
  }
  return function refuse(code) {
    if (!REFUSAL_CODES.includes(code)) throw new Error(`not a refusal code: ${JSON.stringify(code)}`);
    const w = words[code];
    const html = htmlPage(w.title, `<main data-reason="${code}"><h1>${escapeHtml(w.title)}</h1><p>${escapeHtml(w.body)}</p></main>`);
    return htmlResponse(html, STATUS[code], { "x-refusal-code": code });
  };
}
