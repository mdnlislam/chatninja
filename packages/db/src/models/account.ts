/**
 * docs/04-data-model.md § accounts · docs/01-product.md § Tiers · docs/11 § Feature flags
 *
 * `tier`, `features` and `limits` are materialized on the account so entitlement checks
 * are a field read, never a join against `licenses` (which E7 adds). CLAUDE.md rule 3:
 * never build a seat counter that blocks — there is no seat limit here by design.
 */
import { TIERS } from '@chatninja/shared';
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { optionalEncryptedPath } from '../schemas/encrypted';

import { defineModel } from './registry';

// The tier and feature vocabulary lives in @chatninja/shared, so core and the web app can
// check entitlements without depending on the database. Re-exported here for convenience.
export { FEATURE_FLAGS, TIERS, type FeatureFlag, type Tier } from '@chatninja/shared';

const limitsSchema = new Schema(
  {
    bots: { type: Number, required: true, default: 1 },
    charsPerBot: { type: Number, required: true, default: 400_000 },
    pagesPerBot: { type: Number, required: true, default: 50 },
    concurrentVisitors: { type: Number, required: true, default: 50 },
  },
  { _id: false, tenancy: false },
);

const trialSchema = new Schema(
  {
    messagesUsed: { type: Number, required: true, default: 0 },
    // docs/02 § Commercial: 50 messages on the shared trial key.
    messagesCap: { type: Number, required: true, default: 50 },
    startedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false, tenancy: false },
);

/**
 * The account *is* the tenant, so it carries its own `accountId` (equal to `_id`) to keep
 * the tenancy plugin's invariant uniform: every scoped model filters the same field, with
 * no special case in the plugin for one collection.
 */
const accountSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, lowercase: true, trim: true, maxlength: 60 },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** v1.3, docs/15-agency-whitelabel.md */
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
    tier: { type: String, enum: [...TIERS], required: true, default: 'none' },
    features: {
      type: Map,
      of: Boolean,
      required: true,
      default: () => new Map<string, boolean>(),
    },
    limits: { type: limitsSchema, required: true, default: () => ({}) },
    trial: { type: trialSchema, required: true, default: () => ({}) },
    /** null/absent means keep forever (docs/02 § Privacy and abuse). */
    retentionDays: { type: Number, enum: [30, 90, 365], default: null },
    supportTier: { type: String, enum: ['email', 'email_whatsapp', 'priority'], default: 'email' },
    /** Onboarding checklist progress, docs/11 § Onboarding checklist. */
    onboarding: {
      type: Map,
      of: Boolean,
      required: true,
      default: () => new Map<string, boolean>(),
    },
    /**
     * docs/09 § Settings → Identity: the HMAC secret a customer signs visitor emails with
     * (docs/08 § Identity). Account-level rather than per-bot, because that is the screen
     * docs/09 puts it on and a customer signs one address for every bot they run.
     */
    identitySecret: optionalEncryptedPath(),
    identitySetAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'accounts' },
);

accountSchema.set('toJSON', {
  transform(_doc, ret: Record<string, unknown>) {
    delete ret['identitySecret'];
    delete ret['__v'];
    return ret;
  },
});

accountSchema.pre('validate', function () {
  // Self-reference, set once on insert. The account *is* the tenant, so scoping an
  // account query works the same way as scoping any other collection.
  if (this.isNew && !this.accountId) this.accountId = this._id;
});

/*
 * Indexes are declared here AND created in packages/db/migrations. The names must match
 * exactly: indexes.int.test.ts runs every migration against a clean database and then
 * asserts Model.diffIndexes() reports nothing missing and nothing extra, which is what
 * stops the two from silently separating over twenty epics.
 */
accountSchema.index({ slug: 1 }, { unique: true, name: 'slug_uniq' });
accountSchema.index({ ownerUserId: 1 }, { name: 'ownerUserId_1' });
accountSchema.index({ tier: 1, deletedAt: 1 }, { name: 'tier_deletedAt' });

export type AccountDocument = InferSchemaType<typeof accountSchema>;

export const Account: Model<AccountDocument> = defineModel<AccountDocument>(
  'Account',
  accountSchema,
);

export { accountSchema };
