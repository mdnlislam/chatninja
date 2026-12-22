/**
 * `purge.source` — docs/05 acceptance I6.
 *
 * The HTTP handler deletes the `sources` row so the Sources tab can drop it immediately;
 * this job then removes the documents, chunks, Qdrant points and any uploaded bytes. It
 * must work from its payload alone: by the time it runs, the source row is already gone.
 */
import { createFileStore, deleteByFilter, sourcePrefix } from '@chatninja/core';
import { Bot, Chunk, CrawledDocument } from '@chatninja/db';
import { Types } from 'mongoose';

import { defineProcessor } from '../../lib/defineProcessor';

export const purgeSourceProcessor = defineProcessor('purge.source', async ({ data, log }) => {
  const sourceId = new Types.ObjectId(data.sourceId);
  const botId = new Types.ObjectId(data.botId);

  const chunks = await Chunk.deleteMany({ sourceId, botId });
  const documents = await CrawledDocument.deleteMany({ sourceId, botId });
  await deleteByFilter({ sourceId: data.sourceId, accountId: data.accountId });

  /*
   * Cached answers are keyed by `contentVersion`, so removing content has to bump it exactly
   * as adding content does (docs/06 § Cache: "any source sync"). Otherwise a deleted page
   * keeps being quoted, with citations, until the cache entry happens to expire.
   */
  await Bot.updateOne({ _id: botId }, { $inc: { contentVersion: 1 } });

  try {
    await createFileStore().deletePrefix(sourcePrefix(data.accountId, data.sourceId));
  } catch (error) {
    // A missing bucket or an empty prefix is not a reason to retry the Mongo/Qdrant half.
    log.warn({ err: error, sourceId: data.sourceId }, 'file prefix delete failed');
  }

  log.info(
    { sourceId: data.sourceId, documents: documents.deletedCount, chunks: chunks.deletedCount },
    'source purged',
  );
  return {
    documents: documents.deletedCount ?? 0,
    chunks: chunks.deletedCount ?? 0,
  };
});
