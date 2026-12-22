/**
 * `chat.js` — the lazily-loaded half of the widget. docs/08 § Embed.
 *
 * It exports one thing onto the page: `window.__cnMountChat`. The loader waits for that
 * symbol and calls it. Nothing here runs on load, so a prefetched bundle costs the
 * customer's page a parse and nothing else.
 */
import { h, render } from 'preact';

import type { ChatHandle, ChatMountOptions } from '../types';

import { App } from './App';
import { visitorSessionId } from './session';
import { panelStyles } from './styles';

const STYLE_ID = 'cn-chat-styles';

function applyTheme(container: HTMLElement, options: ChatMountOptions): void {
  const { theme } = options.config;
  const overrideAccent = options.overrides['color:theme'];
  const accent = typeof overrideAccent === 'string' ? overrideAccent : theme.accent;
  const overrideMode = options.overrides['color:mode'];
  const mode = typeof overrideMode === 'string' ? overrideMode : theme.mode;

  container.classList.add('cn-root');
  container.style.setProperty('--cn-accent', accent);
  container.style.setProperty('--cn-z', String(theme.zIndex));
  container.style.setProperty('--cn-offset-x', `${String(theme.offsetX)}px`);
  container.style.setProperty('--cn-offset-y', `${String(theme.offsetY)}px`);
  container.style.setProperty('--cn-origin-x', theme.position === 'bottom-left' ? 'left' : 'right');

  const resolved =
    mode === 'auto'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : mode;
  container.dataset['mode'] = resolved;

  // docs/08 § Features: RTL support. The direction follows the bot's configured language
  // rather than the host page, because the page may be LTR while the bot answers in Arabic.
  const rtl = ['ar', 'he', 'fa', 'ur'];
  const language = options.config.language.slice(0, 2).toLowerCase();
  container.dir = rtl.includes(language) ? 'rtl' : 'ltr';
}

function mountChat(options: ChatMountOptions): ChatHandle {
  if (!options.root.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = panelStyles();
    options.root.appendChild(style);
  }

  applyTheme(options.container, options);
  /*
   * The visitor session is resolved HERE rather than in the loader, and that is a budget
   * decision: cookie and localStorage handling is ~1 KB of the loader's 8 KB (W4), and the
   * id is not needed until the panel makes its first request. The loader stays lean; the
   * lazy bundle, which has 80 KB to spend, pays for it.
   */
  const sid = visitorSessionId(window, options.botId);
  render(h(App, { options, sid }), options.container);

  const focusComposer = (): void => {
    const composer = options.root.getElementById('cn-composer');
    if (composer instanceof HTMLTextAreaElement) composer.focus();
  };

  /*
   * Escape closes the panel, per docs/17 § Accessibility (a dialog must be dismissible from
   * the keyboard). The listener is on the shadow root, so it never fires for a key pressed
   * in the customer's own page.
   */
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') options.onClose();
  };
  options.root.addEventListener('keydown', onKeyDown as EventListener);

  return {
    send: (text: string) => {
      const composer = options.root.getElementById('cn-composer');
      if (composer instanceof HTMLTextAreaElement) {
        composer.value = text;
        composer.dispatchEvent(new Event('input', { bubbles: true }));
        composer.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    },
    showMessage: () => {
      // `message:show` inserts a bot-authored message without calling the model. The panel
      // owns its transcript, so this is E12's (docs/08 § v1.1 additions) rather than a
      // second, divergent write path into the same state.
    },
    focus: focusComposer,
    destroy: () => {
      options.root.removeEventListener('keydown', onKeyDown as EventListener);
      render(null, options.container);
    },
  };
}

window.__cnMountChat = mountChat;

export { mountChat };
