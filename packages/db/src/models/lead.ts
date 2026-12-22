/**
 * docs/04-data-model.md § leads.
 *
 * A lead is the one thing the widget writes on the visitor's behalf that outlives the
 * conversation, so it is deliberately a thin, self-describing row: whatever fields the
 * form collected, plus where it came from. `fields` is a Map rather than a fixed shape
 * because the contact form is configurable per bot (docs/09 § Handoff).
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const LEAD_SOURCES = ['form', 'handoff', 'identify'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

const leadSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    botId: { type: Schema.Types.ObjectId, ref: 'Bot', required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', default: null },
    fields: {
      type: Map,
      of: String,
      required: true,
      default: () => new Map<string, string>(),
    },
    source: { type: String, enum: LEAD_SOURCES, required: true, default: 'form' },
    /** Set by the `webhook` queue once the customer's lead webhook has accepted the row. */
    syncedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'leads' },
);

/*
 * Indexes are declared here AND created in packages/db/migrations. The names must match
 * exactly: indexes.int.test.ts runs every migration against a clean database and then
 * asserts Model.diffIndexes() reports nothing missing and nothing extra, which is what
 * stops the two from silently separating over twenty epics.
 */
leadSchema.index({ botId: 1, createdAt: -1 }, { name: 'botId_createdAt' });
leadSchema.index({ accountId: 1, 'fields.email': 1 }, { name: 'accountId_fields_email' });

export type LeadDocument = InferSchemaType<typeof leadSchema>;
export const Lead: Model<LeadDocument> = defineModel<LeadDocument>('Lead', leadSchema);
export { leadSchema };
