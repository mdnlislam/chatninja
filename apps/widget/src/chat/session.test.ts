import { describe, expect, it } from 'vitest';

import { resetVisitorSession, visitorSessionId } from './session';

/** The smallest window a session needs: a cookie jar, a storage, and crypto. */
function fakeWindow(options: { storage?: boolean } = {}): Window {
  let cookie = '';
  const store = new Map<string, string>();

  const localStorage = {
    getItem: (key: string) => {
      if (options.storage === false) throw new Error('storage disabled');
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (options.storage === false) throw new Error('storage disabled');
      store.set(key, value);
    },
    removeItem: (key: string) => {
      if (options.storage === false) throw new Error('storage disabled');
      store.delete(key);
    },
  };

  return {
    crypto: globalThis.crypto,
    localStorage,
    document: {
      location: { protocol: 'https:' },
      get cookie() {
        return cookie;
      },
      set cookie(value: string) {
        const [pair] = value.split(';');
        const [name, raw] = (pair ?? '').split('=');
        const others = cookie
          .split(';')
          .map((part) => part.trim())
          .filter((part) => part !== '' && !part.startsWith(`${name ?? ''}=`));
        if (/max-age=0/.test(value)) cookie = others.join('; ');
        else cookie = [...others, `${name ?? ''}=${raw ?? ''}`].join('; ');
      },
    },
  } as unknown as Window;
}

describe('visitorSessionId', () => {
  it('is stable across calls', () => {
    const target = fakeWindow();
    expect(visitorSessionId(target, 'bot1')).toBe(visitorSessionId(target, 'bot1'));
  });

  it('gives two bots on one page separate sessions', () => {
    const target = fakeWindow();
    expect(visitorSessionId(target, 'bot1')).not.toBe(visitorSessionId(target, 'bot2'));
  });

  it('writes both a cookie and localStorage, so either can restore it', () => {
    const target = fakeWindow();
    const sid = visitorSessionId(target, 'bot1');
    expect(target.localStorage.getItem('_cn_sid:bot1')).toBe(sid);
    expect(target.document.cookie).toContain(sid);
  });

  /** Safari private mode and third-party iframes both throw on localStorage. */
  it('falls back to the cookie when storage throws', () => {
    const target = fakeWindow({ storage: false });
    const first = visitorSessionId(target, 'bot1');
    expect(visitorSessionId(target, 'bot1')).toBe(first);
  });

  it('forgets the session on reset', () => {
    const target = fakeWindow();
    const first = visitorSessionId(target, 'bot1');
    resetVisitorSession(target, 'bot1');
    expect(visitorSessionId(target, 'bot1')).not.toBe(first);
  });
});
