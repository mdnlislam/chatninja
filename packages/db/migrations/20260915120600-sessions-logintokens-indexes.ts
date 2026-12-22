/**
 * Auth plumbing added by E1 (see DECISIONS-LOG.md).
 *
 * Both collections carry a TTL index so an expired credential disappears without a purge
 * job. `expireAfterSeconds: 0` means "delete when the date in this field passes".
 */
import type { Db } from 'mongodb';

import { dropIndexesByName, ensureIndexes } from '../src/migrations/helpers';

const sessions = [
  { name: 'tokenHash_uniq', keys: { tokenHash: 1 }, options: { unique: true } },
  { name: 'userId_1', keys: { userId: 1 } },
  { name: 'expiresAt_ttl', keys: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
];

const loginTokens = [
  { name: 'tokenHash_uniq', keys: { tokenHash: 1 }, options: { unique: true } },
  { name: 'email_purpose', keys: { email: 1, purpose: 1 } },
  { name: 'expiresAt_ttl', keys: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
];

export async function up(db: Db): Promise<void> {
  await ensureIndexes(db, 'sessions', sessions);
  await ensureIndexes(db, 'loginTokens', loginTokens);
}

export async function down(db: Db): Promise<void> {
  await dropIndexesByName(
    db,
    'sessions',
    sessions.map((i) => i.name),
  );
  await dropIndexesByName(
    db,
    'loginTokens',
    loginTokens.map((i) => i.name),
  );
}
