/**
 * docs/04-data-model.md § documents
 *
 * One page or file within a source. `hash` is what makes a re-crawl cheap: docs/05 § Dedupe
 * skips a page whose normalised text hashes to something already stored for the bot, so
 * I5's assertion — three changed pages means exactly three re-embeds — holds.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const DOCUMENT_STATUSES = ['pending', 'parsed', 'embedded', 'error', 'skipped'] as const;

const documentSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    botId: { type: Schema.Types.ObjectId, ref: 'Bot', required: true },
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
    /** URL for a crawled page, filename for a file, a label for text and Q&A. */
    urlOrName: { type: String, required: true, maxlength: 2048 },
    title: { type: String, maxlength: 500, default: null },
    /** sha256 of the normalised text. The dedupe and change-detection key. */
    hash: { type: String, required: true, maxlength: 64 },
    /** Extracted markdown. Kept so a re-chunk does not require a re-fetch. */
    content: { type: String, default: '' },
    characters: { type: Number, required: true, default: 0 },
    status: { type: String, enum: DOCUMENT_STATUSES, required: true, default: 'pending' },
    error: { type: String, maxlength: 1000, default: null },
    lang: { type: String, maxlength: 12, default: null },
    /** HTTP validators, so an unchanged page is skipped without re-downloading its body. */
    etag: { type: String, maxlength: 200, default: null },
    lastModified: { type: String, maxlength: 100, default: null },
    /** Consecutive 404s; docs/05 deletes a document after two. */
    missingCount: { type: Number, required: true, default: 0 },
    fetchedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'documents' },
);

documentSchema.index({ sourceId: 1 }, { name: 'sourceId_1' });
documentSchema.index({ botId: 1, hash: 1 }, { name: 'botId_hash' });
documentSchema.index({ sourceId: 1, urlOrName: 1 }, { name: 'sourceId_urlOrName', unique: true });

export type DocumentDocument = InferSchemaType<typeof documentSchema>;
export const CrawledDocument: Model<DocumentDocument> = defineModel<DocumentDocument>(
  'Document',
  documentSchema,
);
export { documentSchema };
