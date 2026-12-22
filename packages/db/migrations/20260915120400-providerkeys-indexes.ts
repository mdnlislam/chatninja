/** docs/04-data-model.md § providerKeys: (accountId, kind). */
import { indexMigration } from '../src/migrations/helpers';

export const { up, down } = indexMigration('providerKeys', [
  { name: 'accountId_kind', keys: { accountId: 1, kind: 1 } },
  { name: 'accountId_provider', keys: { accountId: 1, provider: 1 } },
  { name: 'accountId_1', keys: { accountId: 1 } },
]);
