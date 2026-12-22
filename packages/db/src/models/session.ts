/**
 * Server-side dashboard sessions.
 *
 * Not in docs/04; added by E1 and recorded in DECISIONS-LOG.md. Server-side rather than a
 * stateless JWT because the session must support revocation, immediate role-change
 * propagation, and account switching — none of which a self-contained token gives you.
 *
 * Tenancy-exempt: the session is keyed by an unguessable token and *establishes* which
 * account the request is scoped to, so it must be readable before any scope exists.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** Which account this session is currently acting in; changed by /accounts/switch. */
    activeAccountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true },
    /** sha256 of the raw cookie token. The raw token is never stored. */
    tokenHash: { type: String, required: true },
    /** HMAC key for this session's CSRF token, so the double-submit value is session-bound. */
    csrfSecret: { type: String, required: true, select: false },
    userAgent: { type: String, maxlength: 512, default: null },
    /** docs/16 § Privacy: IPs are stored hashed with a daily salt, never raw. */
    ipHash: { type: String, maxlength: 64, default: null },
    lastSeenAt: { type: Date, required: true, default: () => new Date() },
    /** Rolling window; the TTL index removes the document once it passes. */
    expiresAt: { type: Date, required: true },
    /** Hard ceiling regardless of activity (SESSION_ABSOLUTE_TTL_DAYS). */
    absoluteExpiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    mfaSatisfied: { type: Boolean, required: true, default: false },
  },
  { timestamps: true, collection: 'sessions', tenancy: false },
);

sessionSchema.set('toJSON', {
  transform(_doc, ret: Record<string, unknown>) {
    delete ret['tokenHash'];
    delete ret['csrfSecret'];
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
sessionSchema.index({ tokenHash: 1 }, { unique: true, name: 'tokenHash_uniq' });
sessionSchema.index({ userId: 1 }, { name: 'userId_1' });
sessionSchema.index({ expiresAt: 1 }, { name: 'expiresAt_ttl', expireAfterSeconds: 0 });

export type SessionDocument = InferSchemaType<typeof sessionSchema>;
export const Session: Model<SessionDocument> = defineModel<SessionDocument>(
  'Session',
  sessionSchema,
);
export { sessionSchema };
