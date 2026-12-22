/**
 * docs/04-data-model.md § usageEvents
 *
 * One row per provider call, written even on failure (docs/04 § Invariants 5: "Every
 * provider call logs a usageEvents row, even on failure — tokensOut = 0, error"). That
 * invariant is what makes the usage dashboard in docs/13 trustworthy: a missing row would
 * understate cost, and an error with no row would hide a failing key.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const USAGE_KINDS = ['chat', 'embed', 'crawl', 'tool'] as const;

const usageEventSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    botId: { type: Schema.Types.ObjectId, ref: 'Bot', default: null },
    conversationId: { type: Schema.Types.ObjectId, default: null },
    kind: { type: String, enum: USAGE_KINDS, required: true },
    provider: { type: String, required: true, maxlength: 40 },
    model: { type: String, required: true, maxlength: 120 },
    tokensIn: { type: Number, required: true, default: 0 },
    tokensOut: { type: Number, required: true, default: 0 },
    /** Integer cents (CLAUDE.md). Null for a model absent from the price table, and flagged. */
    estCostCents: { type: Number, default: null },
    costUnknown: { type: Boolean, required: true, default: false },
    cacheHit: { type: Boolean, required: true, default: false },
    latencyMs: { type: Number, default: null },
    /** Set when the call failed; the provider error code, never its body. */
    error: { type: String, maxlength: 60, default: null },
    /** True when the call used our shared trial key rather than the customer's. */
    trial: { type: Boolean, required: true, default: false },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { timestamps: false, collection: 'usageEvents' },
);

/*
 * Indexes are declared here AND created in packages/db/migrations, with matching names;
 * indexes.int.test.ts asserts the two agree.
 */
usageEventSchema.index({ botId: 1, at: -1 }, { name: 'botId_at' });
usageEventSchema.index({ accountId: 1, at: -1 }, { name: 'accountId_at' });
// docs/04 § usageEvents: TTL 400 days.
usageEventSchema.index({ at: 1 }, { name: 'at_ttl_400d', expireAfterSeconds: 34_560_000 });

export type UsageEventDocument = InferSchemaType<typeof usageEventSchema>;
export const UsageEvent: Model<UsageEventDocument> = defineModel<UsageEventDocument>(
  'UsageEvent',
  usageEventSchema,
);
export { usageEventSchema };
