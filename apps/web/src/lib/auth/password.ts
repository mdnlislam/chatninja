/**
 * Password hashing. argon2id with the OWASP-recommended parameters.
 *
 * @node-rs/argon2 ships prebuilt binaries, so there is no node-gyp step in the Docker
 * image. Password login is optional per user: a magic-link-only account has no hash at all
 * (docs/04 § users), and `verifyPassword` must therefore answer "no" for a missing hash
 * without revealing that the account exists.
 */
import { hash, verify } from '@node-rs/argon2';

/** OWASP: m=19456 KiB, t=2, p=1 for argon2id. */
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export async function hashPassword(plain: string): Promise<string> {
  if (plain.length < 12) throw new Error('Password must be at least 12 characters.');
  return hash(plain, OPTIONS);
}

export async function verifyPassword(
  plain: string,
  storedHash: string | null | undefined,
): Promise<boolean> {
  if (!storedHash) return false;
  try {
    return await verify(storedHash, plain);
  } catch {
    // A malformed hash is a failed verification, never a 500 that confirms the account.
    return false;
  }
}
