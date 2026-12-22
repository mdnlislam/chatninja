import { describe, expect, it } from 'vitest';

import { originAllowed, originMatches } from './origins';

describe('originMatches', () => {
  it('matches an exact origin', () => {
    expect(originMatches('https://example.com', 'https://example.com')).toBe(true);
  });

  it('requires the scheme to agree', () => {
    expect(originMatches('https://example.com', 'http://example.com')).toBe(false);
  });

  it('distinguishes a port', () => {
    expect(originMatches('http://localhost:3000', 'http://localhost:3001')).toBe(false);
    expect(originMatches('http://localhost:3000', 'http://localhost:3000')).toBe(true);
  });

  it('matches a subdomain wildcard but not the apex', () => {
    expect(originMatches('https://*.example.com', 'https://app.example.com')).toBe(true);
    expect(originMatches('https://*.example.com', 'https://a.b.example.com')).toBe(true);
    expect(originMatches('https://*.example.com', 'https://example.com')).toBe(false);
  });

  /** The bug this function exists to prevent. */
  it('never matches a look-alike host', () => {
    expect(originMatches('https://example.com', 'https://evil-example.com')).toBe(false);
    expect(originMatches('https://*.example.com', 'https://x.example.com.evil.net')).toBe(false);
    expect(originMatches('https://example.com', 'https://example.com.evil.net')).toBe(false);
  });

  it('accepts the bare star', () => {
    expect(originMatches('*', 'https://anything.test')).toBe(true);
  });

  it('rejects garbage on both sides rather than throwing', () => {
    expect(originMatches('example.com', 'https://example.com')).toBe(false);
    expect(originMatches('https://example.com', 'not a url')).toBe(false);
  });
});

describe('originAllowed', () => {
  it('allows everything when the list is empty', () => {
    expect(originAllowed([], 'https://anything.test')).toBe(true);
    expect(originAllowed([], null)).toBe(true);
  });

  it('refuses a missing or opaque origin once a list exists', () => {
    expect(originAllowed(['https://example.com'], null)).toBe(false);
    expect(originAllowed(['https://example.com'], 'null')).toBe(false);
  });

  it('allows any single match', () => {
    const list = ['https://a.test', 'https://*.b.test'];
    expect(originAllowed(list, 'https://x.b.test')).toBe(true);
    expect(originAllowed(list, 'https://c.test')).toBe(false);
  });
});
