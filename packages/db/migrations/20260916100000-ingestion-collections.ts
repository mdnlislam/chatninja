/**
 * docs/04-data-model.md § sources, documents, chunks. Added by E3 (docs/05-ingestion.md).
 *
 * Two indexes here carry real weight beyond lookup speed:
 *   - `documents.sourceId_urlOrName` is UNIQUE, so a crawler that revisits a URL updates the
 *     document instead of creating a duplicate — which is what makes I1's "no duplicates by
 *     hash" and I5's "exactly three re-embeds" hold under a concurrent crawl.
 *   - `chunks.qdrantId_uniq` enforces the 1:1 chunk-to-point invariant docs/04 requires; the
 *     nightly reconciliation repairs drift, but the index prevents the common cause.
 */
import type { Db } from 'mongodb';

import { dropIndexesByName, ensureCollection, ensureIndexes } from '../src/migrations/helpers';

const sources = [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'botId_status', keys: { botId: 1, status: 1 } },
  { name: 'botId_createdAt', keys: { botId: 1, createdAt: -1 } },
];

const documents = [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'sourceId_1', keys: { sourceId: 1 } },
  { name: 'botId_hash', keys: { botId: 1, hash: 1 } },
  { name: 'sourceId_urlOrName', keys: { sourceId: 1, urlOrName: 1 }, options: { unique: true } },
];

const chunks = [
  { name: 'accountId_1', keys: { accountId: 1 } },
  { name: 'botId_documentId_ord', keys: { botId: 1, documentId: 1, ord: 1 } },
  { name: 'qdrantId_uniq', keys: { qdrantId: 1 }, options: { unique: true } },
  { name: 'sourceId_1', keys: { sourceId: 1 } },
  // docs/04 § chunks: a text index for the fallback search path.
  { name: 'content_text', keys: { content: 'text' as const } },
];

export async function up(db: Db): Promise<void> {
  for (const name of ['sources', 'documents', 'chunks']) await ensureCollection(db, name);
  await ensureIndexes(db, 'sources', sources);
  await ensureIndexes(db, 'documents', documents);
  await ensureIndexes(db, 'chunks', chunks);
}

export async function down(db: Db): Promise<void> {
  await dropIndexesByName(
    db,
    'sources',
    sources.map((index) => index.name),
  );
  await dropIndexesByName(
    db,
    'documents',
    documents.map((index) => index.name),
  );
  await dropIndexesByName(
    db,
    'chunks',
    chunks.map((index) => index.name),
  );
}
