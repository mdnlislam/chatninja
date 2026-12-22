/**
 * docs/04-data-model.md § conversations, messages. Added by E4 (docs/06-retrieval-generation.md).
 */
import type { Db } from 'mongodb';

import { dropIndexesByName, ensureCollection, ensureIndexes } from '../src/migrations/helpers';

const conversations = [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'botId_visitorSid_uniq', keys: { botId: 1, visitorSid: 1 }, options: { unique: true } },
  { name: 'botId_lastMessageAt', keys: { botId: 1, lastMessageAt: -1 } },
  { name: 'accountId_state_lastMessageAt', keys: { accountId: 1, state: 1, lastMessageAt: -1 } },
];

const messages = [
  { name: 'accountId_1', keys: { accountId: 1 } },
  {
    name: 'conversationId_seq_uniq',
    keys: { conversationId: 1, seq: 1 },
    options: { unique: true },
  },
  {
    name: 'accountId_clientMsgId_uniq',
    keys: { accountId: 1, clientMsgId: 1 },
    options: {
      unique: true,
      partialFilterExpression: { clientMsgId: { $type: 'string' } },
    },
  },
  { name: 'content_text', keys: { content: 'text' as const } },
];

export async function up(db: Db): Promise<void> {
  await ensureCollection(db, 'conversations');
  await ensureCollection(db, 'messages');
  await ensureIndexes(db, 'conversations', conversations);
  await ensureIndexes(db, 'messages', messages);
}

export async function down(db: Db): Promise<void> {
  await dropIndexesByName(
    db,
    'conversations',
    conversations.map((index) => index.name),
  );
  await dropIndexesByName(
    db,
    'messages',
    messages.map((index) => index.name),
  );
}
