/**
 * `dek.rewrap` — re-wrap account DEKs under a new MASTER_KEY.
 *
 * It rides on the existing `reconcile` queue rather than getting one of its own, because
 * docs/04-data-model.md § Redis keys fixes the queue list.
 *
 * IMPORTANT: this re-wraps the *keys*, not the data. Field ciphertext is never touched —
 * that is the entire reason for envelope encryption, and re-encrypting every field would be
 * both unnecessary and enormously expensive. If you are reading this while planning a field
 * rewrite job, you do not need one.
 *
 * Each key is moved with a compare-and-set on `masterKeyId`, so the job is idempotent and
 * safe to interrupt; it re-enqueues itself with a cursor until no account is left.
 */
import { audit, enqueue } from '@chatninja/core';
import { accountsPendingRewrap, activeMasterKey, rewrapAccountDeks } from '@chatninja/core/vault';
import { runAsSystem } from '@chatninja/db';

import { defineProcessor } from '../../lib/defineProcessor.js';

export const rewrapProcessor = defineProcessor('dek.rewrap', async ({ data, log }) => {
  const target = activeMasterKey();
  if (data.toMasterKeyId !== target.id) {
    throw new Error(
      `Job targets master key ${data.toMasterKeyId} but this process holds ${target.id}. ` +
        `Deploy the new MASTER_KEY before enqueuing the re-wrap.`,
    );
  }

  const accounts = await accountsPendingRewrap(data.batchSize, data.cursorAccountId);
  let rewrapped = 0;

  for (const accountId of accounts) {
    // rewrapAccountDeks scopes itself to the account it is given, so the iteration does
    // not run as system — only the scan for pending accounts does.
    const moved = await rewrapAccountDeks(accountId);
    rewrapped += moved;

    if (moved > 0) {
      // The audit row records only which master key generation the DEK moved to.
      await audit({
        entity: 'dataKey',
        entityId: accountId,
        action: 'dek.rewrapped',
        before: { masterKeyId: data.fromMasterKeyId ?? null },
        after: { masterKeyId: target.id, keys: moved },
        actor: { type: 'system', id: 'dek.rewrap' },
      });
    }
  }

  log.info({ accounts: accounts.length, rewrapped }, 'dek re-wrap batch complete');

  // More to do: continue from the last account seen.
  if (accounts.length === data.batchSize) {
    const cursor = accounts.at(-1);
    await runAsSystem('dek.rewrap: continue', () =>
      enqueue('dek.rewrap', {
        accountId: data.accountId,
        toMasterKeyId: data.toMasterKeyId,
        ...(data.fromMasterKeyId === undefined ? {} : { fromMasterKeyId: data.fromMasterKeyId }),
        batchSize: data.batchSize,
        ...(cursor === undefined ? {} : { cursorAccountId: cursor }),
      }),
    );
  }

  return { accounts: accounts.length, rewrapped };
});
