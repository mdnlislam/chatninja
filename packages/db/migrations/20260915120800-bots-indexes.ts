/**
 * docs/04-data-model.md § bots: unique (accountId, slug).
 *
 * This compound-unique-per-tenant shape is the reason the frozen bots stub exists in E1:
 * it is the classic cross-tenant leak, where handler code looks a bot up by slug alone
 * while resolving a collision. The S2 suite fuzzes exactly that.
 */
import { indexMigration } from '../src/migrations/helpers';

export const { up, down } = indexMigration('bots', [
  { name: 'accountId_slug_uniq', keys: { accountId: 1, slug: 1 }, options: { unique: true } },
  { name: 'accountId_status', keys: { accountId: 1, status: 1 } },
  { name: 'accountId_1', keys: { accountId: 1 } },
]);
