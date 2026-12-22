/**
 * docs/04-data-model.md § memberships
 *
 * The join between a user and an account, and the source of the role that
 * withApi() puts into the tenant context. Seats are unlimited on every tier
 * (CLAUDE.md rule 3), so nothing here counts or caps members.
 */
import { ROLES } from '@chatninja/shared';
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

const membershipSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: [...ROLES], required: true },
    /** v1.3: narrows a client_viewer to one client account (docs/15). */
    clientAccountId: { type: Schema.Types.ObjectId, ref: 'Account', default: null },
    invitedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    acceptedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'memberships' },
);

/*
 * Indexes are declared here AND created in packages/db/migrations. The names must match
 * exactly: indexes.int.test.ts runs every migration against a clean database and then
 * asserts Model.diffIndexes() reports nothing missing and nothing extra, which is what
 * stops the two from silently separating over twenty epics.
 */
membershipSchema.index(
  { userId: 1, accountId: 1 },
  { unique: true, name: 'userId_accountId_uniq' },
);
membershipSchema.index({ accountId: 1, role: 1 }, { name: 'accountId_role' });

export type MembershipDocument = InferSchemaType<typeof membershipSchema>;
export const Membership: Model<MembershipDocument> = defineModel<MembershipDocument>(
  'Membership',
  membershipSchema,
);
export { membershipSchema };
