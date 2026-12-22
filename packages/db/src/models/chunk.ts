/**
 * docs/04-data-model.md § chunks
 *
 * A retrievable slice of a document. `qdrantId` is the 1:1 link to the vector store that
 * docs/04 § Invariants 1 requires, and the nightly reconciliation job repairs any drift.
 *
 * `authoritative` marks a Q&A pair, which docs/02 § Retrieval math boosts by 1.5x in fusion
 * — that is how "add as Q&A" from a conversation immediately changes the answer.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

const chunkSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    botId: { type: Schema.Types.ObjectId, ref: 'Bot', required: true },
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
    documentId: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
    /** Position within the document, so retrieved context can be shown in order. */
    ord: { type: Number, required: true },
    content: { type: String, required: true },
    tokens: { type: Number, required: true, default: 0 },
    /** "Pricing > Refunds" — prepended to the content so a chunk carries its context. */
    heading: { type: String, maxlength: 500, default: null },
    authoritative: { type: Boolean, required: true, default: false },
    /** uuid; the Qdrant point id. */
    qdrantId: { type: String, required: true, maxlength: 64 },
    embeddingModel: { type: String, required: true, maxlength: 120 },
    dim: { type: Number, required: true },
    hash: { type: String, required: true, maxlength: 64 },
  },
  { timestamps: true, collection: 'chunks' },
);

chunkSchema.index({ botId: 1, documentId: 1, ord: 1 }, { name: 'botId_documentId_ord' });
chunkSchema.index({ qdrantId: 1 }, { name: 'qdrantId_uniq', unique: true });
chunkSchema.index({ sourceId: 1 }, { name: 'sourceId_1' });
// docs/04 § chunks: text index on content, for the fallback search when vectors are absent.
chunkSchema.index({ content: 'text' }, { name: 'content_text' });

export type ChunkDocument = InferSchemaType<typeof chunkSchema>;
export const Chunk: Model<ChunkDocument> = defineModel<ChunkDocument>('Chunk', chunkSchema);
export { chunkSchema };
