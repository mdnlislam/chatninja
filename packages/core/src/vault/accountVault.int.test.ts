/**
 * docs/07-llm-gateway.md § Key vault · docs/16 § Secrets. Wave 1 of the E1 test order.
 *
 * The rotation case is the one that matters most: an operator must be able to replace
 * MASTER_KEY without any existing ciphertext becoming unreadable, and without a field
 * re-encryption pass.
 */
import { DataKey, runAsSystem, runWithTenant } from '@chatninja/db';
import { resetEnv } from '@chatninja/shared';
import { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { activeMasterKey, generateMasterKeyBase64, masterKeyId } from './masterKey';

import {
  accountsPendingRewrap,
  clearDekCache,
  decryptField,
  encryptField,
  ensureAccountDek,
  rewrapAccountDeks,
} from './index';

const accountA = new Types.ObjectId().toHexString();
const accountB = new Types.ObjectId().toHexString();
const SECRET = 'sk-vault-test-0123456789abcdefghij';

const asA = <T>(fn: () => PromiseLike<T>): Promise<T> =>
  Promise.resolve(runWithTenant({ accountId: accountA }, fn));
const asB = <T>(fn: () => PromiseLike<T>): Promise<T> =>
  Promise.resolve(runWithTenant({ accountId: accountB }, fn));

// The env schema requires MASTER_KEY, so this is always present.
const ORIGINAL_MASTER = process.env['MASTER_KEY'] ?? '';
const ORIGINAL_PREVIOUS = process.env['MASTER_KEY_PREVIOUS'];

function setMasterKeys(active: string, previous = ''): void {
  process.env['MASTER_KEY'] = active;
  process.env['MASTER_KEY_PREVIOUS'] = previous;
  resetEnv();
  clearDekCache();
}

beforeEach(async () => {
  setMasterKeys(ORIGINAL_MASTER, '');
  await runAsSystem('test: clear data keys', () =>
    DataKey.deleteMany({}).setOptions({ skipTenancy: true }),
  );
});

afterEach(() => {
  setMasterKeys(ORIGINAL_MASTER, ORIGINAL_PREVIOUS ?? '');
});

describe('envelope encryption', () => {
  it('round-trips a field and returns a redacting Secret', async () => {
    const ciphertext = await asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    expect(ciphertext.dekId).toMatch(/^dek_/);
    expect(ciphertext.ct).not.toContain(SECRET);

    const revealed = await asA(() => decryptField('providerKeys', 'encryptedSecret', ciphertext));
    expect(revealed.reveal()).toBe(SECRET);
    expect(String(revealed)).toBe('[redacted]');
  });

  it('creates exactly one active DEK per account, even under concurrent first use', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET)),
      ),
    );
    expect(new Set(results.map((r) => r.dekId)).size).toBe(1);

    const active = await runAsSystem('test', () =>
      DataKey.countDocuments({
        accountId: new Types.ObjectId(accountA),
        status: 'active',
      }).setOptions({
        skipTenancy: true,
      }),
    );
    expect(active).toBe(1);
  });

  it('gives each account its own DEK', async () => {
    const a = await asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    const b = await asB(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    expect(a.dekId).not.toBe(b.dekId);
    // Same plaintext, different keys and ivs: the ciphertexts must not match.
    expect(a.ct).not.toBe(b.ct);
  });

  it('refuses a ciphertext moved to another account', async () => {
    const fromA = await asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    await asB(() => encryptField('providerKeys', 'encryptedSecret', 'other'));
    // Account B cannot even resolve A's dekId, let alone authenticate the blob.
    await expect(
      asB(() => decryptField('providerKeys', 'encryptedSecret', fromA)),
    ).rejects.toThrow();
  });

  it('refuses a ciphertext moved to another field, because the AAD binds it', async () => {
    const ciphertext = await asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    await expect(
      asA(() => decryptField('providerKeys', 'someOtherField', ciphertext)),
    ).rejects.toThrow();
    await expect(
      asA(() => decryptField('channels', 'encryptedSecret', ciphertext)),
    ).rejects.toThrow();
  });

  it('requires a tenant context', async () => {
    await expect(encryptField('providerKeys', 'encryptedSecret', SECRET)).rejects.toThrow(
      /No tenant context/,
    );
  });
});

describe('master key rotation', () => {
  it('keeps existing ciphertext readable after MASTER_KEY is replaced', async () => {
    const ciphertext = await asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    const oldId = activeMasterKey().id;

    const newKey = generateMasterKeyBase64();
    setMasterKeys(newKey, ORIGINAL_MASTER);

    // Before re-wrapping: the DEK is still wrapped by the old master key, and
    // MASTER_KEY_PREVIOUS is what makes it readable.
    const stillReadable = await asA(() =>
      decryptField('providerKeys', 'encryptedSecret', ciphertext),
    );
    expect(stillReadable.reveal()).toBe(SECRET);

    const rewrapped = await asA(() => rewrapAccountDeks(accountA));
    expect(rewrapped).toBe(1);

    const record = await runAsSystem('test', () =>
      DataKey.findOne({ accountId: new Types.ObjectId(accountA) })
        .setOptions({ skipTenancy: true })
        .lean(),
    );
    expect(record!.masterKeyId).toBe(masterKeyId(Buffer.from(newKey, 'base64')));
    expect(record!.masterKeyId).not.toBe(oldId);

    // The field ciphertext was never rewritten — that is the point of the envelope.
    clearDekCache();
    setMasterKeys(newKey, '');
    const afterRotation = await asA(() =>
      decryptField('providerKeys', 'encryptedSecret', ciphertext),
    );
    expect(afterRotation.reveal()).toBe(SECRET);
  });

  it('is idempotent: a second re-wrap moves nothing', async () => {
    await asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    setMasterKeys(generateMasterKeyBase64(), ORIGINAL_MASTER);

    expect(await asA(() => rewrapAccountDeks(accountA))).toBe(1);
    expect(await asA(() => rewrapAccountDeks(accountA))).toBe(0);
  });

  it('lists the accounts still pending a re-wrap, then none', async () => {
    await asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    await asB(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    setMasterKeys(generateMasterKeyBase64(), ORIGINAL_MASTER);

    const pending = await accountsPendingRewrap(100);
    expect(new Set(pending)).toEqual(new Set([accountA, accountB]));

    await asA(() => rewrapAccountDeks(accountA));
    await asB(() => rewrapAccountDeks(accountB));
    expect(await accountsPendingRewrap(100)).toEqual([]);
  });

  it('fails loudly when a DEK was wrapped by a key this process does not hold', async () => {
    await asA(() => encryptField('providerKeys', 'encryptedSecret', SECRET));
    // Neither MASTER_KEY nor MASTER_KEY_PREVIOUS can unwrap it now.
    setMasterKeys(generateMasterKeyBase64(), generateMasterKeyBase64());

    await expect(asA(() => encryptField('providerKeys', 'encryptedSecret', 'x'))).rejects.toThrow(
      /No master key matches id/,
    );
  });
});

describe('ensureAccountDek', () => {
  it('is what signup calls, and is idempotent', async () => {
    const first = await asA(() => ensureAccountDek(accountA));
    const second = await asA(() => ensureAccountDek(accountA));
    expect(first).toBe(second);
  });
});
