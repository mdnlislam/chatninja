/**
 * docs/04-data-model.md § attachments: files sent in chat.
 */
import type { Db } from 'mongodb';

import { dropIndexesByName, ensureCollection, ensureIndexes } from '../src/migrations/helpers';

const attachments = [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'accountId_createdAt', keys: { accountId: 1, createdAt: -1 } },
  { name: 'botId_visitorSid_createdAt', keys: { botId: 1, visitorSid: 1, createdAt: -1 } },
  { name: 'deleteAfter_1', keys: { deleteAfter: 1 } },
];

export async function up(db: Db): Promise<void> {
  await ensureCollection(db, 'attachments');
  await ensureIndexes(db, 'attachments', attachments);
}

export async function down(db: Db): Promise<void> {
  await dropIndexesByName(
    db,
    'attachments',
    attachments.map((index) => index.name),
  );
}
