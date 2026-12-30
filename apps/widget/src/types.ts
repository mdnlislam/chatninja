/**
 * The contract between the loader and the lazily-loaded chat bundle.
 *
 * It lives in its own module because both bundles import it and neither may import the
 * other: the loader must not pull Preact into its 8 KB budget, and the chat bundle must not
 * re-run the loader's boot. Types erase at build time, so this file costs nothing in either.
 */

import type { UploadPolicy } from '@chatninja/shared/attachments';

/** docs/08 § Rendering and § Embed, as served by GET /api/v1/chat/config. */
export interface WidgetTheme {
  accent: string;
  mode: 'auto' | 'light' | 'dark';
  position: 'bottom-right' | 'bottom-left';
  offsetX: number;
  offsetY: number;
  launcher: 'circle' | 'pill';
  launcherLabel: string;
  zIndex: number;
  hideOnMobile: boolean;
}

export interface WidgetConfig {
  botId: string;
  name: string;
  welcome: string;
  persona: { name: string; avatarUrl: string };
  badgeVisible: boolean;
  contactFormEnabled: boolean;
  replyPromise: string;
  language: string;
  /** What may be attached. Null or absent hides the attach button. */
  uploads?: UploadPolicy | null;
  theme: WidgetTheme;
}

/** What the loader hands the chat bundle when it mounts. */
export interface ChatMountOptions {
  root: ShadowRoot;
  container: HTMLElement;
  botId: string;
  apiUrl: string;
  config: WidgetConfig;
  /** Overrides applied from `$cn.push(["config", …])` before boot. */
  overrides: Record<string, unknown>;
  /** Visitor attributes set with `$cn.push(["set", "user:…", …])`. */
  user: Record<string, unknown>;
  onEvent: (event: string, payload?: unknown) => void;
  onClose: () => void;
  /** Rings the launcher's unread badge while the panel is closed. */
  onUnread: (count: number) => void;
}

export interface ChatHandle {
  send: (text: string) => void;
  showMessage: (text: string) => void;
  /** Called when the panel becomes visible, so unread can be cleared and focus moved. */
  focus: () => void;
  destroy: () => void;
}

declare global {
  interface Window {
    /** Set by chat.js once it has loaded; the loader calls it to mount the panel. */
    __cnMountChat?: (options: ChatMountOptions) => ChatHandle;
  }
}
