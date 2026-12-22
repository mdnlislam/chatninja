/**
 * Loader `cn.js`. docs/08 § Embed.
 *
 * Under 8 KB and checked in CI (W4), because it is the only script the customer's page
 * waits on. Its whole job is:
 *
 *   1. install `$cn` synchronously, so calls made before the widget boots are queued (W3);
 *   2. paint the launcher (docs/08 § Performance: first paint under 100 ms);
 *   3. fetch the bot's public config;
 *   4. load `chat.js` on first open, or after a 5 s idle prefetch — whichever comes first.
 *
 * The API and bundle origins are derived from this script's own `src`, not hardcoded, so a
 * self-hosted deployment and a staging CDN work without a rebuild.
 */
import { mountLauncher, type LauncherHandle } from './launcher';
import { bootSdk, installQueue, emptyState, type SdkState, type WidgetHost } from './sdk';
import type { ChatHandle, ChatMountOptions, WidgetConfig } from './types';

const PREFETCH_DELAY_MS = 5000;

/**
 * The URL this script was served from; everything else is resolved against it.
 *
 * `currentScript` is null inside a module and after an async DOM insertion, so the fallback
 * is a query for our own tag — which is also how a second copy of the loader on one page
 * finds the same base.
 */
function selfSrc(doc: Document): string {
  const current = doc.currentScript;
  if (current instanceof HTMLScriptElement && current.src !== '') return current.src;
  const found = doc.querySelector<HTMLScriptElement>('script[src*="/widget/"]');
  return found?.src ?? doc.location.href;
}

function resolveOrigins(doc: Document): { bundleBase: string; apiUrl: string } {
  const src = selfSrc(doc);
  try {
    const url = new URL(src);
    return {
      bundleBase: src.slice(0, src.lastIndexOf('/') + 1),
      // `?api=` is set explicitly when the CDN and the API are different hosts, which they
      // are in production (cdn.chatninja.ai vs app.chatninja.ai) and are not in dev.
      apiUrl: url.searchParams.get('api') ?? `${url.protocol}//${url.host}`,
    };
  } catch {
    // A relative src: same origin, and the bundles sit where the snippet says they do.
    return { bundleBase: '/widget/v1/', apiUrl: '' };
  }
}

function readBotId(target: Window): string | null {
  if (typeof target.CN_BOT_ID === 'string' && target.CN_BOT_ID !== '') return target.CN_BOT_ID;
  const script = target.document.currentScript;
  if (script instanceof HTMLScriptElement) {
    const attribute = script.getAttribute('data-bot-id');
    if (attribute !== null && attribute !== '') return attribute;
  }
  return null;
}

function loadChatBundle(doc: Document, bundleBase: string): Promise<void> {
  if (typeof window.__cnMountChat === 'function') return Promise.resolve();

  const existing = doc.querySelector<HTMLScriptElement>('script[data-cn-chat]');
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('chat bundle failed')), {
        once: true,
      });
    });
  }

  return new Promise((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = `${bundleBase}chat.js`;
    script.async = true;
    script.setAttribute('data-cn-chat', '');
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => reject(new Error('chat bundle failed')), { once: true });
    doc.head.appendChild(script);
  });
}

function start(target: Window): void {
  installQueue(target);

  const boot = (): void => {
    const doc = target.document;
    const botId = readBotId(target);
    if (botId === null) {
      // Nothing to show, and nothing to say: a visitor must never see our error text (W5).
      return;
    }

    const { bundleBase, apiUrl } = resolveOrigins(doc);
    const state: SdkState = emptyState();
    let config: WidgetConfig | null = null;
    let chat: ChatHandle | null = null;
    let launcher: LauncherHandle | null = null;
    let unread = 0;
    let pendingOpen = false;

    const emit = (event: string, payload?: unknown): void => {
      const handler = (target.$cn as { emit?: (name: string, data?: unknown) => void } | undefined)
        ?.emit;
      if (typeof handler === 'function') handler(event, payload);
    };

    const mountPanel = (): void => {
      if (chat !== null || config === null || launcher === null) return;
      const mount = target.__cnMountChat;
      if (typeof mount !== 'function') return;

      const options: ChatMountOptions = {
        root: launcher.root,
        container: launcher.panelContainer,
        botId,
        apiUrl,
        config,
        overrides: state.config,
        user: state.user,
        onEvent: emit,
        onClose: () => {
          launcher?.setOpened(false);
          state.opened = false;
          emit('chat:closed');
        },
        onUnread: (count: number) => {
          unread = count;
          launcher?.setUnread(count);
        },
      };
      chat = mount(options);
    };

    const openPanel = (): void => {
      if (config === null) {
        // The config request is still in flight; open as soon as it lands.
        pendingOpen = true;
        return;
      }
      launcher?.setOpened(true);
      state.opened = true;
      unread = 0;
      void loadChatBundle(doc, bundleBase).then(() => {
        mountPanel();
        chat?.focus();
      });
    };

    const host: WidgetHost = {
      open: openPanel,
      close: () => {
        launcher?.setOpened(false);
        state.opened = false;
      },
      toggle: () => {
        if (launcher?.isOpened() === true) host.close();
        else host.open();
      },
      show: () => launcher?.setVisible(true),
      hide: () => launcher?.setVisible(false),
      send: (_kind: string, text: string) => {
        openPanel();
        void loadChatBundle(doc, bundleBase).then(() => {
          mountPanel();
          chat?.send(text);
        });
      },
      showMessage: (_kind: string, text: string) => {
        void loadChatBundle(doc, bundleBase).then(() => {
          mountPanel();
          chat?.showMessage(text);
          if (launcher?.isOpened() !== true) launcher?.setUnread(++unread);
        });
      },
    };

    launcher = mountLauncher(target, {
      onToggle: (opened) => {
        state.opened = opened;
        if (opened) openPanel();
        else emit('chat:closed');
      },
    });

    bootSdk(target, host, state);

    /*
     * The config request decides whether the widget exists at all: a 403 means this origin
     * is not on the bot's allow-list, and W5 requires the visitor to see nothing — not an
     * error, not a launcher. So the launcher is removed rather than left in a broken state.
     */
    fetch(`${apiUrl}/api/v1/chat/config?botId=${encodeURIComponent(botId)}`, {
      credentials: 'omit',
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('blocked'))))
      .then((body: { config: WidgetConfig }) => {
        config = body.config;
        launcher?.applyTheme(config.theme);
        emit('session:loaded');
        if (pendingOpen) openPanel();
      })
      .catch(() => {
        launcher?.setVisible(false);
      });

    // docs/08 § Embed: a 5 s idle prefetch, so the first open is instant. `requestIdleCallback`
    // where it exists, because this must never compete with the customer's own work.
    // A returning visitor's panel is also mounted, closed, so a reply can light the badge.
    const prefetch = (): void => {
      void loadChatBundle(doc, bundleBase)
        .then(() => {
          if (target.localStorage.getItem(`_cn_sid:${botId}`)) mountPanel();
        })
        .catch(() => undefined);
    };
    const idle = (target as { requestIdleCallback?: (callback: () => void) => void })
      .requestIdleCallback;
    target.setTimeout(
      () => (typeof idle === 'function' ? idle(prefetch) : prefetch()),
      PREFETCH_DELAY_MS,
    );
  };

  if (target.document.body) boot();
  else target.document.addEventListener('DOMContentLoaded', boot, { once: true });
}

export { bootSdk, installQueue } from './sdk';
export type { CnSdk, QueuedCall, SdkState, WidgetHost } from './sdk';

if (typeof window !== 'undefined') start(window);
