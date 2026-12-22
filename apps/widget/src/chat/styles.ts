/**
 * The panel's stylesheet, as a string injected into the shadow root.
 *
 * Shadow DOM is what makes this safe to drop onto any page: nothing here escapes, and
 * nothing on the host page reaches in. `:host { all: initial }` in the loader closes the
 * one remaining leak, which is inherited properties.
 *
 * Values come from docs/17 § Design system — 4px grid, radius 6/8/12/16, type scale, enter
 * 200 ms / exit 150 ms on cubic-bezier(0.2, 0, 0, 1) — restated rather than imported,
 * because packages/shared/tokens.css is a Tailwind `@theme` block and this bundle has no
 * build step that could resolve it. The accent is the only runtime value; it arrives as a
 * custom property from the bot's theme.
 */
export function panelStyles(): string {
  return `
:host { all: initial; }

*, *::before, *::after { box-sizing: border-box; }

.cn-root {
  --cn-radius-control: 6px;
  --cn-radius-card: 8px;
  --cn-radius-surface: 12px;
  --cn-radius-panel: 16px;
  --cn-ease: cubic-bezier(0.2, 0, 0, 1);
  --cn-enter: 200ms;
  --cn-exit: 150ms;

  --cn-bg: #ffffff;
  --cn-bg-subtle: #f7f7f8;
  --cn-fg: #1b1b1f;
  --cn-fg-muted: #5c5c66;
  --cn-border: #e4e4e8;
  --cn-bubble-visitor: var(--cn-accent);
  --cn-bubble-visitor-fg: #ffffff;

  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  font-size: 14px;
  line-height: 1.6;
  color: var(--cn-fg);
}

.cn-root[data-mode='dark'] {
  --cn-bg: #16161a;
  --cn-bg-subtle: #202026;
  --cn-fg: #f2f2f5;
  --cn-fg-muted: #a5a5b0;
  --cn-border: #2e2e36;
}

/* Panel ------------------------------------------------------------------- */

.cn-panel {
  position: fixed;
  z-index: var(--cn-z, 2147483000);
  display: flex;
  flex-direction: column;
  width: 380px;
  height: 640px;
  max-height: calc(100dvh - 40px);
  background: var(--cn-bg);
  border: 1px solid var(--cn-border);
  border-radius: var(--cn-radius-panel);
  box-shadow: 0 12px 40px rgb(15 23 42 / 0.18);
  overflow: hidden;
  /* docs/17 § Surfaces: the panel scales from the launcher's origin. */
  transform-origin: var(--cn-origin-x, right) bottom;
  animation: cn-enter var(--cn-enter) var(--cn-ease);
}

.cn-panel[data-position='bottom-right'] { right: var(--cn-offset-x, 20px); }
.cn-panel[data-position='bottom-left'] { left: var(--cn-offset-x, 20px); }
.cn-panel { bottom: calc(var(--cn-offset-y, 20px) + 72px); }

@keyframes cn-enter {
  from { opacity: 0; transform: scale(0.96) translateY(8px); }
  to { opacity: 1; transform: none; }
}

/* docs/08 § Rendering: full-screen sheet under 640px, respecting the safe areas. */
@media (max-width: 640px) {
  .cn-panel {
    inset: 0;
    width: 100%;
    height: 100dvh;
    max-height: 100dvh;
    border: 0;
    border-radius: 0;
    padding-bottom: env(safe-area-inset-bottom);
    padding-top: env(safe-area-inset-top);
  }
}

@media (prefers-reduced-motion: reduce) {
  .cn-panel { animation: none; }
  .cn-citations-body { transition: none; }
}

/* Header ------------------------------------------------------------------ */

.cn-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--cn-border);
  background: var(--cn-bg);
}

.cn-avatar {
  width: 32px;
  height: 32px;
  border-radius: 16px;
  object-fit: cover;
  background: var(--cn-accent);
  flex: none;
}

.cn-title { font-weight: 500; font-size: 14px; margin: 0; }
.cn-subtitle { color: var(--cn-fg-muted); font-size: 12px; margin: 0; }
.cn-header-spacer { flex: 1; }

.cn-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  min-width: 32px;
  border: 0;
  border-radius: var(--cn-radius-control);
  background: transparent;
  color: var(--cn-fg-muted);
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
}
.cn-icon-button:hover { background: var(--cn-bg-subtle); color: var(--cn-fg); }
.cn-icon-button:active { transform: scale(0.96); }

/* Messages ---------------------------------------------------------------- */

.cn-log {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--cn-bg);
}

.cn-row { display: flex; }
.cn-row[data-from='visitor'] { flex-direction: column; align-items: flex-end; }
.cn-bubble .cn-author { margin: 0 0 2px; font-size: 12px; color: var(--cn-fg-muted); }
.cn-retry {
  border: 0;
  background: transparent;
  color: var(--cn-fg);
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
  text-underline-offset: 2px;
  min-height: 32px;
  padding: 0 4px;
  cursor: pointer;
}

.cn-bubble {
  max-width: 85%;
  padding: 10px 12px;
  border-radius: var(--cn-radius-surface);
  background: var(--cn-bg-subtle);
  word-wrap: break-word;
  overflow-wrap: anywhere;
}
.cn-row[data-from='visitor'] .cn-bubble {
  background: var(--cn-bubble-visitor);
  color: var(--cn-bubble-visitor-fg);
}

.cn-bubble p { margin: 0 0 8px; }
.cn-bubble p:last-child { margin-bottom: 0; }
.cn-bubble ul, .cn-bubble ol { margin: 0 0 8px; padding-inline-start: 20px; }
.cn-bubble li { margin: 2px 0; }
.cn-bubble a { color: inherit; text-underline-offset: 2px; }
.cn-bubble code {
  font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12px;
  background: rgb(0 0 0 / 0.06);
  padding: 1px 4px;
  border-radius: 4px;
}
.cn-bubble pre {
  margin: 0 0 8px;
  padding: 10px;
  border-radius: var(--cn-radius-card);
  background: rgb(0 0 0 / 0.06);
  overflow-x: auto;
}
.cn-bubble pre code { background: none; padding: 0; }

/* docs/17 § Surfaces: a soft caret while text streams. */
.cn-caret {
  display: inline-block;
  width: 2px;
  height: 1em;
  margin-inline-start: 2px;
  vertical-align: text-bottom;
  background: currentColor;
  animation: cn-blink 1s steps(2, start) infinite;
}
@keyframes cn-blink { to { visibility: hidden; } }
@media (prefers-reduced-motion: reduce) { .cn-caret { animation: none; } }

.cn-typing { display: inline-flex; gap: 4px; padding: 4px 0; }
.cn-typing span {
  width: 6px; height: 6px; border-radius: 3px;
  background: var(--cn-fg-muted);
  animation: cn-bounce 1.2s var(--cn-ease) infinite;
}
.cn-typing span:nth-child(2) { animation-delay: 0.15s; }
.cn-typing span:nth-child(3) { animation-delay: 0.3s; }
@keyframes cn-bounce { 0%, 60%, 100% { opacity: 0.3; } 30% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .cn-typing span { animation: none; } }

/* Citations --------------------------------------------------------------- */

.cn-citations { margin-top: 8px; }
.cn-citations summary {
  cursor: pointer;
  font-size: 12px;
  color: var(--cn-fg-muted);
  list-style: none;
}
.cn-citations summary::-webkit-details-marker { display: none; }
.cn-citations ol { margin: 8px 0 0; padding-inline-start: 18px; font-size: 12px; }
.cn-citations li { margin: 4px 0; }
.cn-citations a { color: var(--cn-accent); }

/* Feedback ---------------------------------------------------------------- */

.cn-feedback { display: flex; gap: 4px; margin-top: 6px; }
.cn-feedback button {
  border: 0; background: transparent; cursor: pointer;
  font-size: 13px; line-height: 1;
  padding: 6px; border-radius: var(--cn-radius-control);
  color: var(--cn-fg-muted);
  min-width: 32px; min-height: 32px;
}
.cn-feedback button:hover { background: var(--cn-bg-subtle); }
.cn-feedback button[aria-pressed='true'] { color: var(--cn-accent); background: var(--cn-bg-subtle); }

/* Cards, chips, composer -------------------------------------------------- */

.cn-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.cn-chip {
  border: 1px solid var(--cn-border);
  background: var(--cn-bg);
  color: var(--cn-fg);
  border-radius: 999px;
  padding: 7px 12px;
  font-size: 13px;
  cursor: pointer;
  min-height: 34px;
}
.cn-chip:hover { background: var(--cn-bg-subtle); }
.cn-chip:active { transform: scale(0.96); }

.cn-card {
  border: 1px solid var(--cn-border);
  border-radius: var(--cn-radius-surface);
  padding: 14px;
  background: var(--cn-bg-subtle);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cn-card h3 { margin: 0; font-size: 14px; font-weight: 500; }
.cn-card p { margin: 0; font-size: 13px; color: var(--cn-fg-muted); }

.cn-field { display: flex; flex-direction: column; gap: 4px; }
.cn-field label { font-size: 12px; font-weight: 500; }
.cn-input {
  min-height: 40px;
  border: 1px solid var(--cn-border);
  border-radius: var(--cn-radius-control);
  padding: 8px 10px;
  font: inherit;
  font-size: 14px;
  color: var(--cn-fg);
  background: var(--cn-bg);
  width: 100%;
}
textarea.cn-input { resize: vertical; min-height: 64px; }

.cn-button {
  min-height: 40px;
  border: 0;
  border-radius: var(--cn-radius-control);
  background: var(--cn-accent);
  color: #fff;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  padding: 0 14px;
}
.cn-button:active { transform: scale(0.96); }
.cn-button:disabled { opacity: 0.6; cursor: default; transform: none; }
.cn-button-quiet {
  background: transparent;
  color: var(--cn-fg-muted);
  border: 1px solid var(--cn-border);
}

.cn-composer {
  display: flex;
  gap: 8px;
  align-items: flex-end;
  padding: 12px;
  border-top: 1px solid var(--cn-border);
  background: var(--cn-bg);
}
.cn-composer textarea {
  flex: 1;
  max-height: 120px;
  min-height: 40px;
  resize: none;
  overflow-y: auto;
}
.cn-send {
  width: 40px;
  min-width: 40px;
  height: 40px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.cn-badge {
  text-align: center;
  font-size: 11px;
  color: var(--cn-fg-muted);
  padding: 0 0 10px;
  background: var(--cn-bg);
}
.cn-badge a { color: inherit; }

.cn-error {
  margin: 0;
  font-size: 12px;
  color: #b42318;
  padding: 0 16px 8px;
}

.cn-status {
  position: absolute;
  width: 1px; height: 1px;
  margin: -1px; padding: 0;
  overflow: hidden; clip: rect(0 0 0 0);
  white-space: nowrap; border: 0;
}

:where(button, a, textarea, input, summary):focus-visible {
  outline: 2px solid var(--cn-accent);
  outline-offset: 2px;
}
`;
}
