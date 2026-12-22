/**
 * PATCH · DELETE /api/v1/members/:memberId — docs/09 § Settings → Team: "invite by email,
 * roles, remove; unlimited".
 *
 * Two invariants, both enforced here rather than in the UI:
 *
 *   - the account's OWNER cannot be demoted or removed. `accounts.ownerUserId` is what the
 *     billing and deletion paths resolve against, and an account with no owner is a support
 *     ticket nobody can close. Ownership moves by transfer, which E7 adds with billing.
 *   - a member cannot change their own role. Otherwise `member:role:set` — which an admin
 *     holds — is a self-promotion to owner, and the permission matrix means nothing.
 *
 * CLAUDE.md rule 3: there is no seat counter here, blocking or otherwise.
 */
import { audit } from '@chatninja/core';
import { Account, Membership } from '@chatninja/db';
import { canChangeRole, ForbiddenError, NotFoundError, ROLES } from '@chatninja/shared';
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json, noContent } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ memberId: z.string() });
const updateSchema = z.object({ role: z.enum([...ROLES]) });

async function requireMembership(memberId: string) {
  if (!Types.ObjectId.isValid(memberId)) throw new NotFoundError();
  const membership = await Membership.findById(memberId).lean();
  if (!membership) throw new NotFoundError();
  return membership;
}

async function assertNotOwner(membership: { userId: Types.ObjectId }, accountId: string) {
  const account = await Account.findById(accountId).select('ownerUserId').lean();
  if (!account) throw new NotFoundError();
  if (account.ownerUserId.equals(membership.userId)) {
    throw new ForbiddenError('The account owner cannot be changed or removed here');
  }
}

export const PATCH = withApi(
  { permission: 'member:role:set', paramsSchema, bodySchema: updateSchema },
  async (ctx) => {
    const membership = await requireMembership(ctx.params.memberId);
    await assertNotOwner(membership, ctx.session.accountId);
    if (!canChangeRole(ctx.session.role, membership.role, ctx.body.role)) {
      throw new ForbiddenError('Only an owner can grant or change the owner role');
    }

    if (membership.userId.equals(new Types.ObjectId(ctx.session.userId))) {
      throw new ForbiddenError('You cannot change your own role');
    }

    const updated = await Membership.findOneAndUpdate(
      { _id: membership._id },
      { $set: { role: ctx.body.role } },
    ).setOptions({ returnDocument: 'after', lean: true });
    if (!updated) throw new NotFoundError();

    await audit({
      entity: 'membership',
      entityId: membership._id.toHexString(),
      action: 'member.role.set',
      before: { role: membership.role },
      after: { role: updated.role },
    });

    return json({
      member: {
        id: updated._id.toHexString(),
        userId: updated.userId.toHexString(),
        role: updated.role,
      },
    });
  },
);

export const DELETE = withApi({ permission: 'member:remove', paramsSchema }, async (ctx) => {
  const membership = await requireMembership(ctx.params.memberId);
  await assertNotOwner(membership, ctx.session.accountId);
  if (!canChangeRole(ctx.session.role, membership.role, membership.role)) {
    throw new ForbiddenError('Only an owner can remove an owner');
  }

  const removed = await Membership.findOneAndDelete({ _id: membership._id });
  if (!removed) throw new NotFoundError();

  await audit({
    entity: 'membership',
    entityId: membership._id.toHexString(),
    action: 'member.removed',
    before: { userId: removed.userId.toHexString(), role: removed.role },
  });

  return noContent();
});
