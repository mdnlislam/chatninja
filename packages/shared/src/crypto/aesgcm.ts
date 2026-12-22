/**
 * AES-256-GCM primitives. Dependency-free so both @chatninja/db and @chatninja/core
 * can use them without a cycle.
 *
 * These are vault-internal: application code must go through
 * packages/core/src/vault/accountVault.ts, which returns a redacting `Secret`.
 * An ESLint `no-restricted-imports` zone enforces that.
 *
 * docs/07-llm-gateway.md § Key vault · docs/16-security-abuse-privacy.md § Secrets
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ALGORITHM = 'aes-256-gcm';

/** The on-disk shape `docs/04-data-model.md` specifies, minus the `dekId` the vault adds. */
export interface Envelope {
  /** base64, 12 bytes */
  iv: string;
  /** base64 */
  ct: string;
  /** base64, 16 bytes */
  tag: string;
}

export function generateKey(): Buffer {
  return randomBytes(KEY_BYTES);
}

function assertKey(key: Buffer): void {
  if (key.length !== KEY_BYTES) {
    throw new Error(`Encryption key must be exactly ${KEY_BYTES} bytes, received ${key.length}.`);
  }
}

/**
 * `aad` binds the ciphertext to its location — the vault passes
 * `${accountId}|${collection}|${field}` so a blob cannot be transplanted
 * between fields, or between accounts, even by someone with database write access.
 */
export function encrypt(key: Buffer, plaintext: string, aad: string): Envelope {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

export function decrypt(key: Buffer, envelope: Envelope, aad: string): string {
  assertKey(key);
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  if (iv.length !== IV_BYTES) throw new Error('Malformed envelope: iv must be 12 bytes.');
  if (tag.length !== TAG_BYTES) throw new Error('Malformed envelope: tag must be 16 bytes.');

  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  // `final()` throws when the tag, key, or aad does not match. Never catch it here:
  // a failed authentication is a tamper signal, not a recoverable condition.
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ct, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
