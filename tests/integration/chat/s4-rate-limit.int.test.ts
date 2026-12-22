/**
 * docs/16 S4: visitor rate limit then Turnstile.
 */
import { randomUUID } from 'node:crypto';

import { assertTurnstileAllowed, checkChatRateLimit, verifyTurnstile } from '@chatninja/core';
import { redis } from '@chatninja/core/queue';
import { RateLimitedError } from '@chatninja/shared';
import { afterEach, describe, expect, it } from 'vitest';

describe('S4 rate limit + Turnstile', () => {
  const botId = randomUUID();
  const accountId = randomUUID();
  const sid = randomUUID();

  afterEach(async () => {
    await redis().del(`rl:visitor:${botId}:${sid}`, `rl:tenant:${accountId}:hour`);
  });

  it('allows 20 visitor messages then requires a captcha token', async () => {
    for (let i = 0; i < 20; i += 1) {
      const allowed = await checkChatRateLimit({ botId, accountId, sid, visitorLimit: 20 });
      expect(allowed.requiresTurnstile).toBe(false);
    }
    const last = await checkChatRateLimit({ botId, accountId, sid, visitorLimit: 20 });
    expect(last.requiresTurnstile).toBe(true);
    expect(last.visitorCount).toBe(21);

    expect(() => assertTurnstileAllowed(false)).toThrow(RateLimitedError);
    await expect(verifyTurnstile('pass', null)).resolves.toBe(true);
    await expect(verifyTurnstile('nope', null)).resolves.toBe(false);
    expect(() => assertTurnstileAllowed(true)).not.toThrow();
  });
});
