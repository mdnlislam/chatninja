/** docs/04-data-model.md § accounts: `slug` unique. */
import { indexMigration } from '../src/migrations/helpers';

export const { up, down } = indexMigration('accounts', [
  { name: 'slug_uniq', keys: { slug: 1 }, options: { unique: true } },
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'ownerUserId_1', keys: { ownerUserId: 1 } },
  { name: 'tier_deletedAt', keys: { tier: 1, deletedAt: 1 } },
]);
