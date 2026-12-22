/**
 * Visitor session id. docs/08 § Features: "persistent session via `_cn_sid` cookie +
 * localStorage".
 *
 * Both, because neither alone survives: a cookie is lost when the customer's site is
 * served from a different subdomain than the page that created it, and localStorage is
 * unavailable in a third-party iframe and in Safari's private mode. Whichever is readable
 * wins, and the value is written back to both so they converge.
 *
 * The id is a random opaque string, not an identifier: it says "the same browser" and
 * nothing else. docs/16 § Privacy treats it as personal data all the same, which is why it
 * is a first-party cookie on the customer's own domain and expires.
 */
const KEY = '_cn_sid';
const DAYS = 180;

function readCookie(doc: Document, name: string): string | null {
  for (const part of doc.cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

function writeCookie(doc: Document, name: string, value: string): void {
  const expires = new Date(Date.now() + DAYS * 86_400_000).toUTCString();
  const secure = doc.location.protocol === 'https:' ? '; secure' : '';
  doc.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${String(DAYS * 86_400)}; expires=${expires}; samesite=lax${secure}`;
}

function randomId(target: Window): string {
  const crypto = target.crypto;
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto?.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  // No crypto at all is a very old browser; the id only needs to be unlikely to collide.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** A namespaced key, so two bots on one page do not share a conversation. */
function storageKey(botId: string): string {
  return `${KEY}:${botId}`;
}

export function visitorSessionId(target: Window, botId: string): string {
  const doc = target.document;
  let stored: string | null = null;

  try {
    stored = target.localStorage.getItem(storageKey(botId));
  } catch {
    // Storage disabled: fall through to the cookie.
  }
  stored ??= readCookie(doc, storageKey(botId));

  const sid = stored ?? randomId(target);

  try {
    target.localStorage.setItem(storageKey(botId), sid);
  } catch {
    // Nothing to do; the cookie below is the fallback.
  }
  writeCookie(doc, storageKey(botId), sid);

  return sid;
}

/** Forgets this visitor's conversation. `$cn.push(["do", "session:reset"])`. */
export function resetVisitorSession(target: Window, botId: string): void {
  try {
    target.localStorage.removeItem(storageKey(botId));
  } catch {
    // Ignored, as above.
  }
  target.document.cookie = `${storageKey(botId)}=; path=/; max-age=0`;
}
