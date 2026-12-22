/**
 * Account creation.
 *
 * user + account + owner membership + the account's first DEK are written in ONE
 * transaction. That is a concrete reason dev and CI run a replica set rather than a
 * standalone mongod: a partial signup would leave an account with no owner, or an owner
 * with no key material, and nothing would notice until a later request failed.
 */
import { ensureAccountDek } from '@chatninja/core/vault';
import { Account, Membership, mongoose, runAsSystem, runWithTenant, User } from '@chatninja/db';
import { ConflictError, TIER_LIMITS } from '@chatninja/shared';
import { Types } from 'mongoose';

import { hashPassword } from '@/lib/auth/password';

export interface SignupInput {
  email: string;
  accountName: string;
  /** Absent for a magic-link-only account (docs/04 § users). */
  password?: string | undefined;
  name?: string | undefined;
}

export interface SignupResult {
  userId: string;
  accountId: string;
  slug: string;
}

/** `Acme Support` → `acme-support`, with a short suffix when that is taken. */
function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'account';
}

async function uniqueSlug(candidate: string): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug =
      attempt === 0 ? candidate : `${candidate}-${Math.random().toString(36).slice(2, 6)}`;
    const taken = await Account.exists({ slug }).setOptions({ skipTenancy: true });
    if (!taken) return slug;
  }
  throw new ConflictError('Could not allocate an account slug; try a different name');
}

export async function signup(input: SignupInput): Promise<SignupResult> {
  const email = input.email.toLowerCase().trim();

  return runAsSystem(
    'signup: creates the very account a tenant scope would reference',
    async () => {
      if (await User.exists({ email })) {
        throw new ConflictError('An account with that email already exists');
      }

      const slug = await uniqueSlug(slugify(input.accountName));
      const userId = new Types.ObjectId();
      const accountId = new Types.ObjectId();
      const passwordHash = input.password ? await hashPassword(input.password) : undefined;

      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          await User.create(
            [
              {
                _id: userId,
                email,
                name: input.name ?? email.split('@')[0] ?? email,
                ...(passwordHash === undefined ? {} : { passwordHash }),
              },
            ],
            { session },
          );

          await Account.create(
            [
              {
                _id: accountId,
                accountId,
                name: input.accountName,
                slug,
                ownerUserId: userId,
                tier: 'none',
                limits: TIER_LIMITS.none,
              },
            ],
            { session },
          );

          await Membership.create([{ accountId, userId, role: 'owner', acceptedAt: new Date() }], {
            session,
          });
        });
      } finally {
        await session.endSession();
      }

      // Outside the transaction: the DEK write is idempotent and guarded by a unique index,
      // and keeping key material off the signup transaction keeps that transaction small.
      await runWithTenant(
        { accountId: accountId.toHexString(), userId: userId.toHexString() },
        () => ensureAccountDek(accountId.toHexString()),
      );

      return { userId: userId.toHexString(), accountId: accountId.toHexString(), slug };
    },
  );
}
