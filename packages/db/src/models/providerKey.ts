/**
 * docs/04-data-model.md § providerKeys · docs/07-llm-gateway.md § Key vault
 *
 * The one E1 collection holding customer secrets, and therefore the surface the S1 gate
 * actually tests. Three defences stack here:
 *   - `encryptedSecret` is `select: false`, so it is not fetched unless asked for;
 *   - the value is AES-256-GCM with AAD `accountId|providerKeys|encryptedSecret`;
 *   - `toJSON` deletes it even if a caller did select it.
 * Only `last4` is ever safe to display.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { encryptedPath } from '../schemas/encrypted';

import { defineModel } from './registry';

export const PROVIDERS = [
  'openai',
  'anthropic',
  'gemini',
  'openai_compatible',
  'firecrawl',
  'apify',
] as const;
export const KEY_KINDS = ['chat', 'embedding', 'crawler'] as const;
export const KEY_STATUSES = ['ok', 'invalid', 'rate_limited', 'unverified'] as const;

const providerKeySchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    /** v1.3: an agency key scoped to one client account (docs/15 § Per-client keys). */
    clientAccountId: { type: Schema.Types.ObjectId, ref: 'Account', default: null },
    provider: { type: String, enum: PROVIDERS, required: true },
    kind: { type: String, enum: KEY_KINDS, required: true },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    /** Required for `openai_compatible` (docs/07 § Adapters). */
    baseUrl: { type: String, trim: true, maxlength: 2048, default: null },
    encryptedSecret: encryptedPath(),
    /** The only part of a key that may ever be displayed. */
    last4: { type: String, required: true, maxlength: 8 },
    lastVerifiedAt: { type: Date, default: null },
    status: { type: String, enum: KEY_STATUSES, required: true, default: 'unverified' },
    statusDetail: { type: String, maxlength: 500, default: null },
  },
  { timestamps: true, collection: 'providerKeys' },
);

providerKeySchema.set('toJSON', {
  transform(_doc, ret: Record<string, unknown>) {
    delete ret['encryptedSecret'];
    delete ret['__v'];
    return ret;
  },
});

/*
 * Indexes are declared here AND created in packages/db/migrations. The names must match
 * exactly: indexes.int.test.ts runs every migration against a clean database and then
 * asserts Model.diffIndexes() reports nothing missing and nothing extra, which is what
 * stops the two from silently separating over twenty epics.
 */
providerKeySchema.index({ accountId: 1, kind: 1 }, { name: 'accountId_kind' });
providerKeySchema.index({ accountId: 1, provider: 1 }, { name: 'accountId_provider' });

export type ProviderKeyDocument = InferSchemaType<typeof providerKeySchema>;
export const ProviderKey: Model<ProviderKeyDocument> = defineModel(
  'ProviderKey',
  providerKeySchema,
);
export { providerKeySchema };
