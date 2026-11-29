// app-kit ui-memberspark: the signed-out Account control's styles
// (MS-LOOK-9, -11, -12). Put after ui-shared's UI_SHARED_CSS, which
// stops the pop's transition and the nudge under reduced motion. The
// family tokens are used where the page has them.
export const UI_MEMBERSPARK_ACCOUNT_CSS = `.ms-account {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  color: inherit;
}
.ms-account > svg {
  display: block;
  width: 20px;
  height: 20px;
}
.ms-account__pop {
  position: absolute;
  right: calc(100% + 4px);
  top: 50%;
  transform: translateY(-50%) scale(0.85);
  transform-origin: right center;
  padding: 2px 9px;
  border-radius: var(--ms-radius-pill, 999px);
  background: var(--ms-color-text, CanvasText);
  color: var(--ms-color-surface, Canvas);
  font-size: 0.78rem;
  font-weight: var(--ms-type-weight-medium, 500);
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.16s ease;
}
.ms-account:hover .ms-account__pop,
.ms-account:focus-visible .ms-account__pop,
.ms-account:active .ms-account__pop,
.ms-account--nudge .ms-account__pop {
  opacity: 1;
  transform: translateY(-50%) scale(1);
}
@keyframes ms-account-nudge {
  0%, 100% { transform: translateX(0) rotate(0deg); }
  20% { transform: translateX(-2px) rotate(-4deg); }
  45% { transform: translateX(2px) rotate(3deg); }
  70% { transform: translateX(-1px) rotate(-2deg); }
}
.ms-account--nudge {
  animation: ms-account-nudge 0.55s ease-in-out 2;
}
`;
