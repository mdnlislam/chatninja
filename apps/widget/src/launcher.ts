/**
 * The launcher and the shadow host. docs/08 § Rendering.
 *
 * Everything in this file is in the loader's 8 KB budget, so it uses no framework: a
 * template string, one <button>, and hand-written class toggles. The panel it opens is
 * mounted by the lazily-loaded chat bundle.
 *
 * `:host { all: initial }` is the isolation that makes the widget safe on an unknown page —
 * without it the customer's `line-height`, `font-size` and `color` inherit straight through
 * the shadow boundary, because those properties are inherited and shadow DOM does not stop
 * inheritance.
 */
import type { WidgetTheme } from './types';

const HOST_TAG = 'cn-widget';

export interface LauncherHooks {
  onToggle: (opened: boolean) => void;
}

export interface LauncherHandle {
  root: ShadowRoot;
  panelContainer: HTMLElement;
  setOpened: (opened: boolean) => void;
  isOpened: () => boolean;
  setVisible: (visible: boolean) => void;
  isVisible: () => boolean;
  setUnread: (count: number) => void;
  applyTheme: (theme: WidgetTheme) => void;
}

const LAUNCHER_STYLES = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
.cn-launcher {
  position: fixed;
  z-index: var(--cn-z, 2147483000);
  bottom: var(--cn-offset-y, 20px);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 56px;
  min-width: 56px;
  padding: 0;
  border: 0;
  border-radius: 28px;
  background: var(--cn-accent, #4f46e5);
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 8px 24px rgb(15 23 42 / 0.18);
  transition: transform var(--cn-press, 100ms) cubic-bezier(0.2, 0, 0, 1);
}
.cn-launcher[data-position='bottom-right'] { right: var(--cn-offset-x, 20px); }
.cn-launcher[data-position='bottom-left'] { left: var(--cn-offset-x, 20px); }
.cn-launcher[data-shape='pill'] { padding: 0 20px; }
.cn-launcher:active { transform: scale(0.96); }
.cn-launcher:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
.cn-launcher[hidden] { display: none; }
.cn-launcher-icon { display: inline-flex; width: 56px; justify-content: center; font-size: 22px; }
.cn-launcher[data-shape='pill'] .cn-launcher-icon { width: auto; }
.cn-unread {
  position: absolute;
  top: -2px;
  inset-inline-end: -2px;
  min-width: 20px;
  height: 20px;
  border-radius: 10px;
  background: #d92d20;
  color: #fff;
  font-size: 11px;
  line-height: 20px;
  text-align: center;
  padding: 0 5px;
}
.cn-unread[hidden] { display: none; }
@media (max-width: 640px) {
  .cn-launcher[data-hide-mobile='true'] { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .cn-launcher { transition: none; box-shadow: none; }
}
`;

export function mountLauncher(target: Window, hooks: LauncherHooks): LauncherHandle {
  const doc = target.document;
  let opened = false;
  let visible = true;

  let host = doc.querySelector(HOST_TAG);
  if (!host) {
    host = doc.createElement(HOST_TAG);
    doc.body.appendChild(host);
  }
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>${LAUNCHER_STYLES}</style>
    <button type="button" class="cn-launcher" aria-label="Open chat" aria-expanded="false" aria-haspopup="dialog">
      <span class="cn-launcher-icon" aria-hidden="true">💬</span>
      <span class="cn-launcher-label"></span>
      <span class="cn-unread" hidden></span>
    </button>
  `;

  const button = root.querySelector('button')!;
  const label = root.querySelector('.cn-launcher-label')!;
  const unread = root.querySelector('.cn-unread')!;

  const panelContainer = doc.createElement('div');
  panelContainer.setAttribute('role', 'dialog');
  panelContainer.setAttribute('aria-label', 'Chat');
  panelContainer.hidden = true;
  root.appendChild(panelContainer);

  const handle: LauncherHandle = {
    root,
    panelContainer,
    isOpened: () => opened,
    isVisible: () => visible,
    setOpened: (next: boolean) => {
      opened = next;
      panelContainer.hidden = !next;
      button.setAttribute('aria-expanded', next ? 'true' : 'false');
      button.setAttribute('aria-label', next ? 'Close chat' : 'Open chat');
      if (next) handle.setUnread(0);
    },
    setVisible: (next: boolean) => {
      visible = next;
      button.hidden = !next;
      if (!next) handle.setOpened(false);
    },
    setUnread: (count: number) => {
      unread.textContent = count > 9 ? '9+' : String(count);
      (unread as HTMLElement).hidden = count <= 0;
    },
    applyTheme: (theme: WidgetTheme) => {
      const style = button as HTMLElement;
      style.dataset['position'] = theme.position;
      style.dataset['shape'] = theme.launcher;
      style.dataset['hideMobile'] = theme.hideOnMobile ? 'true' : 'false';
      style.style.setProperty('--cn-accent', theme.accent);
      style.style.setProperty('--cn-z', String(theme.zIndex));
      style.style.setProperty('--cn-offset-x', `${String(theme.offsetX)}px`);
      style.style.setProperty('--cn-offset-y', `${String(theme.offsetY)}px`);
      label.textContent = theme.launcher === 'pill' ? theme.launcherLabel : '';
      panelContainer.style.setProperty('--cn-z', String(theme.zIndex));
    },
  };

  button.addEventListener('click', () => {
    if (!visible) return;
    handle.setOpened(!opened);
    hooks.onToggle(opened);
  });

  return handle;
}
