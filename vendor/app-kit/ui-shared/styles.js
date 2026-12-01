// app-kit ui-shared: the one small stylesheet, for the shared
// behaviours only (spec 02). A hidden menu stays hidden whatever the
// app's own styles say, focus shows, and under prefers-reduced-motion
// every kit motion stops (Site Standards Part 2). Every kit piece
// carries data-ak-ui, so the rule reaches each one and nothing of the
// app's. The look's own stylesheet comes after this one.
export const UI_SHARED_CSS = `[data-ak-account-menu][hidden] { display: none !important; }
/* app-kit #163: the menu's own styles. A small panel under the icon, right-aligned to it,
   above the page; no bullets; 44 px rows; the look's surface, edge and text (its custom
   properties, else the page's own colours, light or dark). */
[data-ak-account] { position: relative; }
[data-ak-account-menu] {
  position: absolute;
  top: 100%;
  right: 0;
  z-index: 1000;
  box-sizing: border-box;
  min-width: 10rem;
  max-width: calc(100vw - 16px);
  margin: 4px 0 0;
  padding: 4px 0;
  list-style: none;
  color-scheme: light dark;
  background: var(--surface, Canvas);
  color: var(--text, CanvasText);
  border: 1px solid var(--border, currentColor);
  border-radius: 8px;
}
[data-ak-account-menu] > li { margin: 0; padding: 0; list-style: none; }
[data-ak-account-menu] > li > a {
  display: flex;
  align-items: center;
  box-sizing: border-box;
  min-height: 44px;
  padding: 0 16px;
  color: inherit;
  text-decoration: none;
}
[data-ak-account] :focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  [data-ak-ui], [data-ak-ui] *, [data-ak-ui] *::before, [data-ak-ui] *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
}
`;
