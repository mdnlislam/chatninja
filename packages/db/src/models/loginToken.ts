/**
 * Single-use magic-link, invite and email-verification tokens.
 *
 * Not in docs/04; added by E1 and recorded in DECISIONS-LOG.md.
 *
 * Tenancy-exempt: a token is looked up *before* there is a session, so before any scope
 * exists. It is safe because the lookup key is a 32-byte random token, only its sha256 is
 * stored, and consumption is a single atomic findOneAndUpdate.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const TOKEN_PURPOSES = ['login', 'invite', 'verify_email'] as const;

const loginTokenSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    /** sha256 of the raw token that went out in the email. */
    tokenHash: { type: String, required: true },
    purpose: { type: String, enum: TOKEN_PURPOSES, required: true },
    /** For an invite: which account the recipient is joining, and as what. */
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', default: null },
    role: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    ipHash: { type: String, maxlength: 64, default: null },
  },
  { timestamps: true, collection: 'loginTokens', tenancy: false },
);

loginTokenSchema.set('toJSON', {
  transform(_doc, ret: Record<string, unknown>) {
    delete ret['tokenHash'];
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
loginTokenSchema.index({ tokenHash: 1 }, { unique: true, name: 'tokenHash_uniq' });
loginTokenSchema.index({ email: 1, purpose: 1 }, { name: 'email_purpose' });
loginTokenSchema.index({ expiresAt: 1 }, { name: 'expiresAt_ttl', expireAfterSeconds: 0 });

export type LoginTokenDocument = InferSchemaType<typeof loginTokenSchema>;
export const LoginToken: Model<LoginTokenDocument> = defineModel<LoginTokenDocument>(
  'LoginToken',
  loginTokenSchema,
);
export { loginTokenSchema };
