/**
 * Brute-force limits for the unauthenticated auth endpoints (docs/16 § Abuse).
 *
 * Two budgets per scope, both over 15 minutes:
 *   - 10 attempts per identifier (the email), which stops guessing one account's password;
 *   - 30 attempts per IP, which stops one source trying many accounts.
 *
 * The identifier budget is keyed on the address even when no such account exists, so the
 * limiter cannot be used to tell a registered address from an unregistered one.
 */
import { createHash } from 'node:crypto';

import { RateLimitedError } from '@chatninja/shared';

import { redis } from './queue';

const WINDOW_SEC = 15 * 60;
const PER_IDENTIFIER = 10;
const PER_IP = 30;

export type AuthScope = 'login' | 'signup';

async function hit(key: string): Promise<{ count: number; ttl: number }> {
  const client = redis();
  const count = await client.incr(key);
  if (count === 1) await client.expire(key, WINDOW_SEC);
  const ttl = await client.ttl(key);
  return { count, ttl: ttl > 0 ? ttl : WINDOW_SEC };
}

export async function enforceAuthRateLimit(options: {
  scope: AuthScope;
  identifier: string;
  ipHash: string | null;
}): Promise<void> {
  // Hashed so the key never holds an address in the clear.
  const id = createHash('sha256').update(options.identifier.toLowerCase()).digest('hex');
  const byIdentifier = await hit(`rl:auth:${options.scope}:id:${id}`);
  const byIp = options.ipHash
    ? await hit(`rl:auth:${options.scope}:ip:${options.ipHash}`)
    : { count: 0, ttl: 0 };

  if (byIdentifier.count > PER_IDENTIFIER || byIp.count > PER_IP) {
    const retryAfter = Math.max(byIdentifier.ttl, byIp.ttl, 1);
    throw new RateLimitedError(retryAfter, 'Too many attempts. Wait a few minutes and try again.');
  }
}
