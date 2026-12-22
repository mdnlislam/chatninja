/**
 * docs/04-data-model.md § usageEvents. Added by E2 (docs/07 § Cost estimation).
 *
 * TTL is 400 days: long enough for a year-over-year comparison in the usage dashboard,
 * bounded so the collection cannot grow without limit on the busiest accounts.
 */
import type { Db } from 'mongodb';

import { ensureCollection, indexMigration } from '../src/migrations/helpers';

const indexes = indexMigration('usageEvents', [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'botId_at', keys: { botId: 1, at: -1 } },
  { name: 'accountId_at', keys: { accountId: 1, at: -1 } },
  { name: 'at_ttl_400d', keys: { at: 1 }, options: { expireAfterSeconds: 34_560_000 } },
]);

export async function up(db: Db): Promise<void> {
  await ensureCollection(db, 'usageEvents');
  await indexes.up(db);
}

export const down = indexes.down;
