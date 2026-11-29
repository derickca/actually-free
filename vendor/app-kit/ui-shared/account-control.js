// app-kit ui-shared (spec 02 "ui-shared/"): the account control's menu
// and focus behaviour, which ui-memberspark and ui-local both use. It
// imports nothing, so an app serves this file to the page as it is, or
// bundles it.
//
// The control is found by its data attributes, never by a class, so
// each look styles it as it likes:
//
//   <div data-ak-ui data-ak-account>
//     <button type="button" data-ak-account-button aria-expanded="false" aria-controls="m">…</button>
//     <ul id="m" data-ak-account-menu hidden>…</ul>
//   </div>
//
// The button opens and closes the menu and aria-expanded says which.
// Escape closes it and gives focus back to the button. Focus leaving
// the control, or a click outside it, closes it. The menu follows its
// button in the page, so Tab walks into it in order; nothing here
// traps or reorders focus.

const WIRED = new WeakMap();

export function wireAccountControl(root) {
  if (WIRED.has(root)) return null;
  const button = root.querySelector("[data-ak-account-button]");
  const menu = root.querySelector("[data-ak-account-menu]");
  if (!button || !menu) return null;
  const doc = root.ownerDocument;

  const isOpen = () => button.getAttribute("aria-expanded") === "true";
  function set(open) {
    button.setAttribute("aria-expanded", open ? "true" : "false");
    menu.hidden = !open;
  }
  function open() { set(true); }
  function close({ focus = false } = {}) {
    set(false);
    if (focus) button.focus();
  }

  const onClick = () => set(!isOpen());
  const onKey = (e) => {
    if (e.key === "Escape" && isOpen()) { e.preventDefault(); close({ focus: true }); }
  };
  const onFocusOut = (e) => {
    if (isOpen() && !root.contains(e.relatedTarget)) close();
  };
  const onDocClick = (e) => {
    if (isOpen() && !root.contains(e.target)) close();
  };
  button.addEventListener("click", onClick);
  root.addEventListener("keydown", onKey);
  root.addEventListener("focusout", onFocusOut);
  doc.addEventListener("click", onDocClick);

  function destroy() {
    button.removeEventListener("click", onClick);
    root.removeEventListener("keydown", onKey);
    root.removeEventListener("focusout", onFocusOut);
    doc.removeEventListener("click", onDocClick);
    WIRED.delete(root);
  }
  const handle = { root, open, close, destroy };
  WIRED.set(root, handle);
  return handle;
}

// Wires every account control in the document not wired already, and
// returns a handle for each one it wired.
export function wireAccountControls(doc) {
  const out = [];
  for (const root of doc.querySelectorAll("[data-ak-account]")) {
    const handle = wireAccountControl(root);
    if (handle) out.push(handle);
  }
  return out;
}

// app-kit #100 (#98): the signed-out control's own click is the
// sign-in, so no page stands between the person and MemberSpark.
//
//   <a href="/sign-in" data-ak-ui data-ak-account-signin>…</a>
//
// The link is the app's full-page sign-in road. A plain click calls
// signIn(control) from the click itself, so a pop-up it opens rides
// that gesture. The browser kit's answer says which road it took: a
// pop-up keeps the page; a redirect (pop-ups cannot work here, or were
// blocked) sends the page there at once. A sign-in that throws or
// answers nothing leaves the link to be followed, and a modified or
// middle click is the browser's, as a link's always is.
const SIGNIN_WIRED = new WeakMap();

export function wireSignInControl(el, { signIn, go } = {}) {
  if (typeof signIn !== "function") throw new Error("wireSignInControl needs signIn: the app's sign-in, called from the click");
  if (SIGNIN_WIRED.has(el)) return null;
  const goTo = typeof go === "function" ? go : (url) => el.ownerDocument.defaultView.location.assign(url);
  const onClick = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    let answer;
    try { answer = signIn(el); } catch { return; }
    if (!answer || (answer.mode !== "popup" && !(answer.mode === "redirect" && answer.url))) return;
    e.preventDefault();
    if (answer.mode === "redirect") goTo(answer.url);
  };
  el.addEventListener("click", onClick);
  function destroy() {
    el.removeEventListener("click", onClick);
    SIGNIN_WIRED.delete(el);
  }
  const handle = { root: el, destroy };
  SIGNIN_WIRED.set(el, handle);
  return handle;
}

// Wires every signed-out control in the document not wired already,
// and returns a handle for each one it wired.
export function wireSignInControls(doc, options) {
  const out = [];
  for (const el of doc.querySelectorAll("[data-ak-account-signin]")) {
    const handle = wireSignInControl(el, options);
    if (handle) out.push(handle);
  }
  return out;
}

// For motion a script drives (a timer, a pop): true when the person
// asked for reduced motion. The stylesheet stops CSS motion itself.
export function prefersReducedMotion(win) {
  return !!(win && typeof win.matchMedia === "function" && win.matchMedia("(prefers-reduced-motion: reduce)").matches);
}
