/**
 * docs/04-data-model.md § sources · docs/05-ingestion.md
 *
 * A source is a thing we ingest: a website crawl, a single URL, a file, pasted text, a Q&A
 * pair, or a Notion page set (v1.1). Its `status` drives the progress UI, and the counters
 * feed the fair-use meter docs/05 § Fair use describes.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const SOURCE_TYPES = ['website', 'url', 'file', 'text', 'qna', 'notion'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** The pipeline in docs/05 § Pipeline, in order. `paused` is fair-use throttling. */
export const SOURCE_STATUSES = [
  'queued',
  'crawling',
  'parsing',
  'embedding',
  'ready',
  'error',
  'paused',
] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

/** docs/05 § Scheduling (v1.1). Weekly/daily require Pro (docs/01 § Tiers). */
export const SOURCE_SCHEDULES = ['manual', 'weekly', 'daily'] as const;

const websiteConfig = new Schema(
  {
    startUrl: { type: String, trim: true, maxlength: 2048 },
    includePatterns: { type: [String], default: [] },
    excludePatterns: { type: [String], default: [] },
    /** Force a headless render; the crawler also falls back to it automatically. */
    render: { type: Boolean, default: false },
    respectRobots: { type: Boolean, default: true },
    maxPages: { type: Number, default: 100 },
  },
  { _id: false, tenancy: false },
);

const fileConfig = new Schema(
  {
    fileKey: { type: String, maxlength: 512 },
    filename: { type: String, maxlength: 255 },
    mime: { type: String, maxlength: 120 },
    size: { type: Number },
  },
  { _id: false, tenancy: false },
);

const qnaConfig = new Schema(
  {
    question: { type: String, maxlength: 2000 },
    answer: { type: String, maxlength: 20_000 },
  },
  { _id: false, tenancy: false },
);

const sourceSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    botId: { type: Schema.Types.ObjectId, ref: 'Bot', required: true },
    type: { type: String, enum: SOURCE_TYPES, required: true },
    /** Human label for the sources list; derived from the config when not supplied. */
    title: { type: String, trim: true, maxlength: 300, default: null },
    website: { type: websiteConfig, default: null },
    file: { type: fileConfig, default: null },
    qna: { type: qnaConfig, default: null },
    /** Raw text for `text` sources, and the single URL for `url` sources. */
    text: { type: String, default: null },
    url: { type: String, trim: true, maxlength: 2048, default: null },

    status: { type: String, enum: SOURCE_STATUSES, required: true, default: 'queued' },
    /** Provider or parser message, shown to the owner on a failed source. */
    error: { type: String, maxlength: 1000, default: null },

    // Progress counters: driven by the pipeline, read by the sources UI and the fair-use meter.
    pages: { type: Number, required: true, default: 0 },
    pagesTotal: { type: Number, required: true, default: 0 },
    characters: { type: Number, required: true, default: 0 },
    chunks: { type: Number, required: true, default: 0 },

    lastSyncedAt: { type: Date, default: null },
    schedule: { type: String, enum: SOURCE_SCHEDULES, required: true, default: 'manual' },
    /** Hash of the whole source's content, so an unchanged re-sync costs nothing. */
    contentHash: { type: String, maxlength: 64, default: null },
    /** Which embedding model produced this source's vectors; a change forces a re-embed. */
    embeddingModel: { type: String, maxlength: 120, default: null },
    dimensions: { type: Number, default: null },
  },
  { timestamps: true, collection: 'sources' },
);

sourceSchema.index({ botId: 1, status: 1 }, { name: 'botId_status' });
sourceSchema.index({ botId: 1, createdAt: -1 }, { name: 'botId_createdAt' });

export type SourceDocument = InferSchemaType<typeof sourceSchema>;
export const Source: Model<SourceDocument> = defineModel<SourceDocument>('Source', sourceSchema);
export { sourceSchema };
