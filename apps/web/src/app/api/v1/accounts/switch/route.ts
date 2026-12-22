/**
 * POST /api/v1/accounts/switch — change which account this session acts in.
 *
 * The membership lookup is the authorization: a user may only switch into an account they
 * are a member of, and the answer for any other id is 404 rather than 403 so account ids
 * are not confirmed (docs/16 § Abuse controls).
 */
import { audit } from '@chatninja/core';
import { Membership, runAsSystem, runWithTenant } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { switchAccountSchema } from '@/lib/auth/schemas';
import { switchActiveAccount } from '@/lib/auth/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi({ bodySchema: switchAccountSchema }, async (ctx) => {
  if (!Types.ObjectId.isValid(ctx.body.accountId)) throw new NotFoundError();

  // Deliberately looks outside the current scope: the whole point is to find a membership
  // in a DIFFERENT account. The membership itself is the authorization.
  const membership = await runAsSystem('auth: resolve a membership in the target account', () =>
    Membership.findOne({
      userId: new Types.ObjectId(ctx.session.userId),
      accountId: new Types.ObjectId(ctx.body.accountId),
    })
      .setOptions({ skipTenancy: true })
      .lean(),
  );
  if (!membership) throw new NotFoundError();

  await switchActiveAccount(ctx.session.sessionId, ctx.body.accountId);

  await runWithTenant(
    { accountId: ctx.body.accountId, userId: ctx.session.userId, requestId: ctx.requestId },
    () =>
      audit({
        entity: 'session',
        entityId: ctx.session.sessionId,
        action: 'session.account_switched',
        before: { accountId: ctx.session.accountId },
        after: { accountId: ctx.body.accountId },
      }),
  );

  return json({ accountId: ctx.body.accountId, role: membership.role });
});
