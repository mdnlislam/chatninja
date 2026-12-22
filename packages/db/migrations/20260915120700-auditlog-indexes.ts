/**
 * docs/04-data-model.md § auditLog: (accountId, at), TTL 2 years.
 *
 * 63_072_000 seconds = 730 days. The TTL is anchored on `at`, which is the audit
 * timestamp, which is why this collection sets `timestamps: false`.
 */
import { indexMigration } from '../src/migrations/helpers';

export const { up, down } = indexMigration('auditLog', [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'accountId_at', keys: { accountId: 1, at: -1 } },
  { name: 'accountId_entity_entityId', keys: { accountId: 1, entity: 1, entityId: 1 } },
  { name: 'at_ttl_2y', keys: { at: 1 }, options: { expireAfterSeconds: 63_072_000 } },
]);
