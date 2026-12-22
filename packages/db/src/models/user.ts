/**
 * docs/04-data-model.md § users
 *
 * Tenancy-exempt: a user is a person, not a tenant resource, and the same person can be
 * a member of several accounts. docs/16 § Tenancy names `users` as an allow-list entry.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

const notificationPrefsSchema = new Schema(
  {
    assignedOnly: { type: Boolean, default: false },
    sound: { type: Boolean, default: true },
    email: { type: Boolean, default: true },
    push: { type: Boolean, default: false },
    dnd: { type: Boolean, default: false },
  },
  { _id: false, tenancy: false },
);

const userSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    /**
     * Absent for magic-link-only users. argon2id; never selected by default so it cannot
     * reach a response body by accident (docs/16 § Secrets).
     */
    passwordHash: { type: String, select: false },
    name: { type: String, trim: true, maxlength: 120 },
    avatarUrl: { type: String, trim: true, maxlength: 2048 },
    emailVerifiedAt: { type: Date, default: null },
    mfaEnabled: { type: Boolean, required: true, default: false },
    /** TOTP seed. Encrypted and never selected; wired up when MFA ships. */
    mfaSecret: { type: String, select: false },
    lastLoginAt: { type: Date, default: null },
    notificationPrefs: { type: notificationPrefsSchema, required: true, default: () => ({}) },
    /** v1.1 mirror of the Redis presence key (docs/12 § Collision and presence). */
    presence: {
      type: String,
      enum: ['online', 'away', 'dnd', 'offline'],
      required: true,
      default: 'offline',
    },
  },
  { timestamps: true, collection: 'users', tenancy: false },
);

userSchema.set('toJSON', {
  transform(_doc, ret: Record<string, unknown>) {
    delete ret['passwordHash'];
    delete ret['mfaSecret'];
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
userSchema.index({ email: 1 }, { unique: true, name: 'email_uniq' });

export type UserDocument = InferSchemaType<typeof userSchema>;
export const User: Model<UserDocument> = defineModel<UserDocument>('User', userSchema);
export { userSchema };
