/**
 * docs/04-data-model.md § leads. Added by E5 (docs/08-widget-sdk.md § Features — the
 * inline lead form and the handoff contact card both land here).
 */
import type { Db } from 'mongodb';

import { dropIndexesByName, ensureCollection, ensureIndexes } from '../src/migrations/helpers';

const leads = [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'botId_createdAt', keys: { botId: 1, createdAt: -1 } },
  { name: 'accountId_fields_email', keys: { accountId: 1, 'fields.email': 1 } },
];

export async function up(db: Db): Promise<void> {
  await ensureCollection(db, 'leads');
  await ensureIndexes(db, 'leads', leads);
}

export async function down(db: Db): Promise<void> {
  await dropIndexesByName(
    db,
    'leads',
    leads.map((index) => index.name),
  );
}
