/**
 * Per-account data encryption keys.
 *
 * docs/07-llm-gateway.md § Key vault mandates "per-account DEK (AES-256-GCM) wrapped by
 * MASTER_KEY" and a re-wrap job, but docs/04 gives the wrapped key no home. It gets its
 * own collection rather than an array on `accounts` for two reasons: rotation needs
 * several generations per account, and key material stays out of the document that is
 * read on every single request. Recorded in DECISIONS-LOG.md; docs/04 updated to match.
 *
 * `wrapped` is `select: false` and `masterKeyId` identifies which MASTER_KEY generation
 * wrapped it, which is what lets MASTER_KEY_PREVIOUS decrypt during a zero-downtime
 * rotation.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

const wrappedSchema = new Schema(
  {
    iv: { type: String, required: true },
    ct: { type: String, required: true },
    tag: { type: String, required: true },
  },
  { _id: false, tenancy: false },
);

const dataKeySchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    /** Stable identifier stamped into every ciphertext this DEK produced. */
    dekId: { type: String, required: true },
    wrapped: { type: wrappedSchema, required: true, select: false },
    /** sha256(masterKey).slice(0, 16) — which master key generation wrapped this DEK. */
    masterKeyId: { type: String, required: true },
    status: { type: String, enum: ['active', 'retired'], required: true, default: 'active' },
    retiredAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'dataKeys' },
);

dataKeySchema.set('toJSON', {
  transform(_doc, ret: Record<string, unknown>) {
    delete ret['wrapped'];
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
dataKeySchema.index({ accountId: 1, dekId: 1 }, { unique: true, name: 'accountId_dekId_uniq' });
// Exactly one active DEK per account, enforced by the database rather than by a read
// -modify-write that two concurrent first-encrypt calls could interleave.
dataKeySchema.index(
  { accountId: 1 },
  { unique: true, name: 'accountId_active_uniq', partialFilterExpression: { status: 'active' } },
);
dataKeySchema.index({ masterKeyId: 1 }, { name: 'masterKeyId_1' });

export type DataKeyDocument = InferSchemaType<typeof dataKeySchema>;
export const DataKey: Model<DataKeyDocument> = defineModel<DataKeyDocument>(
  'DataKey',
  dataKeySchema,
);
export { dataKeySchema };
