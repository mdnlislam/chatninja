/**
 * Single-use magic-link, invite and email-verification tokens.
 *
 * Three properties matter, and each is enforced structurally rather than by convention:
 *   - the raw token never touches the database — only sha256(token) is stored;
 *   - consumption is one atomic findOneAndUpdate, so two clicks of the same link cannot
 *     both succeed, whatever the concurrency;
 *   - requesting a link ALWAYS reports success, whether or not the address exists, so the
 *     endpoint is not an account-enumeration oracle (docs/16 § Abuse controls).
 */
import { redis } from '@chatninja/core';
import { LoginToken } from '@chatninja/db';
import { env, RateLimitedError, type Role } from '@chatninja/shared';
import { Types } from 'mongoose';

import { randomToken, sha256 } from '@/lib/auth/hash';

export type TokenPurpose = 'login' | 'invite' | 'verify_email';

export interface IssueTokenInput {
  email: string;
  purpose: TokenPurpose;
  userId?: string;
  accountId?: string;
  role?: Role;
  ipHash?: string | null;
}

export interface IssuedToken {
  rawToken: string;
  url: string;
  expiresAt: Date;
}

export async function issueLoginToken(input: IssueTokenInput): Promise<IssuedToken> {
  const rawToken = randomToken();
  const expiresAt = new Date(Date.now() + env().MAGIC_LINK_TTL_MINUTES * 60_000);

  await LoginToken.create([
    {
      email: input.email.toLowerCase(),
      userId: input.userId ? new Types.ObjectId(input.userId) : null,
      tokenHash: sha256(rawToken),
      purpose: input.purpose,
      accountId: input.accountId ? new Types.ObjectId(input.accountId) : null,
      role: input.role ?? null,
      expiresAt,
      ipHash: input.ipHash ?? null,
    },
  ]);

  return {
    rawToken,
    url: `${env().APP_URL}/auth/verify?token=${rawToken}`,
    expiresAt,
  };
}

export interface ConsumedToken {
  email: string;
  purpose: TokenPurpose;
  userId?: string;
  accountId?: string;
  role?: Role;
}

/**
 * Atomically marks a token consumed and returns it, or undefined if it was already used,
 * expired, or never existed — three cases the caller must not be able to tell apart.
 */
export async function consumeLoginToken(rawToken: string): Promise<ConsumedToken | undefined> {
  const consumed = await LoginToken.findOneAndUpdate(
    { tokenHash: sha256(rawToken), consumedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { consumedAt: new Date() } },
  ).setOptions({ returnDocument: 'after' });

  if (!consumed) return undefined;
  return {
    email: consumed.email,
    purpose: consumed.purpose,
    ...(consumed.userId ? { userId: consumed.userId.toHexString() } : {}),
    ...(consumed.accountId ? { accountId: consumed.accountId.toHexString() } : {}),
    ...(consumed.role ? { role: consumed.role as Role } : {}),
  };
}

/**
 * Per-address rate limit, keyed on the hash so the Redis keyspace holds no addresses.
 * docs/02 § Privacy and abuse.
 */
export async function assertMagicLinkQuota(email: string): Promise<void> {
  const key = `rl:magic:${sha256(email.toLowerCase())}`;
  const client = redis();
  const count = await client.incr(key);
  if (count === 1) await client.expire(key, 3600);
  if (count > env().RATE_LIMIT_MAGIC_LINK_PER_HOUR) {
    const ttl = await client.ttl(key);
    throw new RateLimitedError(ttl > 0 ? ttl : 3600, 'Too many sign-in links requested');
  }
}
