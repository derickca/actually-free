// app-kit services: the one escape. services stands alone, so an app with
// no sign-in copies this folder and nothing else.
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
