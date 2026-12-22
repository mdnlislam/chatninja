/**
 * docs/04-data-model.md § users: `email` unique, lowercase.
 *
 * Uniqueness is on the stored value and the model lowercases on write, rather than a
 * collation-based index: a collation index cannot be used by a query that does not repeat
 * the collation, which is easy to forget at a call site.
 */
import { indexMigration } from '../src/migrations/helpers';

export const { up, down } = indexMigration('users', [
  { name: 'email_uniq', keys: { email: 1 }, options: { unique: true } },
]);
