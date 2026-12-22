import { describe, expect, it } from 'vitest';

import { cacheKey } from './cache';

describe('cacheKey', () => {
  it('differs by strictness, so a permissive answer is never served to a Strict bot', () => {
    const strict = cacheKey('bot1', 'What is the refund policy?', 3, 'strict');
    const permissive = cacheKey('bot1', 'What is the refund policy?', 3, 'permissive');
    expect(strict).not.toBe(permissive);
  });

  it('still ignores case and spacing, and still changes with contentVersion', () => {
    expect(cacheKey('bot1', '  Hello   World ', 1, 'balanced')).toBe(
      cacheKey('bot1', 'hello world', 1, 'balanced'),
    );
    expect(cacheKey('bot1', 'hello', 1, 'balanced')).not.toBe(
      cacheKey('bot1', 'hello', 2, 'balanced'),
    );
  });
});
