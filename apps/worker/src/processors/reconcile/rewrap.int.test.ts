/**
 * docs/07-llm-gateway.md § Key vault (rotation). Wave 6 of the E1 test order; part of S1.
 *
 * The assertion that matters most is the last one: after a full re-wrap, the field
 * ciphertext written under the OLD master key still decrypts. If a future change makes the
 * job rewrite fields instead of keys, that is the test that will notice.
 */
import {
  activeMasterKey,
  clearDekCache,
  decryptField,
  encryptField,
  generateMasterKeyBase64,
  masterKeyId,
} from '@chatninja/core/vault';
import { AuditLog, DataKey, runAsSystem, runWithTenant } from '@chatninja/db';
import { resetEnv } from '@chatninja/shared';
import type { Job } from 'bullmq';
import { Types } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { S1_CANARY } from '../../../../../tests/fixtures/canary.js';

import { rewrapProcessor } from './rewrap.js';

const accountA = new Types.ObjectId().toHexString();
const accountB = new Types.ObjectId().toHexString();
const ORIGINAL_MASTER = process.env['MASTER_KEY'] ?? '';

const asAccount = <T>(accountId: string, fn: () => PromiseLike<T>): Promise<T> =>
  Promise.resolve(runWithTenant({ accountId }, fn));

function setMasterKeys(active: string, previous = ''): void {
  process.env['MASTER_KEY'] = active;
  process.env['MASTER_KEY_PREVIOUS'] = previous;
  resetEnv();
  clearDekCache();
}

const job = (data: unknown): Job =>
  ({ id: 'rewrap-test', name: 'dek.rewrap', queueName: 'reconcile', data }) as Job;

beforeEach(async () => {
  setMasterKeys(ORIGINAL_MASTER, '');
  await runAsSystem('test: reset', async () => {
    await DataKey.deleteMany({}).setOptions({ skipTenancy: true });
    await AuditLog.deleteMany({}).setOptions({ skipTenancy: true });
  });
});

afterAll(() => {
  setMasterKeys(ORIGINAL_MASTER, '');
});

describe('dek.rewrap', () => {
  it('moves every account DEK to the new master key, and leaves field ciphertext readable', async () => {
    const cipherA = await asAccount(accountA, () =>
      encryptField('providerKeys', 'encryptedSecret', S1_CANARY, accountA),
    );
    const cipherB = await asAccount(accountB, () =>
      encryptField('providerKeys', 'encryptedSecret', `${S1_CANARY}-b`, accountB),
    );

    const newKey = generateMasterKeyBase64();
    setMasterKeys(newKey, ORIGINAL_MASTER);
    const targetId = masterKeyId(Buffer.from(newKey, 'base64'));

    const result = (await rewrapProcessor(
      job({ accountId: accountA, toMasterKeyId: targetId, batchSize: 200 }),
    )) as { rewrapped: number };
    expect(result.rewrapped).toBe(2);

    const stale = await runAsSystem('verify', () =>
      DataKey.countDocuments({ masterKeyId: { $ne: targetId } }).setOptions({ skipTenancy: true }),
    );
    expect(stale).toBe(0);

    // Drop MASTER_KEY_PREVIOUS entirely: nothing may still depend on the retired key.
    setMasterKeys(newKey, '');
    expect(
      (
        await asAccount(accountA, () =>
          decryptField('providerKeys', 'encryptedSecret', cipherA, accountA),
        )
      ).reveal(),
    ).toBe(S1_CANARY);
    expect(
      (
        await asAccount(accountB, () =>
          decryptField('providerKeys', 'encryptedSecret', cipherB, accountB),
        )
      ).reveal(),
    ).toBe(`${S1_CANARY}-b`);
  });

  it('is a no-op on a second run', async () => {
    await asAccount(accountA, () => encryptField('providerKeys', 'encryptedSecret', 'x', accountA));
    const newKey = generateMasterKeyBase64();
    setMasterKeys(newKey, ORIGINAL_MASTER);
    const targetId = masterKeyId(Buffer.from(newKey, 'base64'));

    const first = (await rewrapProcessor(
      job({ accountId: accountA, toMasterKeyId: targetId }),
    )) as {
      rewrapped: number;
    };
    const second = (await rewrapProcessor(
      job({ accountId: accountA, toMasterKeyId: targetId }),
    )) as {
      rewrapped: number;
    };
    expect(first.rewrapped).toBe(1);
    expect(second.rewrapped).toBe(0);
  });

  it('refuses to run against a master key this process does not hold', async () => {
    await expect(
      rewrapProcessor(job({ accountId: accountA, toMasterKeyId: 'not-the-active-one' })),
    ).rejects.toThrow(/Deploy the new MASTER_KEY/);
  });

  it('audits the move without writing any key material', async () => {
    await asAccount(accountA, () =>
      encryptField('providerKeys', 'encryptedSecret', S1_CANARY, accountA),
    );
    const newKey = generateMasterKeyBase64();
    setMasterKeys(newKey, ORIGINAL_MASTER);
    const targetId = masterKeyId(Buffer.from(newKey, 'base64'));

    await rewrapProcessor(job({ accountId: accountA, toMasterKeyId: targetId }));

    const rows = await runAsSystem('verify', () =>
      AuditLog.find({ action: 'dek.rewrapped' }).setOptions({ skipTenancy: true }).lean(),
    );
    expect(rows.length).toBeGreaterThan(0);

    const serialized = JSON.stringify(rows);
    expect(serialized).toContain(targetId);
    expect(serialized).not.toContain(S1_CANARY);
    expect(serialized).not.toContain(newKey);
    expect(serialized).not.toContain(ORIGINAL_MASTER);
  });

  it('leaves the active master key id as the default target', () => {
    expect(activeMasterKey().id).toHaveLength(16);
  });
});
