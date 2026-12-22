/**
 * docs/04-data-model.md § auditLog · CLAUDE.md: "Audit every state change to `auditLog`."
 *
 * Shipped in E1 rather than later precisely because it is cross-cutting: retrofitting
 * audit calls would touch every route every subsequent epic adds.
 *
 * `before`/`after` are free-form, so they are the one place a secret could re-enter the
 * database in plaintext. Writers must pass redacted values; audit.test.ts asserts the S1
 * canary never appears in an audit row.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const ACTOR_TYPES = ['user', 'system', 'api', 'mcp'] as const;

const actorSchema = new Schema(
  {
    type: { type: String, enum: ACTOR_TYPES, required: true },
    id: { type: String, default: null },
  },
  { _id: false, tenancy: false },
);

const auditLogSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    actor: { type: actorSchema, required: true },
    entity: { type: String, required: true, maxlength: 60 },
    entityId: { type: String, required: true, maxlength: 60 },
    action: { type: String, required: true, maxlength: 60 },
    before: { type: Schema.Types.Mixed, default: null },
    after: { type: Schema.Types.Mixed, default: null },
    requestId: { type: String, maxlength: 60, default: null },
    at: { type: Date, required: true, default: () => new Date() },
  },
  // `at` is the audit timestamp and the TTL anchor, so createdAt would be redundant.
  { timestamps: false, collection: 'auditLog' },
);

/*
 * Indexes are declared here AND created in packages/db/migrations. The names must match
 * exactly: indexes.int.test.ts runs every migration against a clean database and then
 * asserts Model.diffIndexes() reports nothing missing and nothing extra, which is what
 * stops the two from silently separating over twenty epics.
 */
auditLogSchema.index({ accountId: 1, at: -1 }, { name: 'accountId_at' });
auditLogSchema.index(
  { accountId: 1, entity: 1, entityId: 1 },
  { name: 'accountId_entity_entityId' },
);
// docs/04 § auditLog: retain two years.
auditLogSchema.index({ at: 1 }, { name: 'at_ttl_2y', expireAfterSeconds: 63_072_000 });

export type AuditLogDocument = InferSchemaType<typeof auditLogSchema>;
export const AuditLog: Model<AuditLogDocument> = defineModel<AuditLogDocument>(
  'AuditLog',
  auditLogSchema,
);
export { auditLogSchema };
