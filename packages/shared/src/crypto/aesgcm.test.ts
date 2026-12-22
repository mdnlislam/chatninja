/**
 * docs/07-llm-gateway.md § Key vault · docs/16-security-abuse-privacy.md § Secrets
 * Part of the E1 S1 gate: the primitives underneath every encrypted field.
 */
import { randomBytes } from 'node:crypto';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { decrypt, encrypt, generateKey, KEY_BYTES } from './aesgcm';

const key = generateKey();
const aad = 'acc_1|providerKeys|encryptedSecret';

describe('aesgcm', () => {
  it('round-trips a string', () => {
    const env = encrypt(key, 'sk-test-abcdefghijklmnop', aad);
    expect(decrypt(key, env, aad)).toBe('sk-test-abcdefghijklmnop');
  });

  it('round-trips arbitrary unicode', () => {
    fc.assert(
      fc.property(fc.string(), (plaintext) => {
        expect(decrypt(key, encrypt(key, plaintext, aad), aad)).toBe(plaintext);
      }),
      { numRuns: 200 },
    );
  });

  it('produces base64 parts of the documented sizes', () => {
    const env = encrypt(key, 'x', aad);
    expect(Buffer.from(env.iv, 'base64')).toHaveLength(12);
    expect(Buffer.from(env.tag, 'base64')).toHaveLength(16);
    expect(env.ct).toMatch(/^[A-Za-z0-9+/]*={0,2}$/);
  });

  it('never reuses an iv', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i++) seen.add(encrypt(key, 'x', aad).iv);
    expect(seen.size).toBe(10_000);
  });

  it('rejects a tampered ciphertext', () => {
    const env = encrypt(key, 'sk-tamper-me', aad);
    const bytes = Buffer.from(env.ct, 'base64');
    bytes.writeUInt8(bytes.readUInt8(0) ^ 0xff, 0);
    expect(() => decrypt(key, { ...env, ct: bytes.toString('base64') }, aad)).toThrow();
  });

  it('rejects a tampered tag', () => {
    const env = encrypt(key, 'sk-tamper-me', aad);
    const bytes = Buffer.from(env.tag, 'base64');
    bytes.writeUInt8(bytes.readUInt8(0) ^ 0xff, 0);
    expect(() => decrypt(key, { ...env, tag: bytes.toString('base64') }, aad)).toThrow();
  });

  it('rejects a mismatched aad, so a blob cannot be transplanted between fields', () => {
    const env = encrypt(key, 'sk-bound-to-a-field', aad);
    expect(() => decrypt(key, env, 'acc_1|providerKeys|otherField')).toThrow();
    expect(() => decrypt(key, env, 'acc_2|providerKeys|encryptedSecret')).toThrow();
  });

  it('rejects a wrong key', () => {
    const env = encrypt(key, 'sk-wrong-key', aad);
    expect(() => decrypt(generateKey(), env, aad)).toThrow();
  });

  it('rejects a key of the wrong length', () => {
    expect(() => encrypt(randomBytes(16), 'x', aad)).toThrow(/32 bytes/);
    expect(() => decrypt(randomBytes(31), encrypt(key, 'x', aad), aad)).toThrow(/32 bytes/);
  });

  it('exposes the documented key size', () => {
    expect(KEY_BYTES).toBe(32);
    expect(generateKey()).toHaveLength(32);
  });
});
