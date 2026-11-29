// app-kit ui-shared: the one small stylesheet, for the shared
// behaviours only (spec 02). A hidden menu stays hidden whatever the
// app's own styles say, focus shows, and under prefers-reduced-motion
// every kit motion stops (Site Standards Part 2). Every kit piece
// carries data-ak-ui, so the rule reaches each one and nothing of the
// app's. The look's own stylesheet comes after this one.
export const UI_SHARED_CSS = `[data-ak-account-menu][hidden] { display: none !important; }
[data-ak-account] :focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  [data-ak-ui], [data-ak-ui] *, [data-ak-ui] *::before, [data-ak-ui] *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
}
`;
