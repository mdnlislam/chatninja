/**
 * Per-account DEKs (docs/07 § Key vault; collection added by E1, see DECISIONS-LOG.md).
 *
 * The partial unique index is the interesting one: it guarantees *exactly one* active DEK
 * per account at the database level, so a race between two concurrent first-encrypt calls
 * cannot leave an account with two active keys and ciphertexts split between them.
 */
import { indexMigration } from '../src/migrations/helpers';

export const { up, down } = indexMigration('dataKeys', [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'accountId_dekId_uniq', keys: { accountId: 1, dekId: 1 }, options: { unique: true } },
  {
    name: 'accountId_active_uniq',
    keys: { accountId: 1 },
    options: { unique: true, partialFilterExpression: { status: 'active' } },
  },
  // Drives the re-wrap scan: "every DEK not yet under the new master key".
  { name: 'masterKeyId_1', keys: { masterKeyId: 1 } },
]);
