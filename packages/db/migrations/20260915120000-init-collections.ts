/**
 * Create every E1 collection explicitly, before any index migration runs.
 *
 * Mongo would create a collection implicitly on first write, but creating them here means
 * the index migrations that follow never race an implicit create, and `diffIndexes()` in
 * the drift test has a real namespace to compare against on a clean database.
 */
import type { Db } from 'mongodb';

import { dropCollectionIfExists, ensureCollection } from '../src/migrations/helpers';

export const E1_COLLECTIONS = [
  'accounts',
  'users',
  'memberships',
  'providerKeys',
  'dataKeys',
  'sessions',
  'loginTokens',
  'auditLog',
  'bots',
] as const;

export async function up(db: Db): Promise<void> {
  for (const name of E1_COLLECTIONS) await ensureCollection(db, name);
}

export async function down(db: Db): Promise<void> {
  for (const name of E1_COLLECTIONS) await dropCollectionIfExists(db, name);
}
