/** GET /api/v1/members — list · POST /api/v1/members — invite by email. */
import { audit, sendEmail } from '@chatninja/core';
import { Membership, User } from '@chatninja/db';
import { canGrantRole, ConflictError, ForbiddenError, ROLES } from '@chatninja/shared';
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { emailSchema } from '@/lib/auth/schemas';
import { issueLoginToken } from '@/lib/auth/tokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withApi({ permission: 'member:read' }, async (ctx) => {
  // Scoped by the tenancy plugin: no accountId filter is written here, and one cannot be
  // forgotten either.
  const memberships = await Membership.find({}).lean();
  const users = await User.find({ _id: { $in: memberships.map((m) => m.userId) } })
    .select({ email: 1, name: 1 })
    .lean();

  return json({
    members: memberships.map((m) => {
      const user = users.find((u) => u._id.equals(m.userId));
      return {
        id: m._id.toHexString(),
        userId: m.userId.toHexString(),
        email: user?.email ?? null,
        name: user?.name ?? null,
        role: m.role,
        acceptedAt: m.acceptedAt,
      };
    }),
    // CLAUDE.md rule 3: seats are unlimited on every tier, so this is informational only.
    seatsUsed: memberships.length,
    seatLimit: null,
  });
  void ctx;
});

const inviteSchema = z.object({
  email: emailSchema,
  role: z.enum([...ROLES]),
});

export const POST = withApi(
  { permission: 'member:invite', bodySchema: inviteSchema },
  async (ctx) => {
    if (!canGrantRole(ctx.session.role, ctx.body.role)) {
      throw new ForbiddenError('Only an owner can invite another owner');
    }
    const existingUser = await User.findOne({ email: ctx.body.email }).lean();

    if (existingUser) {
      const already = await Membership.findOne({ userId: existingUser._id }).lean();
      if (already) throw new ConflictError('That person is already a member of this account');
    }

    const token = await issueLoginToken({
      email: ctx.body.email,
      purpose: 'invite',
      accountId: ctx.session.accountId,
      role: ctx.body.role,
      ...(existingUser ? { userId: existingUser._id.toHexString() } : {}),
      ipHash: ctx.ipHash,
    });

    const membership = await Membership.create([
      {
        accountId: new Types.ObjectId(ctx.session.accountId),
        userId: existingUser?._id ?? new Types.ObjectId(),
        role: ctx.body.role,
        invitedByUserId: new Types.ObjectId(ctx.session.userId),
        acceptedAt: null,
      },
    ]);

    await sendEmail({
      to: ctx.body.email,
      subject: 'You have been invited to Chat Ninja',
      text: `You have been invited to join a Chat Ninja account as ${ctx.body.role}.\n\n${token.url}`,
    });

    await audit({
      entity: 'membership',
      entityId: membership[0]!._id.toHexString(),
      action: 'member.invited',
      after: { email: ctx.body.email, role: ctx.body.role },
    });

    return json({ id: membership[0]!._id.toHexString(), role: ctx.body.role }, { status: 201 });
  },
);
