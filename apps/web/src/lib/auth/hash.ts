/**
 * One-way hashing helpers.
 *
 * docs/16-security-abuse-privacy.md § Privacy: "IPs stored hashed with a daily salt".
 * The daily salt rotation is what makes the hash non-linkable across days while still
 * letting a single day's abuse be correlated.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { env } from '@chatninja/shared';

/** sha256 hex. Used for opaque credential lookups (session and login tokens). */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** A URL-safe random token. 32 bytes by default — the session and magic-link size. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Daily-salted IP hash. Never store or log a raw address. */
export function hashIp(ip: string | null | undefined, now = new Date()): string | null {
  if (!ip) return null;
  const day = now.toISOString().slice(0, 10);
  return createHash('sha256').update(`${env().IP_HASH_SALT_SECRET}:${day}:${ip}`).digest('hex');
}

/**
 * Length-safe constant-time comparison. `timingSafeEqual` throws on a length mismatch,
 * which would itself leak length, so the lengths are compared first and the result folded
 * into the return value rather than short-circuiting the caller.
 */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
