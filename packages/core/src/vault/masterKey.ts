/**
 * Master key loading and identification.
 *
 * docs/07-llm-gateway.md § Key vault: per-account DEKs are wrapped by `MASTER_KEY`, and a
 * re-wrap job handles rotation. To rotate without downtime the process must accept two
 * master keys at once — the new one wraps, the old one still unwraps — so every wrap record
 * stores a `masterKeyId` identifying which generation produced it.
 *
 * `masterKeyId = sha256(key).slice(0, 16)`. It is derived, not configured, so it cannot
 * drift from the key it names; and it is a hash, so publishing it in a document or an audit
 * row reveals nothing about the key.
 */
import { createHash } from 'node:crypto';

import { env } from '@chatninja/shared';
import { generateKey, KEY_BYTES } from '@chatninja/shared/crypto';

export interface MasterKey {
  id: string;
  bytes: Buffer;
}

function decode(name: string, value: string): Buffer {
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length !== KEY_BYTES) {
    throw new Error(
      `${name} must be ${KEY_BYTES} bytes base64-encoded (got ${bytes.length}). ` +
        `Generate one with: openssl rand -base64 ${KEY_BYTES}`,
    );
  }
  return bytes;
}

/**
 * A fresh master key, base64-encoded — the value for MASTER_KEY. Used by the rotation
 * runbook and by tests, so neither has to reach for the raw crypto primitives.
 */
export function generateMasterKeyBase64(): string {
  return generateKey().toString('base64');
}

export function masterKeyId(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

/** The key new wraps are produced with. */
export function activeMasterKey(): MasterKey {
  const bytes = decode('MASTER_KEY', env().MASTER_KEY);
  return { id: masterKeyId(bytes), bytes };
}

/**
 * Every key that may still unwrap an existing DEK: the active one, plus
 * `MASTER_KEY_PREVIOUS` while a rotation is draining.
 */
export function acceptedMasterKeys(): MasterKey[] {
  const keys = [activeMasterKey()];
  const previous = env().MASTER_KEY_PREVIOUS;
  if (previous !== '') {
    const bytes = decode('MASTER_KEY_PREVIOUS', previous);
    const id = masterKeyId(bytes);
    if (id !== keys[0]!.id) keys.push({ id, bytes });
  }
  return keys;
}

/** Resolves the generation that produced a wrap record. */
export function masterKeyById(id: string): MasterKey {
  const match = acceptedMasterKeys().find((key) => key.id === id);
  if (!match) {
    throw new Error(
      `No master key matches id ${id}. An existing DEK was wrapped by a key this process ` +
        `does not hold — set MASTER_KEY_PREVIOUS to it and run the dek.rewrap job before ` +
        `retiring it.`,
    );
  }
  return match;
}
