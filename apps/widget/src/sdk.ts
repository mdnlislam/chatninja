/**
 * `$cn` queue SDK. docs/08-widget-sdk.md.
 *
 * `push` is always safe: calls made before boot are queued and replayed.
 * `is` / `get` throw until boot, which is W3.
 */
export type QueuedCall = unknown[];

export interface CnSdk {
  push: (call: QueuedCall) => void;
  is: (flag: string) => boolean;
  get: (key: string) => unknown;
  /**
   * Dispatches to handlers registered with `["on", event, fn]`. The widget calls it; a
   * customer's page has no reason to, but nothing is gained by hiding it either.
   */
  emit?: (event: string, payload?: unknown) => void;
  q?: QueuedCall[];
}

export interface WidgetHost {
  open: () => void;
  close: () => void;
  toggle: () => void;
  show: () => void;
  hide: () => void;
  send: (kind: string, text: string) => void;
  showMessage: (kind: string, text: string) => void;
}

export interface SdkState {
  opened: boolean;
  visible: boolean;
  muted: boolean;
  identifier: string | null;
  user: Record<string, unknown>;
  session: Record<string, unknown>;
  config: Record<string, unknown>;
}

declare global {
  interface Window {
    $cn?: CnSdk;
    CN_BOT_ID?: string;
  }
}

const NOT_READY = '$cn is not ready yet. Queue work with $cn.push([...]) and wait for CN_READY.';

type Listener = (...args: unknown[]) => void;

export function emptyState(): SdkState {
  return {
    opened: false,
    visible: true,
    muted: false,
    identifier: null,
    user: {},
    session: {},
    config: {},
  };
}

export function installQueue(target: Window): CnSdk {
  const existing = target.$cn;
  const queued: QueuedCall[] = existing?.q ? [...existing.q] : [];
  if (typeof existing?.push === 'function' && existing.q === undefined) {
    // A real SDK is already installed.
    return existing;
  }

  const sdk: CnSdk = {
    q: queued,
    push: (call: QueuedCall) => {
      queued.push(call);
    },
    is: () => {
      throw new Error(NOT_READY);
    },
    get: () => {
      throw new Error(NOT_READY);
    },
  };
  target.$cn = sdk;
  return sdk;
}

export function bootSdk(target: Window, host: WidgetHost, state: SdkState = emptyState()): CnSdk {
  const pending = target.$cn?.q ?? [];
  const listeners = new Map<string, Listener[]>();

  const emit = (event: string, ...args: unknown[]): void => {
    for (const listener of listeners.get(event) ?? []) listener(...args);
  };

  const run = (call: QueuedCall): void => {
    const [kind, name, payload] = call;
    if (kind === 'on' && typeof name === 'string' && typeof payload === 'function') {
      const list = listeners.get(name) ?? [];
      list.push(payload as Listener);
      listeners.set(name, list);
      return;
    }
    if (kind === 'set' && typeof name === 'string') {
      if (name.startsWith('user:')) {
        state.user[name.slice(5)] = payload;
        /*
         * docs/08 § Identity: `["set", "user:email", [email, hmacHex]]`. The tuple form is
         * a *verified* identity — the customer computed the HMAC server-side under the
         * account's identity secret. A bare string is the same claim, unverified. The
         * widget stores both the same way and lets the server decide, because a client
         * cannot verify its own signature and pretending otherwise would be theatre.
         */
        if (name === 'user:email' && Array.isArray(payload)) {
          state.identifier = String(payload[0] ?? '');
        } else if (name === 'user:email' && typeof payload === 'string') {
          state.identifier = payload;
        }
      } else if (name.startsWith('session:')) {
        if (name === 'session:data' && payload && typeof payload === 'object') {
          Object.assign(state.session, payload);
        } else {
          state.session[name.slice(8)] = payload;
        }
      }
      return;
    }
    if (kind === 'config' && typeof name === 'string') {
      state.config[name] = payload;
      if (name === 'sound:mute') state.muted = payload === true;
      return;
    }
    if (kind !== 'do' || typeof name !== 'string') return;
    if (name === 'chat:open' || name === 'chat:show') {
      if (name === 'chat:show') {
        state.visible = true;
        host.show();
      } else {
        state.opened = true;
        state.visible = true;
        host.open();
        emit('chat:opened');
      }
      return;
    }
    if (name === 'chat:close') {
      state.opened = false;
      host.close();
      emit('chat:closed');
      return;
    }
    if (name === 'chat:toggle') {
      if (state.opened) run(['do', 'chat:close']);
      else run(['do', 'chat:open']);
      return;
    }
    if (name === 'chat:hide') {
      state.visible = false;
      host.hide();
      return;
    }
    if (name === 'message:send' && Array.isArray(payload)) {
      host.send(String(payload[0] ?? 'text'), String(payload[1] ?? ''));
      return;
    }
    if (name === 'message:show' && Array.isArray(payload)) {
      host.showMessage(String(payload[0] ?? 'text'), String(payload[1] ?? ''));
    }
  };

  const sdk: CnSdk = {
    push: (call: QueuedCall) => {
      run(call);
    },
    emit,
    is: (flag: string) => {
      if (flag === 'chat:opened') return state.opened;
      if (flag === 'chat:visible') return state.visible;
      if (flag === 'chat:muted') return state.muted;
      throw new Error(`Unknown $cn.is flag: ${flag}`);
    },
    get: (key: string) => {
      if (key === 'session:identifier') return state.identifier;
      if (key === 'session:data') return state.session;
      if (key === 'config') return state.config;
      if (key.startsWith('user:')) return state.user[key.slice(5)];
      throw new Error(`Unknown $cn.get key: ${key}`);
    },
  };

  target.$cn = sdk;
  for (const call of pending) run(call);
  emit('session:loaded');
  return sdk;
}

export { NOT_READY };
