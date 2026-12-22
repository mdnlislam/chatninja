/**
 * Brute-force limits on password login and signup (docs/16 § Abuse). Real Redis: the
 * property under test is the counter and its expiry, not our spelling of INCR.
 */
import { randomUUID } from 'node:crypto';

import { RateLimitedError, resetEnv } from '@chatninja/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { enforceAuthRateLimit } from './authRateLimit';
import { redis } from './queue';

describe('enforceAuthRateLimit', () => {
  beforeAll(() => {
    resetEnv();
  });
  afterAll(async () => {
    await redis().quit();
  });

  it('allows the first attempts and blocks the eleventh for one email', async () => {
    const email = `${randomUUID()}@example.test`;
    for (let i = 0; i < 10; i += 1) {
      await enforceAuthRateLimit({ scope: 'login', identifier: email, ipHash: null });
    }
    await expect(
      enforceAuthRateLimit({ scope: 'login', identifier: email, ipHash: null }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it('counts per identifier, so one attacked address does not lock out another', async () => {
    const a = `${randomUUID()}@example.test`;
    const b = `${randomUUID()}@example.test`;
    for (let i = 0; i < 10; i += 1) {
      await enforceAuthRateLimit({ scope: 'login', identifier: a, ipHash: null });
    }
    await expect(
      enforceAuthRateLimit({ scope: 'login', identifier: b, ipHash: null }),
    ).resolves.toBeUndefined();
  });

  it('also limits one IP across many different addresses (credential stuffing)', async () => {
    const ip = randomUUID();
    for (let i = 0; i < 30; i += 1) {
      await enforceAuthRateLimit({
        scope: 'login',
        identifier: `${randomUUID()}@example.test`,
        ipHash: ip,
      });
    }
    await expect(
      enforceAuthRateLimit({
        scope: 'login',
        identifier: `${randomUUID()}@example.test`,
        ipHash: ip,
      }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it('keeps login and signup budgets separate', async () => {
    const email = `${randomUUID()}@example.test`;
    for (let i = 0; i < 10; i += 1) {
      await enforceAuthRateLimit({ scope: 'login', identifier: email, ipHash: null });
    }
    await expect(
      enforceAuthRateLimit({ scope: 'signup', identifier: email, ipHash: null }),
    ).resolves.toBeUndefined();
  });

  it('carries a retry-after so the client knows how long to wait', async () => {
    const email = `${randomUUID()}@example.test`;
    for (let i = 0; i < 10; i += 1) {
      await enforceAuthRateLimit({ scope: 'login', identifier: email, ipHash: null });
    }
    const error = await enforceAuthRateLimit({
      scope: 'login',
      identifier: email,
      ipHash: null,
    }).catch((e: unknown) => e);
    expect((error as RateLimitedError).retryAfterSeconds).toBeGreaterThan(0);
  });
});
