// app-kit signin-shared: the pop-up and phone guard, and the completion
// page (spec 01, "Guards").
//
// popupCanWorkHere(window) is MemberSpark #356's standard, as the
// MemberSpark kit runs it: a pop-up may open only where it can open AND
// its completion can reach the page that opened it. Each signal is read
// only where the window offers it; a window whose signals cannot be read
// abstains, and the pop-up road stands.
//   - an installed app (a standalone-class display mode, or iOS's
//     home-screen flag): full page
//   - an in-app web view (Android's "; wv)", or an iPhone-class browser
//     identity with no Safari in it): full page
//   - a phone tab (narrow width or a coarse pointer): full page
//
// completionPage() needs no inline script, so it works under a strict
// content-security policy (script-src 'self'). Its data rides in data-
// attributes, and COMPLETION_SCRIPT, served by the app at scriptSrc, reads
// them: it posts the word to a same-origin opener, closes the window when
// it is the kit's own pop-up, and otherwise goes on to returnTo. A page
// made with to: "parent" (a silent check's frame, app-kit #30) posts its
// word to the parent window instead, and neither closes nor moves: the
// frame is the parent's to remove.

import { escapeHtml, htmlPage, htmlResponse, safeReturnPath } from "./html.js";

export const POPUP_WINDOW_NAME = "app-kit-sign-in";
// The window names a completion page may close (app-kit #30): this kit's
// own, and the one the MemberSpark browser kit gives the pop-ups it opens
// for handle().
const KIT_WINDOW_NAMES = [POPUP_WINDOW_NAME, "memberspark-sign-in"];

export function popupCanWorkHere(win) {
  try {
    const nav = win.navigator || {};
    const ua = nav.userAgent || "";
    if (typeof win.matchMedia === "function") {
      for (const mode of ["standalone", "fullscreen", "minimal-ui", "window-controls-overlay"]) {
        if (win.matchMedia(`(display-mode: ${mode})`).matches) return false;
      }
      if (win.matchMedia("(max-width: 640px)").matches) return false;
      if (win.matchMedia("(pointer: coarse)").matches) return false;
    }
    if (nav.standalone === true) return false;
    if (ua.includes("; wv)")) return false;
    if (/(iPhone|iPod|iPad)/.test(ua) && !/Safari/.test(ua)) return false;
  } catch {
    // A window whose signals cannot be read abstains.
  }
  return true;
}

export const COMPLETION_SCRIPT =
  "(function(){var el=document.getElementById(\"completion\");if(!el)return;" +
  "var d=el.dataset,word={type:d.type,returnTo:d.returnTo};" +
  "if(d.to===\"parent\"){try{if(window.parent&&window.parent!==window){window.parent.postMessage(word,window.location.origin);}}catch(e){}return;}" +
  "try{if(window.opener){window.opener.postMessage(word,window.location.origin);}}catch(e){}" +
  "var own=false;" +
  "try{own=" + JSON.stringify(KIT_WINDOW_NAMES) + ".indexOf(window.name)>=0" +
  "&&!!window.opener&&window.opener.location.origin===window.location.origin;}catch(e){}" +
  "if(own){window.close();}else{window.location.replace(word.returnTo);}})();";

export function completionScriptResponse() {
  return new Response(COMPLETION_SCRIPT, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
  });
}

export function completionPage({ type, returnTo, title, scriptSrc, to = "opener", headers = {} }) {
  if (to !== "opener" && to !== "parent") throw new Error(`completionPage: to must be "opener" or "parent", not "${to}"`);
  const path = safeReturnPath(returnTo);
  const body =
    `<p id="completion" data-type="${escapeHtml(type)}" data-return-to="${escapeHtml(path)}" data-to="${to}">${escapeHtml(title)}</p>` +
    `<p><a href="${escapeHtml(path)}">Continue</a></p>` +
    `<script src="${escapeHtml(scriptSrc)}"></script>`;
  return htmlResponse(htmlPage(title, body), 200, headers);
}
