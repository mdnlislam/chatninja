/**
 * Hybrid retrieval for docs/06 § Flow 4. Dense (customer key) + sparse BM25, RRF in
 * Qdrant, then the ×1.5 authoritative boost and strictness cut.
 */
import { Chunk, CrawledDocument, requireAccountId } from '@chatninja/db';
import { Types } from 'mongoose';

import { selectChunks, type KnowledgeChunk, type Strictness } from './prompt';
import { bm25Encode, searchHybrid, type ChunkHit, type EmbeddingDim } from './qdrant';

export interface RetrieveParams {
  botId: string;
  query: string;
  dense: number[];
  dim: EmbeddingDim;
  strictness: Strictness;
}

export interface RetrieveResult {
  chunks: KnowledgeChunk[];
  grounded: boolean;
}

export async function retrieve(params: RetrieveParams): Promise<RetrieveResult> {
  const accountId = requireAccountId('retrieve');
  if (params.dense.length === 0) return { chunks: [], grounded: false };

  const hits: ChunkHit[] = await searchHybrid({
    botId: params.botId,
    accountId,
    dense: params.dense,
    sparse: bm25Encode(params.query),
    dim: params.dim,
  });

  const chunkIds = hits
    .map((hit) => hit.payload.chunkId)
    .filter((id) => Types.ObjectId.isValid(id));
  const rows = await Chunk.find({ _id: { $in: chunkIds } }).lean();
  const byId = new Map(rows.map((row) => [row._id.toHexString(), row]));
  const documents = await CrawledDocument.find({
    _id: { $in: rows.map((row) => row.documentId) },
  })
    .select('urlOrName title')
    .lean();
  const docById = new Map(documents.map((doc) => [doc._id.toHexString(), doc]));

  const enriched: Omit<KnowledgeChunk, 'n'>[] = [];
  for (const hit of hits) {
    const row = byId.get(hit.payload.chunkId);
    if (!row) continue;
    const doc = docById.get(row.documentId.toHexString());
    const urlOrName = doc?.urlOrName ?? null;
    enriched.push({
      content: row.content,
      heading: row.heading ?? null,
      score: hit.score,
      authoritative: row.authoritative,
      chunkId: hit.payload.chunkId,
      documentId: hit.payload.documentId,
      title: doc?.title ?? row.heading ?? null,
      url: urlOrName !== null && /^https?:\/\//i.test(urlOrName) ? urlOrName : null,
    });
  }

  return selectChunks(enriched, params.strictness);
}
