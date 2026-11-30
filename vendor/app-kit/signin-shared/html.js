// app-kit signin-shared: the small HTML pieces every kit page uses.

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// A path on the app's own origin, or "/". Never an outside address,
// a protocol-relative one, or a backslash trick (the kit's rule).
export function safeReturnPath(value) {
  if (typeof value !== "string" || value.length === 0) return "/";
  if (value[0] !== "/" || value[1] === "/" || value[1] === "\\") return "/";
  if (/[\\<>\s\u0000-\u001f\u007f]/.test(value)) return "/";
  return value;
}

// A product's page shell: shell(title, mainHtml, { kind, status, code })
// answers the whole document in the product's look. title is plain text
// (the shell escapes it); mainHtml is the kit's escaped <main>. kind is
// one of start, fresh, link_sent, signed_out, refusal; code is the
// refusal code. With no shell, the kit's bare page.
export function shellOf(shell) {
  if (shell === undefined || shell === null) return (title, mainHtml) => htmlPage(title, mainHtml);
  if (typeof shell !== "function") throw new Error("page shell: pass a function shell(title, mainHtml, { kind, status, code })");
  return shell;
}

export function htmlPage(title, bodyHtml) {
  return "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    `<title>${escapeHtml(title)}</title></head><body>${bodyHtml}</body></html>`;
}

export function htmlResponse(html, status = 200, headers = {}) {
  const h = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers });
  return new Response(html, { status, headers: h });
}

export function readCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
