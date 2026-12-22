/** docs/04-data-model.md § memberships: unique (userId, accountId). */
import { indexMigration } from '../src/migrations/helpers';

export const { up, down } = indexMigration('memberships', [
  { name: 'userId_accountId_uniq', keys: { userId: 1, accountId: 1 }, options: { unique: true } },
  { name: 'accountId_role', keys: { accountId: 1, role: 1 } },
  { name: 'accountId_1', keys: { accountId: 1 } },
]);
